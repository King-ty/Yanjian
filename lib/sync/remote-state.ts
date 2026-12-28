import { LEGACY_BYTES, needsParts } from '../domain/index-format.ts';
import { gitBlobSha } from './git-sha.ts';
import { assertReportTwins } from '../domain/report-files.ts';
import {
  parseWorkspaceFromFiles,
  decisionsPathRe,
  recordFileRe,
  canonical,
  type WorkspaceState,
  type StoredBase,
} from '../domain/workspace.ts';
import { parseRecord, recordPath, indexText, viewOf } from '../domain/records.ts';
import { canonicalJsonEqual, prettyCanonicalJson } from '../utils/canonical.ts';
import { reportPath, validateReport, isDiscussionPath } from '../domain/reports.ts';
import type { Report } from '../domain/types.ts';

// Files whose raw text we cache in base.fileTexts (small managed files only;
// records/*.md and inbox/*.json are cached as parsed entities in base.state,
// and data/desk.json is never fetched on pull).
export function isSmallCachedPath(p: string): boolean {
  if (p === 'interests.md') return true;
  if (p === 'data/desk.json' || isDiscussionPath(p) || p.startsWith('data/index/'))
    return false;
  return p.startsWith('data/') && p.endsWith('.json');
}

export function checkedMetadata(
  files: Map<string, string>,
  tracked: Map<string, string>,
) {
  for (const path of tracked.keys()) {
    if (isSmallCachedPath(path) && !files.has(path))
      throw new Error('同步文件缺失，已停止写入 · ' + path);
  }
  const parsed = parseWorkspaceFromFiles(files);
  if (parsed.warnings.length)
    throw new Error('同步文件损坏，已停止写入 · ' + parsed.warnings.join(', '));
  return parsed.state;
}

export interface RemoteAssembly {
  state: WorkspaceState;
  remoteTexts: Map<string, string>; // non-record/non-report remote texts at remoteHead
  fileShas: Record<string, string>;
  fileTexts: Record<string, string>;
}

export async function assembleRemoteState(
  base: StoredBase,
  remotePathShas: Map<string, string>,
  changedTexts: Map<string, string | null>,
): Promise<RemoteAssembly> {
  const baseFileShas = base.fileShas || {};
  const baseFileTexts = base.fileTexts || {};

  const smallFiles = new Map<string, string>();
  for (const [p, sha] of remotePathShas) {
    if (!isSmallCachedPath(p)) continue;
    if (baseFileShas[p] === sha && baseFileTexts[p] !== undefined) {
      smallFiles.set(p, baseFileTexts[p]!);
    } else {
      const t = changedTexts.get(p);
      if (typeof t === 'string') smallFiles.set(p, t);
    }
  }

  // parseWorkspaceFromFiles handles all small managed files + legacy bridges.
  const parsedSmall = checkedMetadata(smallFiles, remotePathShas);

  const records: WorkspaceState['records'] = {};
  const baseRecordsByPath = new Map<string, WorkspaceState['records'][string]>();
  for (const r of Object.values(base.state.records))
    baseRecordsByPath.set(recordPath(r), r);

  for (const [p, sha] of remotePathShas) {
    if (!recordFileRe.test(p)) continue;
    if (baseFileShas[p] === sha && baseRecordsByPath.has(p)) {
      const rec = baseRecordsByPath.get(p)!;
      records[rec.id] = rec;
    } else {
      const text = changedTexts.get(p);
      if (typeof text !== 'string') continue;
      try {
        const rec = parseRecord(text);
        if (recordPath(rec) === p) records[rec.id] = rec;
      } catch {
        // Malformed remote record is ignored (never overwritten back since tombstone absent).
      }
    }
  }

  const reports: WorkspaceState['reports'] = {};
  for (const [p, sha] of remotePathShas) {
    if (!reportPath.test(p)) continue;
    if (baseFileShas[p] === sha && base.state.reports[p]) {
      reports[p] = base.state.reports[p]!;
    } else {
      const text = changedTexts.get(p);
      if (typeof text !== 'string') continue;
      try {
        const parsed: unknown = JSON.parse(text);
        if (validateReport(parsed, p)) reports[p] = parsed as Report;
      } catch {
        // Skip malformed inbox JSON (immutable files never touched).
      }
    }
  }

  assertReportTwins(reports, remotePathShas);
  const state: WorkspaceState = {
    ...parsedSmall,
    records,
    reports,
  };

  return {
    state,
    remoteTexts: smallFiles,
    fileShas: Object.fromEntries(remotePathShas),
    fileTexts: Object.fromEntries(smallFiles),
  };
}

