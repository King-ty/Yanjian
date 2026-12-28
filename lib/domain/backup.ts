import { INDEX_PATH, materializeIndex, verifyIndexParts } from './index-format.ts';
import { workspaceReportPaths } from './report-files.ts';
import {
  canonical,
  emptyWorkspace,
  parseWorkspaceFromFiles,
  serializeWorkspaceFiles,
  validDecision,
  validTombstone,
  type WorkspaceState,
} from './workspace.ts';
import { idOK, validRecord } from './records.ts';
import { validateReport } from './reports.ts';
import { validIntegrationsData, validExternalLinks } from './integrations.ts';
import type { Conflict } from './types.ts';
import {
  createArchive,
  verifyArchive,
  requireOk,
  rejectCredentials,
  MAX_ARCHIVE,
} from './backup-archive.ts';

export const BACKUP_META = '.checks/yanjian-local.json';
export type BackupSource = {
  ownerRepo: string;
  branch: string;
  expectedRepoId?: number;
};
export type BackupContents = {
  state: WorkspaceState;
  conflicts: Conflict[];
  exportedAt: string | null;
  pending: number | null;
  source: BackupSource | null;
  partial?: boolean;
};
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const safeId = (id: string) => idOK(id) && !Object.hasOwn(Object.prototype, id);
const typed = <T>(o: unknown, test: (v: T, k: string) => boolean) =>
  object(o) && Object.entries(o).every(([k, v]) => test(v as T, k));
