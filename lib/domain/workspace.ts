import { workspaceReportPaths, assertReportTwins } from './report-files.ts';
import {
  parseRecord,
  recordPath,
  formatRecord,
  viewOf,
  indexText,
  stateText,
  idOK,
} from './records.ts';
import {
  parseFeedback,
  feedbackText,
  validFeedbackItem,
  FEEDBACK_PATH,
} from './feedback.ts';
import { parseIntegrations, integrationsText } from './integrations.ts';
import { reportPath, validateReport, candidateId, validIsoDate } from './reports.ts';
import { canonicalKeyFor } from './dedup.ts';
import { prettyCanonicalJson } from '../utils/canonical.ts';
export { canonical } from '../utils/canonical.ts';
export { canonicalJsonEqual as jsonEquivalent } from '../utils/canonical.ts';

export interface WorkspaceState {
  records: Record<string, RecordEntryMapValue>;
  decisions: Record<string, DecisionValue>;
  tombstones: Record<string, TombstoneValue>;
  aliases: Record<string, string>;
  integrations: import('./types.ts').IntegrationsData;
  interests: string;
  reports: Record<string, import('./types.ts').Report>;
}

export type RecordEntryMapValue = import('./types.ts').RecordEntry;
export type DecisionValue = import('./types.ts').Decision;
export type TombstoneValue = import('./types.ts').Tombstone;

export interface StoredBase {
  /** False only for a disk-backed base whose contents have not been read yet. */
  loaded?: boolean;
  cache?: { scope: string; directories: Record<string, string>; digest: string };
  headOid: string;
  state: WorkspaceState;
  fileShas?: Record<string, string>;
  fileTexts?: Record<string, string>;
}

export const TOMBSTONES_PATH = 'data/tombstones.json';
export const DECISIONS_DIR = 'data/decisions';
export const decisionsPathRe = /^data\/decisions\/\d{4}-(?:0[1-9]|1[0-2])\.json$/;
export const recordFileRe =
  /^records\/(?:paper|question|note|idea)\/[a-zA-Z0-9_-]{1,64}\.md$/;

const deepClone = <T>(v: T): T =>
  typeof structuredClone === 'function'
    ? structuredClone(v)
    : JSON.parse(JSON.stringify(v));

export function cloneWorkspace(state: WorkspaceState): WorkspaceState {
  return deepClone(state);
}

export function emptyWorkspace(): WorkspaceState {
  return {
    records: {},
    decisions: {},
    tombstones: {},
    aliases: {},
    integrations: { version: 1 },
    interests: '# Reading interests\n',
    reports: {},
  };
}

export const validDecision = (v: unknown): v is DecisionValue => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    Object.keys(o).length === 4 &&
    ['status', 'reason', 'at', 'deviceId'].every((k) => Object.hasOwn(o, k)) &&
    o.status === 'dismissed' &&
    typeof o.reason === 'string' &&
    o.reason.length <= 40 &&
    typeof o.at === 'string' &&
    validIsoDate(o.at.slice(0, 10)) &&
    Number.isFinite(Date.parse(o.at)) &&
    typeof o.deviceId === 'string' &&
    o.deviceId.length <= 64
  );
};

export const validTombstone = (v: unknown): v is TombstoneValue => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    Object.keys(o).length === 4 &&
    ['id', 'kind', 'deletedAt', 'deviceId'].every((k) => Object.hasOwn(o, k)) &&
    idOK(o.id) &&
    ['paper', 'question', 'note', 'idea'].includes(o.kind as string) &&
    typeof o.deletedAt === 'string' &&
    validIsoDate(o.deletedAt.slice(0, 10)) &&
    Number.isFinite(Date.parse(o.deletedAt)) &&
    typeof o.deviceId === 'string' &&
    o.deviceId.length <= 64
  );
};

function decisionMonth(cid: string, d: DecisionValue, candidateDate?: string): string {
  if (candidateDate && /^\d{4}-\d{2}-/.test(candidateDate))
    return candidateDate.slice(0, 7);
  return d.at.slice(0, 7);
}

function toFilesRecord(
  files: Map<string, string> | Record<string, string>,
): Map<string, string> {
  return files instanceof Map ? files : new Map(Object.entries(files));
}

export interface ParseWorkspaceResult {
  state: WorkspaceState;
  warnings: string[];
}

