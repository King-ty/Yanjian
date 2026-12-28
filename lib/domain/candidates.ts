import { reportKey } from './report-files.ts';
import {
  candidateId,
  reportPath,
  reportLocation,
  reportLimit,
  marker,
  validateReport,
  validIsoDate,
} from './reports.ts';
import { treeShaOK } from './git-trees.ts';
import { canonicalKeyFor, buildRecordKeyIndex } from './dedup.ts';
import { feedbackKeyMap } from './feedback.ts';
import { bytesToBase64Url, base64UrlToBytes } from '../utils/encoding.ts';
import type {
  CandidateItem,
  FeedbackLedger,
  RecordEntry,
  Report,
  StatusSets,
  TreeEntry,
} from './types.ts';

export { validIsoDate };

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
const utf8Encoder = new TextEncoder();

export const STATUSES = ['pending', 'accepted', 'dismissed', 'all'] as const;
export type StatusFilter = (typeof STATUSES)[number];
export const TASK_RE = /^(?:daily|weekly|start|agent-[a-z0-9][a-z0-9-]{0,23})$/;

export class QueryError extends Error {
  status: number;
  constructor(message = 'Invalid query') {
    super(message);
    this.name = 'QueryError';
    this.status = 400;
  }
}

export function regularBlob(f: unknown): boolean {
  const e = f as TreeEntry | undefined;
  return !!e && e.type === 'blob' && e.mode === '100644' && treeShaOK(e.sha);
}

export function plainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function decodeGitBlob(
  file: { sha: string },
  blob: { sha?: string; encoding?: string; content?: string; size?: number },
  max = reportLimit,
): unknown {
  if (
    !blob ||
    blob.sha !== file.sha ||
    blob.encoding !== 'base64' ||
    typeof blob.content !== 'string' ||
    blob.content.length > max * 1.6 ||
    (blob.size ?? 0) > max
  ) {
    throw new Error('Invalid blob');
  }
  const raw = atob(blob.content);
  if (raw.length > max) throw new Error('Blob too large');
  const bytes = new Uint8Array(raw.length);
  for (let n = 0; n < bytes.length; n++) bytes[n] = raw.charCodeAt(n);
  return JSON.parse(utf8Decoder.decode(bytes));
}