const problem = 'Invalid workspace backup.';
function validState(s: WorkspaceState) {
  return (
    object(s) &&
    Object.keys(s).every((k) => Object.hasOwn(emptyWorkspace(), k)) &&
    typed(s.records, (r, id) => safeId(id) && validRecord(r) && r.id === id) &&
    typed(s.decisions, (d, id) => safeId(id) && validDecision(d)) &&
    typed(s.tombstones, (t, id) => safeId(id) && validTombstone(t) && t.id === id) &&
    typed(s.aliases, (v, id) => safeId(id) && typeof v === 'string' && safeId(v)) &&
    typed(s.reports, (r, p) => validateReport(r, p)) &&
    typeof s.interests === 'string' &&
    validIntegrationsData(s.integrations)
  );
}
function validConflict(c: Conflict) {
  if (
    !c ||
    !safeId(c.entityId) ||
    typeof c.id !== 'string' ||
    !c.id ||
    ![
      'records',
      'decisions',
      'preferences',
      'aliases',
      'tombstones',
      'integrations',
    ].includes(c.collection)
  )
    return false;
  if (
    Object.keys(c).some(
      (k) => !['id', 'entityId', 'collection', 'base', 'local', 'remote'].includes(k),
    )
  )
    return false;
  return [c.base, c.local, c.remote].every((v) => {
    if (v === null) return true;
    switch (c.collection) {
      case 'records':
        return validRecord(v) && v.id === c.entityId;
      case 'tombstones':
        return validTombstone(v) && v.id === c.entityId;
      case 'decisions':
        return validDecision(v);
      case 'aliases':
        return typeof v === 'string' && safeId(v);
      case 'preferences':
        return c.entityId === 'interests' && typeof v === 'string';
      case 'integrations':
        return c.entityId === 'settings'
          ? validIntegrationsData(v)
          : validExternalLinks({ [c.entityId]: v });
    }
  });
}
function checked(input: BackupContents) {
  requireOk(validState(input.state), problem);
  requireOk(
    Array.isArray(input.conflicts) &&
      input.conflicts.every(validConflict) &&
      new Set(input.conflicts.map((c) => c.id)).size === input.conflicts.length,
    problem,
  );
  workspaceReportPaths(input.state.reports);
  const { pending, exportedAt, source } = input;
  requireOk(
    pending === null || (Number.isSafeInteger(pending) && pending >= 0),
    problem,
  );
  requireOk(
    exportedAt === null ||
      (typeof exportedAt === 'string' && Number.isFinite(Date.parse(exportedAt))),
    problem,
  );
  requireOk(
    source === null ||
      (object(source) &&
        typeof source.ownerRepo === 'string' &&
        /^[\w.-]+\/[\w.-]+$/.test(source.ownerRepo) &&
        typeof source.branch === 'string' &&
        /^[\w.-]{1,200}$/.test(source.branch) &&
        !source.branch.includes('..') &&
        Number.isSafeInteger(source.expectedRepoId) &&
        Number(source.expectedRepoId) > 0),
    problem,
  );
  return {
    state: input.state,
    conflicts: input.conflicts,
    exportedAt,
    pending,
    source: source
      ? {
          ownerRepo: source.ownerRepo,
          branch: source.branch,
          expectedRepoId: source.expectedRepoId,
        }
      : null,
    partial: input.partial === true,
  };
}
export async function workspaceArchive(input: BackupContents) {
  const { state, ...metadata } = checked(input);
  const files = await serializeWorkspaceFiles(state);
  for (const [path, raw] of await materializeIndex(files.get(INDEX_PATH)!))
    files.set(path, raw);
  for (const [path, report] of Object.entries(state.reports))
    files.set(path, JSON.stringify(report) + '\n');
  files.set(BACKUP_META, JSON.stringify({ version: 1, ...metadata }) + '\n');
  return createArchive(files);
}
export function oldLocalBackup(raw: unknown) {
  requireOk(
    object(raw) &&
      !Object.hasOwn(raw, 'format') &&
      object(raw.state) &&
      typeof raw.exportedAt === 'string',
    problem,
  );
  rejectCredentials(JSON.stringify(raw));
  return checked({
    state: raw.state as unknown as WorkspaceState,
    conflicts: (raw.conflicts ?? []) as Conflict[],
    exportedAt: raw.exportedAt,
    source: null,
    pending: null,
    partial: true,
  });
}
export async function backupFromFiles(files: Map<string, string>) {
  const { state, warnings } = parseWorkspaceFromFiles(files);
  requireOk(!warnings.length, problem);
  const desk = JSON.parse(files.get('data/desk.json')!);
  if (desk?.version === 2) {
    const info = JSON.parse(files.get('data/state.json') ?? '{}');
    const order = info.order;
    requireOk(
      info.version === 1 &&
        Array.isArray(order) &&
        order.length === Object.keys(state.records).length &&
        order.every((id) => idOK(id) && Object.hasOwn(state.records, id)),
      problem,
    );
    const entries = order.map((id: string) => state.records[id]);
    await verifyIndexParts(
      files.get('data/desk.json')!,
      { version: 1, entries },
      async (path) => files.get(path) ?? null,
    );
  } else {
    requireOk(desk?.version === 1 && Array.isArray(desk.entries), problem);
    const partials = desk.partial ?? [];
    requireOk(Array.isArray(partials), problem);
    for (const row of desk.entries) {
      requireOk(validRecord(row) && safeId(row.id), problem);
      // A legacy embedded full record can fill a gap. A preview cannot.
      if (!Object.hasOwn(state.records, row.id)) {
        requireOk(
          !partials.includes(row.id) && !state.tombstones[row.id],
          'Missing full record.',
        );
        state.records[row.id] = row;
      }
    }
  }
  const settings = files.get('data/integrations.json');
  if (settings !== undefined)
    requireOk(validIntegrationsData(JSON.parse(settings)), problem);
  const info = files.get(BACKUP_META);
  const meta =
    info === undefined
      ? {
          version: 1,
          source: null,
          exportedAt: null,
          conflicts: [],
          pending: null,
          partial: true,
        }
      : JSON.parse(info);
  requireOk(meta?.version === 1, problem);
  const required = [
    'data/state.json',
    'data/tombstones.json',
    'data/integrations.json',
    'data/aliases.json',
    'data/feedback.json',
    'interests.md',
  ];
  return checked({
    ...meta,
    state,
    partial: meta.partial !== false || required.some((k) => !files.has(k)),
  });
}
export async function openBackup(text: string) {
  requireOk(
    new TextEncoder().encode(text).length <= MAX_ARCHIVE,
    'Backup is too large.',
  );
  const raw = JSON.parse(text);
  if (object(raw) && !Object.hasOwn(raw, 'format')) return oldLocalBackup(raw);
  return backupFromFiles(await verifyArchive(raw));
}
export function diffBackup(here: WorkspaceState, incoming: WorkspaceState) {
  function compare(a: Record<string, unknown>, b: Record<string, unknown>) {
    let added = 0,
      changed = 0,
      onlyHere = 0;
    for (const [id, value] of Object.entries(b)) {
      if (!Object.hasOwn(a, id)) added++;
      else if (canonical(a[id]) !== canonical(value)) changed++;
    }
    for (const id of Object.keys(a)) if (!Object.hasOwn(b, id)) onlyHere++;
    return { added, changed, onlyHere };
  }
  return {
    records: compare(here.records, incoming.records),
    reports: compare(here.reports, incoming.reports),
    decisions: compare(here.decisions, incoming.decisions),
    tombstones: compare(here.tombstones, incoming.tombstones),
    aliases: compare(here.aliases, incoming.aliases),
    settingsChanged:
      here.interests !== incoming.interests ||
      canonical(here.integrations) !== canonical(incoming.integrations),
  };
}