// Existing large v1 checkouts may use a different order or an empty
// dismissed array. Keep a byte-verified view intact during metadata-only
// normalization. Actual legacy decisions must still move to monthly files.
async function intactLegacyView(
  files: Map<string, string>,
  oldSha: string,
  records: WorkspaceState['records'],
) {
  const state = JSON.parse(files.get('data/state.json') ?? '{}');
  if (
    state?.version !== 1 ||
    !Array.isArray(state.order) ||
    state.order.length !== Object.keys(records).length ||
    new Set(state.order).size !== state.order.length ||
    !state.order.every(
      (id: unknown) => typeof id === 'string' && Object.hasOwn(records, id),
    ) ||
    (state.dismissed !== undefined &&
      (!Array.isArray(state.dismissed) || state.dismissed.length))
  )
    return false;
  const entries = state.order.map((id: string) => records[id]);
  const prior = indexText(
    viewOf({
      version: 1,
      entries,
      ...(state.dismissed !== undefined ? { dismissed: [] } : {}),
    }),
  );
  return (
    new TextEncoder().encode(prior).length <= LEGACY_BYTES &&
    (await gitBlobSha(prior)) === oldSha
  );
}

export async function computeOutgoingChanges(
  desiredState: WorkspaceState,
  remoteState: WorkspaceState,
  remotePathShas: Map<string, string>,
  remoteTexts: Map<string, string>,
  desiredFiles: Map<string, string>,
  forceDeskWrite = false,
): Promise<Array<{ path: string; content: string | null }>> {
  const changes: Array<{ path: string; content: string | null }> = [];

  // desk.json is a pure derived index: written when missing remotely, when state.json
  // is rewritten, or when derived content differs from remote records (never merely
  // because local base cache is empty, and never on unchanged dismiss-only batches).
  const remoteRecordByPath = new Map<string, WorkspaceState['records'][string]>();
  for (const r of Object.values(remoteState.records))
    remoteRecordByPath.set(recordPath(r), r);

  for (const [path, text] of desiredFiles) {
    if (path === 'data/desk.json') continue;
    if (recordFileRe.test(path)) {
      const id = path.slice(path.lastIndexOf('/') + 1, -3);
      const desiredRec = desiredState.records[id];
      if (!desiredRec) continue;
      if (!remotePathShas.has(path)) {
        changes.push({ path, content: text });
      } else {
        const remoteRec = remoteRecordByPath.get(path);
        const sameEntity =
          !!remoteRec && canonical(remoteRec) === canonical(desiredRec);
        if (!sameEntity) changes.push({ path, content: text });
      }
      continue;
    }
    const prev = remoteTexts.get(path);
    if (prev === undefined) {
      changes.push({ path, content: text });
      continue;
    }
    const equal = path.endsWith('.json')
      ? canonicalJsonEqual(text, prev)
      : text === prev;
    if (!equal) changes.push({ path, content: text });
  }

  // A missing local bucket means the last dismissal was restored. Keep
  // the shard (including an already empty one) in the same commit as feedback.
  for (const path of remotePathShas.keys()) {
    if (!decisionsPathRe.test(path) || desiredFiles.has(path)) continue;
    const empty = prettyCanonicalJson({ version: 1, items: {} });
    const previous = remoteTexts.get(path);
    if (previous === undefined) throw new Error('审核文件缺失 · ' + path);
    if (!canonicalJsonEqual(previous, empty)) changes.push({ path, content: empty });
  }

  // Structural invariant: whenever state.json is written (including one-time legacy
  // normalization removing `dismissed`), clean derived desk.json is written in the SAME
  // commit so state.json and desk.json never disagree on `dismissed` presence. Pure
  // dismissals on an already-normalized repo do not touch state.json -> desk.json untouched.
  const deskText = desiredFiles.get('data/desk.json');
  if (deskText) {
    const stateJsonChanged = changes.some((c) => c.path === 'data/state.json');
    // Reuse the per-record diff above. Comparing both sorted record sets
    // again makes a one-item review pay for the entire library twice.
    const recordsChanged =
      Object.keys(desiredState.records).length !== remoteRecordByPath.size ||
      changes.some((c) => recordFileRe.test(c.path));
    const oldSha = remotePathShas.get('data/desk.json');
    if (
      !forceDeskWrite &&
      !recordsChanged &&
      stateJsonChanged &&
      oldSha &&
      needsParts(deskText) &&
      (await intactLegacyView(remoteTexts, oldSha, remoteState.records))
    ) {
      changes.splice(
        changes.findIndex((c) => c.path === 'data/state.json'),
        1,
      );
    } else if (
      forceDeskWrite ||
      recordsChanged ||
      stateJsonChanged ||
      !remotePathShas.has('data/desk.json')
    ) {
      changes.push({ path: 'data/desk.json', content: deskText });
    } else {
      const expectedRemoteDesk = serializeDerivedDeskText(remoteState.records);
      if (
        deskText !== expectedRemoteDesk &&
        !canonicalJsonEqual(deskText, expectedRemoteDesk)
      ) {
        changes.push({ path: 'data/desk.json', content: deskText });
      }
    }
  }

  // Explicit deletions ONLY for tombstoned records that still exist on remote.
  for (const [id, t] of Object.entries(desiredState.tombstones)) {
    if (desiredState.records[id]) continue;
    const p = 'records/' + t.kind + '/' + id + '.md';
    if (recordFileRe.test(p) && remotePathShas.has(p)) {
      changes.push({ path: p, content: null });
    }
  }

  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export function serializeDerivedDeskText(
  recordsMap: WorkspaceState['records'],
): string {
  const records = Object.values(recordsMap).sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return indexText(viewOf({ version: 1, entries: records }));
}