export function parseReportText(text: string): unknown {
  try {
    return typeof text === 'string' ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export function resolveCandidateId(
  key: string,
  report: Pick<Report, 'date' | 'task'>,
  aliases: Record<string, string>,
) {
  const mapped = typeof aliases[key] === 'string' ? aliases[key] : key;
  return marker.test(mapped) &&
    mapped.startsWith('AUTO-' + report.date + '-' + report.task + '-')
    ? mapped
    : null;
}

export async function reportCandidateIds(
  report: unknown,
  path: string,
  aliases: Record<string, string> = {},
): Promise<Array<Record<string, unknown> & { id: string }> | null> {
  if (!validateReport(report, path)) return null;
  const out: Array<Record<string, unknown> & { id: string }> = [];
  for (const item of report.items) {
    const key = await candidateId(report, item);
    const mapped = resolveCandidateId(key, report, aliases);
    if (!mapped) return null;
    out.push({ ...item, id: mapped });
  }
  return out;
}

export function statusSets(
  deskData: {
    entries?: Array<
      Pick<RecordEntry, 'id'> & Partial<Pick<RecordEntry, 'url' | 'title'>>
    >;
    dismissed?: string[];
  },
  feedbackLedger: Pick<FeedbackLedger, 'items'> = { items: [] },
): StatusSets {
  const entries = Array.isArray(deskData?.entries) ? deskData.entries : [];
  const dismissed = Array.isArray(deskData?.dismissed) ? deskData.dismissed : [];
  const fItems = Array.isArray(feedbackLedger?.items) ? feedbackLedger.items : [];
  const feedbackById = new Map<string, (typeof fItems)[number]>();
  for (const f of fItems) feedbackById.set(f.id, f);
  return {
    accepted: new Set(entries.map((e) => e.id)),
    dismissed: new Set(dismissed),
    recordKeys: buildRecordKeyIndex(entries),
    feedbackById,
    feedbackByKey: feedbackKeyMap({ version: 1, items: fItems }),
  };
}

export function statusOf(
  id: string,
  sets: Pick<StatusSets, 'accepted' | 'dismissed'>,
): string {
  return sets.accepted.has(id)
    ? 'accepted'
    : sets.dismissed.has(id)
      ? 'dismissed'
      : 'pending';
}

function evaluateCandidate(
  id: string,
  url: string,
  title: string,
  sets: StatusSets,
  about?: string,
) {
  const { key, strong } = canonicalKeyFor({ url, title });
  if (sets.accepted.has(id))
    return { status: 'accepted' as const, recordId: id, reason: '', key };
  if (strong && !about && sets.recordKeys && sets.recordKeys.has(key)) {
    return {
      status: 'accepted' as const,
      recordId: sets.recordKeys.get(key)!,
      reason: '',
      key,
    };
  }
  if (sets.dismissed.has(id)) {
    return {
      status: 'dismissed' as const,
      recordId: id,
      reason: sets.reasons?.get(id) ?? sets.feedbackById?.get(id)?.reason ?? '',
      key,
    };
  }
  if (strong && !about && sets.feedbackByKey && sets.feedbackByKey.has(key)) {
    return {
      status: 'dismissed' as const,
      recordId: id,
      reason: sets.feedbackByKey.get(key)!.reason || '',
      key,
    };
  }
  return { status: 'pending' as const, recordId: id, reason: '', key };
}

export function toCandidateItems(
  report: Report,
  itemsWithId: Array<Record<string, unknown> & { id: string }>,
  sets: StatusSets,
): CandidateItem[] {
  return itemsWithId.map((x) => {
    const about =
      typeof x.about === 'string' && x.about ? (x.about as string) : undefined;
    const ev = evaluateCandidate(x.id, x.url as string, x.title as string, sets, about);
    return {
      id: x.id,
      status: ev.status,
      recordId: ev.recordId,
      reason: ev.reason,
      dedupKey: ev.key,
      source: report.task.startsWith('agent-')
        ? report.source || report.task.slice(6)
        : '',
      date: report.date,
      task: report.task,
      category: x.category as CandidateItem['category'],
      topic: x.topic as string,
      title: x.title as string,
      url: x.url as string,
      body: x.body as string,
      ...(x.about !== undefined ? { about: x.about as string } : {}),
    };
  });
}

export function encodeCursor(pos: { p: string; o: number }): string {
  return bytesToBase64Url(utf8Encoder.encode(JSON.stringify({ p: pos.p, o: pos.o })));
}

export function decodeCursor(cursor: unknown): { p: string; o: number } | null {
  if (cursor === '' || cursor == null) return { p: '', o: 0 };
  if (
    typeof cursor !== 'string' ||
    cursor.length > 256 ||
    !/^[A-Za-z0-9_-]+$/.test(cursor)
  )
    return null;
  try {
    const v: unknown = JSON.parse(utf8Decoder.decode(base64UrlToBytes(cursor)));
    if (!plainObject(v) || Object.keys(v).sort().join(',') !== 'o,p') return null;
    if (typeof v.p !== 'string' || !reportPath.test(v.p)) return null;
    if (!Number.isSafeInteger(v.o) || (v.o as number) < 0 || (v.o as number) > 8)
      return null;
    return { p: v.p, o: v.o as number };
  } catch {
    return null;
  }
}

export function matchesQuery(item: CandidateItem, needle: string): boolean {
  if (!needle) return true;
  return [
    item.date,
    item.task,
    item.category,
    item.title,
    item.topic,
    item.url,
    item.body,
  ]
    .join(' ')
    .toLowerCase()
    .includes(needle);
}

export interface PageOptions {
  status?: StatusFilter;
  limit?: number;
  q?: string;
  date?: string;
  task?: string;
  source?: string;
  cursor?: string;
  maxScan?: number;
}

export async function paginateCandidates(
  files: Array<{ path: string }>,
  loadItems: (f: {
    path: string;
  }) => Promise<{ skip?: boolean; items?: CandidateItem[] } | null>,
  options: PageOptions = {},
) {
  const status = options.status ?? 'all';
  const limit = options.limit ?? 20;
  const q = options.q ?? '';
  const date = options.date ?? '';
  const task = options.task ?? '';
  const source = options.source ?? '';
  const maxScan = options.maxScan ?? 60;

  if (!STATUSES.includes(status)) throw new QueryError('Invalid status');
  if (!Number.isInteger(limit) || limit < 1 || limit > 50)
    throw new QueryError('Invalid limit');
  if (typeof q !== 'string' || q.length > 80)
    throw new QueryError('Invalid query string');
  if (date && !validIsoDate(date)) throw new QueryError('Invalid date');
  if (task && !TASK_RE.test(task)) throw new QueryError('Invalid task');
  if (source && !/^[a-z0-9][a-z0-9-]{0,23}$/.test(source))
    throw new QueryError('Invalid source');
  if (!Number.isInteger(maxScan) || maxScan < 1 || maxScan > 500)
    throw new QueryError('Invalid scan budget');
  const pos = decodeCursor(options.cursor ?? '');
  if (!pos) throw new QueryError('Invalid cursor');

  const names = new Map<string, string>();
  const key = (p: string) => names.get(p) ?? reportKey(p);
  const sorted = files
    .filter((f) => {
      if (!f || typeof f.path !== 'string') return false;
      const m = reportLocation(f.path);
      if (!m) return false;
      names.set(f.path, m.legacy);
      return (!date || m.date === date) && (!task || m.task === task);
    })
    .slice()
    .sort((a, b) =>
      key(a.path) > key(b.path) ? -1 : key(a.path) < key(b.path) ? 1 : 0,
    );

  const totalFiles = sorted.length;
  const needle = q.trim().toLowerCase();
  const out: CandidateItem[] = [];
  let skipped = 0;
  let scanned = 0;
  let startIdx = 0;
  let skipMatches = 0;

  const cursorKey = key(pos.p);
  if (pos.p) {
    const exact = sorted.findIndex((f) => key(f.path) === cursorKey);
    if (exact !== -1) {
      startIdx = exact;
      skipMatches = pos.o;
    } else {
      startIdx = sorted.findIndex((f) => key(f.path) < cursorKey);
      if (startIdx === -1)
        return { items: [], nextCursor: null, totalFiles, skipped: 0, scanned: 0 };
      skipMatches = 0;
    }
  }

  let i = startIdx;
  while (i < sorted.length) {
    if (scanned >= maxScan) {
      return {
        items: out,
        nextCursor: encodeCursor({ p: sorted[i].path, o: 0 }),
        totalFiles,
        skipped,
        scanned,
      };
    }
    const count = Math.min(4, sorted.length - i, maxScan - scanned);
    const batchFiles = sorted.slice(i, i + count);
    const batch = await Promise.all(batchFiles.map((f) => loadItems(f)));
    scanned += count;

    for (let b = 0; b < batch.length; b++) {
      const fileIdx = i + b;
      const res = batch[b] || { skip: true };
      if (res.skip || !Array.isArray(res.items)) {
        skipped++;
        continue;
      }
      const matches = res.items.filter(
        (it) =>
          (status === 'all' || it.status === status) &&
          (!source || (it.source || '') === source) &&
          matchesQuery(it, needle),
      );
      const startO =
        fileIdx === startIdx && cursorKey === key(batchFiles[b].path)
          ? Math.min(skipMatches, matches.length)
          : 0;
      const remaining = matches.slice(startO);
      const take = remaining.slice(0, Math.max(0, limit - out.length));
      out.push(...take);

      if (out.length >= limit) {
        const consumed = startO + take.length;
        const hasMoreInReport = consumed < matches.length;
        const hasMoreReports = fileIdx + 1 < sorted.length;
        return {
          items: out,
          nextCursor:
            hasMoreInReport || hasMoreReports
              ? encodeCursor({ p: batchFiles[b].path, o: consumed })
              : null,
          totalFiles,
          skipped,
          scanned,
        };
      }
    }
    i += count;
  }
  return { items: out, nextCursor: null, totalFiles, skipped, scanned };
}