export function parseWorkspaceFromFiles(
  input: Map<string, string> | Record<string, string>,
): ParseWorkspaceResult {
  const files = toFilesRecord(input);
  const state = emptyWorkspace();
  const warnings: string[] = [];

  for (const [path, text] of [...files.entries()].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    if (!recordFileRe.test(path)) continue;
    try {
      const entry = parseRecord(text);
      if (recordPath(entry) !== path) {
        warnings.push('Misplaced record path ignored: ' + path);
        continue;
      }
      state.records[entry.id] = entry;
    } catch {
      warnings.push('Invalid record Markdown ignored: ' + path);
    }
  }

  for (const [path, text] of [...files.entries()].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    if (!reportPath.test(path)) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      if (validateReport(parsed, path)) state.reports[path] = parsed;
      else warnings.push('Invalid report schema ignored: ' + path);
    } catch {
      warnings.push('Invalid report JSON ignored: ' + path);
    }
  }

  const tombText = files.get(TOMBSTONES_PATH);
  if (tombText !== undefined) {
    try {
      const parsed = JSON.parse(tombText) as { version?: unknown; items?: unknown };
      if (
        !parsed ||
        parsed.version !== 1 ||
        !Array.isArray(parsed.items) ||
        !parsed.items.every(validTombstone)
      ) {
        throw new Error('schema');
      }
      for (const t of parsed.items) state.tombstones[t.id] = t;
    } catch {
      warnings.push('Invalid tombstones file ignored');
    }
  }

  for (const [path, text] of [...files.entries()].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    if (!decisionsPathRe.test(path)) continue;
    try {
      const parsed = JSON.parse(text) as { version?: unknown; items?: unknown };
      if (
        !parsed ||
        parsed.version !== 1 ||
        !parsed.items ||
        typeof parsed.items !== 'object' ||
        Array.isArray(parsed.items)
      ) {
        throw new Error('schema');
      }
      for (const [cid, d] of Object.entries(parsed.items as Record<string, unknown>)) {
        if (!idOK(cid) || !validDecision(d)) throw new Error('item');
        const prev = state.decisions[cid];
        if (!prev || prev.at <= (d as DecisionValue).at)
          state.decisions[cid] = d as DecisionValue;
      }
    } catch {
      warnings.push('Invalid decisions shard ignored: ' + path);
    }
  }

  // Bridge legacy state.json.dismissed and feedback.json written by v0.4.0 Worker.
  const feedbackRaw = files.get(FEEDBACK_PATH);
  if (feedbackRaw !== undefined) {
    try {
      const ledger = parseFeedback(feedbackRaw);
      for (const item of ledger.items) {
        if (!state.decisions[item.id]) {
          state.decisions[item.id] = {
            status: 'dismissed',
            reason: item.reason,
            at: item.at,
            deviceId: 'legacy-feedback',
          };
        }
      }
    } catch {
      warnings.push('Invalid feedback.json ignored');
    }
  }

  for (const legacyPath of ['data/state.json', 'data/desk.json']) {
    const text = files.get(legacyPath);
    if (text === undefined) continue;
    try {
      const obj = JSON.parse(text) as {
        dismissed?: unknown;
        order?: unknown;
        version?: unknown;
      };
      // A v2 manifest carries no legacy decision IDs. Dedicated readers
      // verify its checksum and its referenced parts at the pinned revision.
      if (legacyPath === 'data/desk.json' && obj?.version === 2) continue;
      if (
        !obj ||
        typeof obj !== 'object' ||
        Array.isArray(obj) ||
        (obj.version !== undefined && obj.version !== 1) ||
        (obj.dismissed !== undefined &&
          (!Array.isArray(obj.dismissed) || !obj.dismissed.every(idOK))) ||
        (obj.order !== undefined &&
          (!Array.isArray(obj.order) || !obj.order.every(idOK)))
      ) {
        warnings.push('Invalid metadata in ' + legacyPath);
      }
      if (Array.isArray(obj?.dismissed)) {
        for (const id of obj.dismissed) {
          if (idOK(id) && !state.decisions[id]) {
            state.decisions[id] = {
              status: 'dismissed',
              reason: '',
              at: '1970-01-01T00:00:00.000Z',
              deviceId: 'legacy-state',
            };
          }
        }
      }
    } catch {
      warnings.push('Invalid JSON ignored: ' + legacyPath);
    }
  }

  const aliasText = files.get('data/aliases.json');
  if (aliasText !== undefined) {
    try {
      const parsed = JSON.parse(aliasText) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error('schema');
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') state.aliases[k] = v;
        else warnings.push('Invalid entry in aliases.json');
      }
    } catch {
      warnings.push('Invalid aliases.json ignored');
    }
  }

  state.integrations = parseIntegrations(files.get('data/integrations.json') ?? null);
  state.interests = files.get('interests.md') ?? '# Reading interests\n';

  for (const id of Object.keys(state.tombstones)) {
    const t = state.tombstones[id];
    const rec = state.records[id];
    if (rec && rec.updatedAt > t.deletedAt) delete state.tombstones[id];
  }

  assertReportTwins(state.reports, files);
  return { state, warnings };
}

