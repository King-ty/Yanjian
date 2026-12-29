import {
  openDiscussionIndex,
  discussionEdges,
  DiscussionIndexError,
  type DiscussionIndex,
} from './discussion-index.ts';
import { INDEX_PATH, LEGACY_BYTES, type PartReader } from './index-format.ts';
import { openLibraryIndex } from './library-index.ts';
import { newestFirst, traceReplies } from './question-relations.ts';
import { idOK } from './records.ts';
import { uniqueReportPaths } from './report-files.ts';
import { marker, reportLimit, reportLocation, validateReport } from './reports.ts';
import {
  parseReportText,
  reportCandidateIds,
  resolveCandidateId,
} from './candidates.ts';
import { createReviewContext } from './review.ts';
import { gitBlobSha } from '../utils/git-blob.ts';
import { FEEDBACK_PATH } from './feedback.ts';
import type { Report } from './types.ts';

export class RelationError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export type RelationQuery = {
  id: string;
  candidate?: string;
  offset?: number;
  limit?: number;
};
export function relationQuery(input: Record<string, unknown>): RelationQuery {
  const { id, candidate, offset = 0, limit = 8 } = input;
  if (
    Object.keys(input).some(
      (k) => !['id', 'candidate', 'offset', 'limit'].includes(k),
    ) ||
    !idOK(id) ||
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 12 ||
    (candidate !== undefined && (!idOK(candidate) || offset !== 0))
  )
    throw new RelationError(
      400,
      'Expected a question ID, an optional reply ID, limit 1–12 and a nonnegative offset.',
    );
  return { id, offset, limit, ...(candidate ? { candidate } : {}) };
}

// Empty object IDs denote an immutable local file outside the last verified
// Git tree. Remote callers always pin a non-recursive directory inventory.
export type RelationReader = {
  read: PartReader;
  list: (catalog: DiscussionIndex) => Promise<Map<string, string>>;
  maxDelta?: number;
};

