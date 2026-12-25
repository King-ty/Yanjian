// Shared candidate projection used by Worker's web APIs and the CLI / MCP agent tools.
// Report files stay immutable; review status is computed dynamically from the
// accepted library, dismissed IDs and (for source-level feedback) feedback.json,
// including canonical URL/DOI deduplication across days and agents.
import {candidateId, reportPath, reportLimit, marker, validateReport, validIsoDate} from './reports.mjs';
import {treeShaOK} from './git-trees.mjs';
import {canonicalKeyFor, buildRecordKeyIndex} from './dedup.mjs';
import {feedbackKeyMap} from './feedback.mjs';

export {validIsoDate};

const utf8Decoder = new TextDecoder('utf-8', {fatal: true});
const utf8Encoder = new TextEncoder();

export const STATUSES = ['pending', 'accepted', 'dismissed', 'all'];
export const TASK_RE = /^(?:daily|weekly|start|agent-[a-z0-9][a-z0-9-]{0,23})$/;

export class QueryError extends Error {
  constructor(message = 'Invalid query') {
    super(message);
    this.status = 400;
  }
}

export function regularBlob(f) {
  return !!f && f.type === 'blob' && f.mode === '100644' && treeShaOK(f.sha);
}

export function plainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function decodeGitBlob(file, blob, max = reportLimit) {
  if (!blob || blob.sha !== file.sha || blob.encoding !== 'base64' ||
      typeof blob.content !== 'string' || blob.content.length > max * 1.6 || blob.size > max) {
    throw new Error('Invalid blob');
  }
  const raw = atob(blob.content);
  if (raw.length > max) throw new Error('Blob too large');
  const bytes = new Uint8Array(raw.length);
  for (let n = 0; n < bytes.length; n++) bytes[n] = raw.charCodeAt(n);
  return JSON.parse(utf8Decoder.decode(bytes));
}

