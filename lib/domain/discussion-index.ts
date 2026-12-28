import { sha256Hex } from '../utils/encoding.ts';
import { idOK } from './records.ts';
import { treeShaOK } from './git-trees.ts';
import {
  DISCUSSIONS_PATH,
  inboxDirectory,
  marker,
  reportLocation,
  candidateId,
  keys,
} from './reports.ts';
import { PART_BYTES, type PartReader } from './index-format.ts';
import type { Report } from './types.ts';

export { DISCUSSIONS_PATH };
export class DiscussionIndexError extends Error {
  constructor() {
    super(
      'Discussion index incomplete. Sync the private library or rebuild from the original reports.',
    );
  }
}
function requireIndex(ok: unknown): asserts ok {
  if (!ok) throw new DiscussionIndexError();
}
type Edge = [id: string, about: string];
type Row = [path: string, oid: string] | [path: string, oid: string, edges: Edge[]];
type Payload = { rows: Row[] } | { parts: string[] };
export type DiscussionIndex = {
  directories: Record<string, string>;
  reports: Map<string, { sha: string; edges: Edge[] }>;
};
const encoder = new TextEncoder();
const partPath = (hash: string) => 'data/discussions/' + hash + '.json';
const limit = PART_BYTES - 256;
const hashPattern = /^[0-9a-f]{64}$/;
const bytes = (s: string) => encoder.encode(s).length;
function parsed(text: string) {
  requireIndex(bytes(text) <= PART_BYTES);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new DiscussionIndexError();
  }
}

export async function discussionEdges(report: Report) {
  const out: Edge[] = [];
  for (const item of report.items)
    if (item.about) out.push([await candidateId(report, item), item.about]);
  return out;
}

// Only immutable report identities and explicit reply edges are derived here.
// Read aliases, decisions and accepted records from the pinned revision at query time.
export async function buildDiscussionIndex(
  reports: Record<string, Report>,
  paths: ReadonlyMap<string, string>,
  directories: Record<string, string>,
) {
  const files = new Map<string, string>();
  let rows: Row[] = [],
    size = 2;
  const parts: string[] = [];
  const pack = async () => {
    const text = JSON.stringify(rows);
    const hash = await sha256Hex(text);
    files.set(partPath(hash), text);
    parts.push(hash);
    rows = [];
    size = 2;
  };
  const add = async (row: Row) => {
    requireIndex(treeShaOK(row[1]));
    const extra = bytes(JSON.stringify(row)) + 1;
    if (size + extra > limit) await pack();
    rows.push(row);
    size += extra;
  };
  const incomplete = [...paths.keys()].some(
    (path) => reportLocation(path) && !reports[path],
  );
  for (const dir of incomplete ? [] : Object.keys(directories).sort()) {
    if (inboxDirectory(dir)) await add([dir, directories[dir]]);
  }
  for (const path of [...paths.keys()].filter((p) => p.startsWith('inbox/')).sort()) {
    if (!reportLocation(path)) continue;
    const report = reports[path];
    // An invalid report has no trustworthy edges. Omit it from coverage so a
    // reader can diagnose it, never claim that absence means zero discussion.
    if (report) await add([path, paths.get(path)!, await discussionEdges(report)]);
  }
  if (parts.length) await pack();
  const payload: Payload = parts.length ? { parts } : { rows };
  const digest = await sha256Hex(JSON.stringify(payload));
  const text = JSON.stringify({ version: 1, digest, payload }) + '\n';
  requireIndex(bytes(text) <= PART_BYTES);
  files.set(DISCUSSIONS_PATH, text);
  return files;
}
async function readHeader(text: string) {
  const value = parsed(text);
  requireIndex(keys(value, ['version', 'digest', 'payload']) && value.version === 1);
  const info = value.payload;
  requireIndex(value.digest === (await sha256Hex(JSON.stringify(info))));
  if (keys(info, ['rows'])) {
    requireIndex(Array.isArray(info.rows));
    return { rows: info.rows as unknown[], parts: [] as string[] };
  }
  requireIndex(
    keys(info, ['parts']) &&
      Array.isArray(info.parts) &&
      info.parts.length > 0 &&
      info.parts.length <= 1024,
  );
  const parts = info.parts.map((name: unknown) => {
    requireIndex(typeof name === 'string' && hashPattern.test(name));
    return partPath(name);
  });
  requireIndex(new Set(parts).size === parts.length);
  return { parts, rows: [] as unknown[] };
}

export async function discussionParts(text: string) {
  return (await readHeader(text)).parts;
}

function consume(out: DiscussionIndex, rows: unknown[]) {
  for (const row of rows) {
    requireIndex(Array.isArray(row) && typeof row[0] === 'string' && treeShaOK(row[1]));
    const path: string = row[0],
      sha = row[1];
    if (row.length === 2) {
      requireIndex(inboxDirectory(path) && !Object.hasOwn(out.directories, path));
      out.directories[path] = sha;
    } else {
      const loc = reportLocation(path);
      requireIndex(
        row.length === 3 &&
          loc &&
          !out.reports.has(path) &&
          Array.isArray(row[2]) &&
          row[2].length <= 8,
      );
      const edges: Edge[] = [];
      for (const pair of row[2]) {
        requireIndex(
          Array.isArray(pair) &&
            pair.length === 2 &&
            typeof pair[0] === 'string' &&
            marker.test(pair[0]) &&
            pair[0].startsWith('AUTO-' + loc.date + '-' + loc.task + '-') &&
            idOK(pair[1]),
        );
        edges.push([pair[0], pair[1]]);
      }
      out.reports.set(path, { sha, edges });
    }
  }
}
export async function openDiscussionIndex(read: PartReader): Promise<DiscussionIndex> {
  const out: DiscussionIndex = { directories: {}, reports: new Map() };
  const text = await read(DISCUSSIONS_PATH, PART_BYTES);
  if (text === null) return out;
  const { rows, parts } = await readHeader(text);
  consume(out, rows);
  for (const path of parts) {
    const raw = await read(path, PART_BYTES);
    requireIndex(raw !== null && partPath(await sha256Hex(raw)) === path);
    const loaded = parsed(raw);
    requireIndex(Array.isArray(loaded));
    consume(out, loaded);
  }
  return out;
}