export interface CandidateMeta {
  id: string;
  path: string;
  report: import('./types.ts').Report;
  category: import('./types.ts').Category;
  title: string;
  topic: string;
  url: string;
  body: string;
  task: string;
  date: string;
  about?: string;
}

export async function buildCandidateIndex(
  state: Pick<WorkspaceState, 'reports' | 'aliases'>,
): Promise<Map<string, CandidateMeta>> {
  const out = new Map<string, CandidateMeta>();
  const paths = workspaceReportPaths(state.reports);
  for (const path of paths) {
    const report = state.reports[path];
    for (const item of report.items) {
      const rawId = await candidateId(report, item);
      const mapped = state.aliases[rawId] ?? rawId;
      if (!idOK(mapped) || !mapped.startsWith('AUTO-')) continue;
      if (!out.has(mapped)) {
        out.set(mapped, {
          id: mapped,
          path,
          report,
          category: item.category,
          title: item.title,
          topic: item.topic,
          url: item.url,
          body: item.body,
          task: report.task,
          date: report.date,
          ...(item.about !== undefined ? { about: item.about } : {}),
        });
      }
    }
  }
  return out;
}

export async function deriveFeedbackLedger(state: WorkspaceState) {
  const index = await buildCandidateIndex(state);
  const items: import('./types.ts').FeedbackItem[] = [];
  const entries = Object.entries(state.decisions).sort((a, b) => {
    if (a[1].at !== b[1].at) return a[1].at < b[1].at ? 1 : -1;
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  for (const [cid, d] of entries) {
    if (d.status !== 'dismissed') continue;
    const meta = index.get(cid);
    if (!meta) continue;
    const key = meta.about
      ? ''
      : canonicalKeyFor({ url: meta.url, title: meta.title }).key;
    const candidate = {
      id: cid,
      url: meta.url,
      title: meta.title,
      topic: meta.topic,
      category: meta.category,
      task: meta.task.slice(0, 32),
      key,
      reason: d.reason.slice(0, 40),
      at: d.at,
    };
    if (validFeedbackItem(candidate)) items.push(candidate);
  }
  return { version: 1 as const, items: items.slice(0, 5000) };
}

// Serialize the canonical managed files owned by Yanjian (never inbox/*).
// records/*.md ordering in desk.json/state.json matches state.order invariant
// required by legacy storage.mjs and scripts/library.mjs.
export async function serializeWorkspaceFiles(
  state: WorkspaceState,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const records = Object.values(state.records).sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  for (const r of records) out.set(recordPath(r), formatRecord(r));

  const tombstones = Object.values(state.tombstones).sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  out.set(TOMBSTONES_PATH, prettyCanonicalJson({ version: 1, items: tombstones }));

  const candidateIndex = await buildCandidateIndex(state);
  const byMonth = new Map<string, Record<string, DecisionValue>>();
  for (const [cid, d] of Object.entries(state.decisions)) {
    const month = decisionMonth(cid, d, candidateIndex.get(cid)?.date);
    const bucket = byMonth.get(month) || {};
    bucket[cid] = d;
    byMonth.set(month, bucket);
  }
  for (const [month, items] of [...byMonth.entries()].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    out.set(
      `${DECISIONS_DIR}/${month}.json`,
      prettyCanonicalJson({ version: 1, items }),
    );
  }

  const ledger = await deriveFeedbackLedger(state);
  out.set(FEEDBACK_PATH, feedbackText(ledger));

  out.set('data/aliases.json', prettyCanonicalJson(state.aliases));
  out.set('data/integrations.json', integrationsText(state.integrations));
  out.set('interests.md', state.interests);

  const desk = { version: 1 as const, entries: records };
  const view = viewOf(desk);
  out.set('data/desk.json', indexText(view));
  out.set('data/state.json', stateText(desk));
  return out;
}

export interface FileChange {
  path: string;
  content: string | null;
}

// Compute minimal outgoing file changes. Never emits deletions implicitly;
// explicit deletions are supplied via tombstonedPaths and only when present remotely.
