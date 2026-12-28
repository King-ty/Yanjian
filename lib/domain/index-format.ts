import { canonical } from '../utils/canonical.ts';
import { sha256Hex } from '../utils/encoding.ts';
import { keys } from './reports.ts';
import { readIndex, indexText, RECORD_META, viewOf } from './records.ts';
import { BUCKETS, ROWS, STRIPES, BUCKETS_PER_FILE, postings } from './postings.ts';
import type { DeskData } from './types.ts';

export class LibraryIndexError extends Error {
  constructor() {
    super(
      'Missing or invalid data/desk.json or index part. Rebuild the index from Markdown before retrying.',
    );
  }
}
export function indexOk(value: unknown): asserts value {
  if (!value) throw new LibraryIndexError();
}
export const PART_BYTES = 768 * 1024;
export const LEGACY_BYTES = 16 * 1024 * 1024;
export const INDEX_PATH = 'data/desk.json';
const hashPattern = /^[a-f0-9]{64}$/;
const utf8 = new TextEncoder();
export function partPath(hash: string): string {
  indexOk(hashPattern.test(hash));
  return 'data/index/' + hash + '.json';
}
export type Part = { hash: string; count: number; bytes: number };
export type Manifest = {
  version: 2;
  count: number;
  sources: Part[];
  previews: Part[];
  terms: Part[];
  frequencies: number[];
};
export type PartReader = (path: string, max: number) => Promise<string | null>;

export async function loadPart(ref: Part, read: PartReader): Promise<unknown[]> {
  const text = await read(partPath(ref.hash), PART_BYTES);
  indexOk(typeof text === 'string' && text.length <= ref.bytes);
  const bytes = utf8.encode(text);
  indexOk(bytes.byteLength === ref.bytes && (await sha256Hex(bytes)) === ref.hash);
  const rows = parseText(text);
  indexOk(Array.isArray(rows) && rows.length === ref.count);
  return rows;
}
export function parseText(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    throw new LibraryIndexError();
  }
}

function checkParts(parts: unknown, count: number, terms = false) {
  indexOk(Array.isArray(parts) && parts.length > 0 && parts.length <= 2048);
  let n = 0;
  for (const p of parts) {
    indexOk(
      keys(p, ['hash', 'bytes', 'count']) &&
        typeof p.hash === 'string' &&
        hashPattern.test(p.hash) &&
        typeof p.count === 'number' &&
        Number.isInteger(p.count) &&
        p.count > 0 &&
        typeof p.bytes === 'number' &&
        Number.isInteger(p.bytes) &&
        p.bytes > 0 &&
        p.bytes <= PART_BYTES,
    );
    if (terms) indexOk(p.count === BUCKETS_PER_FILE);
    n += p.count;
  }
  indexOk(n === count);
}
export async function parseManifest(raw: string): Promise<Manifest> {
  indexOk(raw.length <= PART_BYTES && utf8.encode(raw).byteLength <= PART_BYTES);
  const parsed = parseText(raw);
  indexOk(
    keys(parsed, [
      'version',
      'count',
      'sources',
      'previews',
      'terms',
      'frequencies',
      'checksum',
    ]),
  );
  const { checksum, ...rest } = parsed;
  const m = rest as Manifest;
  indexOk(
    m.version === 2 && Number.isInteger(m.count) && m.count > 0 && m.count <= 30000,
  );
  checkParts(m.previews, m.count);
  checkParts(m.sources, m.count);
  checkParts(m.terms, Math.ceil(m.count / ROWS) * BUCKETS);
  indexOk(
    Array.isArray(m.frequencies) &&
      m.frequencies.length === BUCKETS &&
      m.frequencies.every((n) => Number.isInteger(n) && n >= 0 && n <= m.count),
  );
  indexOk(typeof checksum === 'string' && checksum === (await sha256Hex(canonical(m))));
  return m;
}

export function needsParts(raw: string) {
  return raw.length > PART_BYTES || utf8.encode(raw).byteLength > PART_BYTES;
}

// The sync diff compares v1 preview text in memory; only publication and
// archive creation need actual parts. Pure review edits never build postings.
export async function materializeIndex(raw: string) {
  if (!needsParts(raw)) return new Map([[INDEX_PATH, raw]]);
  return buildLibraryIndex(readIndex(parseText(raw)), true);
}

export async function buildLibraryIndex(
  view: { data: DeskData; partial: string[] },
  forceParts = false,
) {
  const files = new Map<string, string>();
  const text = indexText(view);
  if (!view.data.entries.length || (!forceParts && !needsParts(text))) {
    files.set(INDEX_PATH, text);
    return files;
  }
  // Dismissals must first be migrated to monthly decisions by the owner.
  indexOk(!view.data.dismissed?.length);
  const { data, partial } = readIndex({ ...view.data, partial: view.partial });
  const shortened = new Set(partial);
  // Oldest last in the public result. New records at the front of the desk append
  // to the existing chunks on disk, leaving most hashes and row numbers stable.
  const rows = data.entries.slice().reverse();
  const frequencies = Array<number>(BUCKETS).fill(0);
  const m: Manifest = {
    version: 2,
    count: rows.length,
    sources: [],
    previews: [],
    terms: [],
    frequencies,
  };

  async function write(target: Part[], text: string, count: number) {
    const bytes = utf8.encode(text);
    indexOk(bytes.byteLength <= PART_BYTES);
    const hash = await sha256Hex(bytes);
    files.set(partPath(hash), text);
    target.push({ hash, count, bytes: bytes.byteLength });
  }
  async function pack(target: Part[], encode: (row: (typeof rows)[number]) => unknown) {
    let parts: string[] = [];
    let size = 3; // square brackets and trailing newline
    async function flush() {
      await write(target, '[' + parts.join(',') + ']\n', parts.length);
      size = 3;
      parts = [];
    }
    for (const row of rows) {
      const item = JSON.stringify(encode(row));
      const bytes = utf8.encode(item).byteLength;
      if (size + bytes + Number(parts.length > 0) > PART_BYTES) await flush();
      size += bytes + Number(parts.length > 0);
      parts.push(item);
    }
    await flush();
  }
  await pack(m.sources, (e) => [e.id, e.url]);
  await pack(m.previews, (e) => [
    Object.fromEntries([...RECORD_META, 'body' as const].map((key) => [key, e[key]])),
    shortened.has(e.id),
  ]);
  for (const list of postings(rows, frequencies))
    await write(m.terms, JSON.stringify(list) + '\n', list.length);
  indexOk(m.terms.length === Math.ceil(m.count / ROWS) * STRIPES);
  const header =
    JSON.stringify({ ...m, checksum: await sha256Hex(canonical(m)) }) + '\n';
  indexOk(utf8.encode(header).byteLength <= PART_BYTES);
  files.set(INDEX_PATH, header);
  return files;
}

/** Offline verification compares every active part (including unused postings)
 * against a deterministic reconstruction from the complete Markdown records. */
export async function verifyIndexParts(raw: string, desk: DeskData, read: PartReader) {
  await parseManifest(raw);
  const files = await buildLibraryIndex(viewOf(desk), true);
  indexOk(canonical(parseText(raw)) === canonical(parseText(files.get(INDEX_PATH)!)));
  for (const [path, text] of files) {
    if (path !== INDEX_PATH) indexOk((await read(path, PART_BYTES)) === text);
  }
}