export function parseReportText(text) {
  try {
    return typeof text === 'string' ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export async function reportCandidateIds(report, path, aliases = {}) {
  if (!validateReport(report, path)) return null;
  const out = [];
  for (const item of report.items) {
    const key = await candidateId(report, item);
    const mapped = aliases && typeof aliases[key] === 'string' ? aliases[key] : key;
    if (typeof mapped !== 'string' || !marker.test(mapped) ||
        !mapped.startsWith('AUTO-' + report.date + '-' + report.task + '-')) {
      return null;
    }
    out.push({...item, id: mapped});
  }
  return out;
}

export function statusSets(deskData, feedbackLedger = {items: []}) {
  const entries = Array.isArray(deskData?.entries) ? deskData.entries : [];
  const dismissed = Array.isArray(deskData?.dismissed) ? deskData.dismissed : [];
  const fItems = Array.isArray(feedbackLedger?.items) ? feedbackLedger.items : [];
  const feedbackById = new Map();
  for (const f of fItems) feedbackById.set(f.id, f);
  return {
    accepted: new Set(entries.map(e => e.id)),
    dismissed: new Set(dismissed),
    recordKeys: buildRecordKeyIndex(entries),
    feedbackById,
    feedbackByKey: feedbackKeyMap({version: 1, items: fItems}),
  };
}

export function statusOf(id, sets) {
  return sets.accepted.has(id) ? 'accepted' : sets.dismissed.has(id) ? 'dismissed' : 'pending';
}

function evaluateCandidate(id, url, title, sets) {
  const {key, strong} = canonicalKeyFor({url, title});
  if (sets.accepted.has(id)) return {status: 'accepted', recordId: id, reason: '', key};
  if (strong && sets.recordKeys && sets.recordKeys.has(key)) {
    return {status: 'accepted', recordId: sets.recordKeys.get(key), reason: '', key};
  }
  if (sets.dismissed.has(id)) {
    return {status: 'dismissed', recordId: id, reason: sets.feedbackById?.get(id)?.reason || '', key};
  }
  if (strong && sets.feedbackByKey && sets.feedbackByKey.has(key)) {
    return {status: 'dismissed', recordId: id, reason: sets.feedbackByKey.get(key).reason || '', key};
  }
  return {status: 'pending', recordId: id, reason: '', key};
}

export function toCandidateItems(report, itemsWithId, sets) {
  return itemsWithId.map(x => {
    const ev = evaluateCandidate(x.id, x.url, x.title, sets);
    return {
      id: x.id,
      status: ev.status,
      recordId: ev.recordId,
      reason: ev.reason,
      dedupKey: ev.key,
      source: report.task.startsWith('agent-') ? (report.source || report.task.slice(6)) : '',
      date: report.date,
      task: report.task,
      category: x.category,
      topic: x.topic,
      title: x.title,
      url: x.url,
      body: x.body,
      ...(x.about !== undefined ? {about: x.about} : {}),
    };
  });
}

export function encodeCursor(pos) {
  const bytes = utf8Encoder.encode(JSON.stringify({p: pos.p, o: pos.o}));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeCursor(cursor) {
  if (cursor === '' || cursor == null) return {p: '', o: 0};
  if (typeof cursor !== 'string' || cursor.length > 256 || !/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
  try {
    let b64 = cursor.replaceAll('-', '+').replaceAll('_', '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    const v = JSON.parse(utf8Decoder.decode(bytes));
    if (!plainObject(v) || Object.keys(v).sort().join(',') !== 'o,p') return null;
    if (typeof v.p !== 'string' || !reportPath.test(v.p)) return null;
    if (!Number.isSafeInteger(v.o) || v.o < 0 || v.o > 8) return null;
    return {p: v.p, o: v.o};
  } catch {
    return null;
  }
}

export function matchesQuery(item, needle) {
  if (!needle) return true;
  return [item.date, item.task, item.category, item.title, item.topic, item.url, item.body]
    .join(' ').toLowerCase().includes(needle);
}

export async function paginateCandidates(files, loadItems, options = {}) {
  const status = options.status ?? 'all';
  const limit = options.limit ?? 20;
  const q = options.q ?? '';
  const date = options.date ?? '';
  const task = options.task ?? '';
  const source = options.source ?? '';
  const maxScan = options.maxScan ?? 60;

  if (!STATUSES.includes(status)) throw new QueryError('Invalid status');
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new QueryError('Invalid limit');
  if (typeof q !== 'string' || q.length > 80) throw new QueryError('Invalid query string');
  if (date && !validIsoDate(date)) throw new QueryError('Invalid date');
  if (task && !TASK_RE.test(task)) throw new QueryError('Invalid task');
  if (source && (typeof source !== 'string' || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(source))) throw new QueryError('Invalid source');
  if (!Number.isInteger(maxScan) || maxScan < 1 || maxScan > 500) throw new QueryError('Invalid scan budget');
  const pos = decodeCursor(options.cursor ?? '');
  if (!pos) throw new QueryError('Invalid cursor');

  const sorted = files
    .filter(f => {
      if (!f || typeof f.path !== 'string') return false;
      const m = reportPath.exec(f.path);
      if (!m) return false;
      return (!date || m[1] === date) && (!task || m[2] === task);
    })
    .slice()
    .sort((a, b) => a.path > b.path ? -1 : a.path < b.path ? 1 : 0);

  const totalFiles = sorted.length;
  const needle = q.trim().toLowerCase();
  const out = [];
  let skipped = 0;
  let scanned = 0;
  let startIdx = 0;
  let skipMatches = 0;

  if (pos.p) {
    const exact = sorted.findIndex(f => f.path === pos.p);
    if (exact !== -1) {
      startIdx = exact;
      skipMatches = pos.o;
    } else {
      startIdx = sorted.findIndex(f => f.path < pos.p);
      if (startIdx === -1) return {items: [], nextCursor: null, totalFiles, skipped: 0, scanned: 0};
      skipMatches = 0;
    }
  }

  let i = startIdx;
  while (i < sorted.length) {
    if (scanned >= maxScan) {
      return {
        items: out,
        nextCursor: encodeCursor({p: sorted[i].path, o: 0}),
        totalFiles,
        skipped,
        scanned,
      };
    }
    const count = Math.min(4, sorted.length - i, maxScan - scanned);
    const batchFiles = sorted.slice(i, i + count);
    const batch = await Promise.all(batchFiles.map(f => loadItems(f)));
    scanned += count;

    for (let b = 0; b < batch.length; b++) {
      const fileIdx = i + b;
      const res = batch[b] || {skip: true};
      if (res.skip || !Array.isArray(res.items)) {
        skipped++;
        continue;
      }
      const matches = res.items.filter(it =>
        (status === 'all' || it.status === status) &&
        (!source || (it.source || '') === source) &&
        matchesQuery(it, needle));
      const startO = fileIdx === startIdx && pos.p === batchFiles[b].path ? Math.min(skipMatches, matches.length) : 0;
      const remaining = matches.slice(startO);
      const take = remaining.slice(0, Math.max(0, limit - out.length));
      out.push(...take);

      if (out.length >= limit) {
        const consumed = startO + take.length;
        const hasMoreInReport = consumed < matches.length;
        const hasMoreReports = fileIdx + 1 < sorted.length;
        return {
          items: out,
          nextCursor: hasMoreInReport || hasMoreReports ? encodeCursor({p: batchFiles[b].path, o: consumed}) : null,
          totalFiles,
          skipped,
          scanned,
        };
      }
    }
    i += count;
  }
  return {items: out, nextCursor: null, totalFiles, skipped, scanned};
}