export async function queryRelations(
  input: RelationQuery,
  { read, list, maxDelta = 32 }: RelationReader,
) {
  const { id, offset = 0, limit = 8, candidate } = relationQuery(input);
  const raw = await read(INDEX_PATH, LEGACY_BYTES);
  const { question, linked, entries } = await (
    await openLibraryIndex(raw, read)
  ).forQuestion(id);
  if (!question) throw new RelationError(404, 'Research question not found.');
  const catalog = await openDiscussionIndex(read);
  const tracked = await list(catalog);
  const metadata = new Map<string, string>();
  const readChecked = async (path: string) => {
    const text = await read(path, 1024 * 1024);
    if (text === null && tracked.has(path)) throw new DiscussionIndexError();
    return text;
  };
  for (const path of ['data/state.json', 'data/aliases.json', FEEDBACK_PATH]) {
    const text = await readChecked(path);
    if (text !== null) metadata.set(path, text);
  }
  const review = createReviewContext(metadata, readChecked, entries);
  const reports = new Map<string, Report>();
  const moved: DiscussionIndex['reports'] = new Map();
  async function load(path: string) {
    const hit = reports.get(path);
    if (hit) return hit;
    const text = await read(path, reportLimit);
    const sha = tracked.get(path) || moved.get(path)?.sha;
    if (text === null || (sha && sha !== (await gitBlobSha(text))))
      throw new DiscussionIndexError();
    const report = parseReportText(text);
    if (!validateReport(report, path)) throw new DiscussionIndexError();
    reports.set(path, report);
    return report;
  }
  // Both sync and offline rebuild validate twin contents before publication.
  // A new twin must be compared before favoring the dated name. Bound this
  // work up front so many copied legacy reports cannot trigger a full scan.
  const current = (path: string) =>
    moved.has(path) ||
    (catalog.reports.get(path)?.sha === tracked.get(path) && tracked.has(path));
  const names: string[] = [];
  const pending = new Set<string>();
  for (const [path, sha] of tracked) {
    const r = reportLocation(path);
    if (!r) continue;
    // A move keeps the exact date and task. Git must also confirm the blob.
    // Plain checkouts use immutable report names and verify each selected
    // source in load(). Never assume twins on disk have matching contents.
    const other = path === r.legacy ? r.dated : r.legacy;
    if (!tracked.has(other) && !current(path)) {
      const prior = catalog.reports.get(other);
      if (prior && (sha === prior.sha || (sha === '' && !catalog.reports.has(path))))
        moved.set(path, prior);
    }
    if (path === r.legacy && tracked.has(r.dated)) {
      if ((sha && sha === tracked.get(r.dated)) || (current(path) && current(r.dated)))
        continue;
      pending.add(path);
      pending.add(r.dated);
    }
    if (!current(path)) pending.add(path);
    if (pending.size > maxDelta)
      throw new RelationError(
        409,
        'Too many unindexed reports. Sync the library before retrying.',
      );
    names.push(path);
  }
  const paths = await uniqueReportPaths(names, async (p) =>
    JSON.stringify(await load(p)),
  );
  const edges = new Map<string, { id: string; about: string; path: string }>();
  for (const path of paths) {
    const packed = moved.get(path) ?? catalog.reports.get(path);
    const loc = reportLocation(path)!;
    const fresh = packed && current(path);
    const pairs = fresh ? packed.edges : await discussionEdges(await load(path));
    for (const [key, about] of pairs) {
      const resolved = resolveCandidateId(key, loc, review.aliases);
      if (!resolved) throw new DiscussionIndexError();
      if (!edges.has(resolved)) edges.set(resolved, { id: resolved, about, path });
    }
  }
  linked.sort(newestFirst);
  const roots = new Set(linked.filter((r) => r.kind !== 'question').map((r) => r.id));
  const all = traceReplies(
    id,
    roots,
    edges.values(),
    new Set(entries.map((r) => r.id)),
  );
  const chosen = candidate
    ? all.filter((e) => e.id === candidate)
    : all.slice(offset, offset + limit);
  if (candidate && !chosen.length)
    throw new RelationError(404, 'Reply not found in this question.');
  const discussion = [];
  for (const row of chosen) {
    // A linked note can reply to a standalone pending recommendation. The
    // compact catalog stores edges only. Resolve a candidate parent by its
    // own immutable date/task, without returning the parent's title or body.
    const parent = row.missing && marker.exec(row.about);
    if (parent) {
      const loc = reportLocation('inbox/' + parent[1] + '-' + parent[2] + '.json');
      if (loc) {
        const source = tracked.has(loc.dated) ? loc.dated : loc.legacy;
        if (tracked.has(source)) {
          const ids = await reportCandidateIds(
            await load(source),
            source,
            review.aliases,
          );
          if (!ids) throw new DiscussionIndexError();
          row.missing = !ids.some((i) => i.id === row.about);
        }
      }
    }
    const path = edges.get(row.id)!.path;
    const items = await review.candidates(path, await load(path));
    const hit = items?.find((i) => i.id === row.id && i.about === row.about);
    if (!hit) throw new DiscussionIndexError();
    const {
      date,
      task,
      source,
      status,
      reason,
      recordId,
      title,
      topic,
      url,
      category,
    } = hit;
    discussion.push({
      ...row,
      path,
      date,
      task,
      source: source || task,
      status,
      reason,
      recordId,
      title,
      topic,
      url,
      category,
      ...(candidate ? { body: hit.body } : {}),
    });
  }
  const next = offset + limit;
  return {
    scope: 'relations',
    question,
    linked: candidate ? [] : linked.slice(offset, next),
    discussion,
    linkedTotal: linked.length,
    discussionTotal: all.length,
    next: !candidate && next < Math.max(all.length, linked.length) ? next : null,
  };
}
