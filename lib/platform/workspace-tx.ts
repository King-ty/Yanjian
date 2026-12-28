// Shared draft session logic used by BOTH IndexedDB store and memory store so
// mutation semantics, applyWorkspace diffing and journal tracking never drift.

import type {
  Conflict,
  Decision,
  RecordEntry,
  Report,
  Tombstone,
} from '../domain/types.ts';
import {
  canonical,
  cloneWorkspace,
  type StoredBase,
  type WorkspaceState,
} from '../domain/workspace.ts';
import type { LocalSnapshot, SyncMeta, WorkspaceTx } from './types.ts';
import type { JournalDelta } from './unsynced-journal.ts';

export interface DirtyMaps {
  records: Map<string, RecordEntry | null>;
  decisions: Map<string, Decision | null>;
  tombstones: Map<string, Tombstone | null>;
  reports: Map<string, Report | null>;
}

export function cloneStoredBase(b: StoredBase): StoredBase {
  return {
    headOid: b.headOid,
    ...(b.cache
      ? { cache: { ...b.cache, directories: { ...b.cache.directories } } }
      : {}),
    state: cloneWorkspace(b.state),
    fileShas: { ...b.fileShas },
    fileTexts: { ...b.fileTexts },
  };
}

function putInto<T>(
  map: Record<string, T>,
  key: string,
  value: T,
  dirty: Map<string, T | null>,
): Record<string, T> {
  // The first dirty key takes ownership. Later writes are private to this draft.
  const next = dirty.size ? map : { ...map };
  Object.defineProperty(next, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
  dirty.set(key, value);
  return next;
}

function removeFrom<T>(
  map: Record<string, T>,
  key: string,
  dirty: Map<string, T | null>,
): Record<string, T> | null {
  if (!Object.hasOwn(map, key)) return null;
  const next = dirty.size ? map : { ...map };
  dirty.set(key, null);
  delete next[key];
  return next;
}

function diffMap<T>(
  prevMap: Record<string, T>,
  nextMap: Record<string, T>,
  onPut: (key: string, value: T) => void,
  onDelete: (key: string) => void,
): void {
  for (const k of new Set([...Object.keys(prevMap), ...Object.keys(nextMap)])) {
    if (prevMap[k] === nextMap[k] || canonical(prevMap[k]) === canonical(nextMap[k]))
      continue;
    const value = nextMap[k];
    if (value !== undefined) onPut(k, value);
    else onDelete(k);
  }
}

export interface DraftSession {
  state: WorkspaceState;
  base: StoredBase;
  meta: SyncMeta;
  conflicts: Conflict[];
  dirty: DirtyMaps;
  auxChanged: boolean;
  metaChanged: boolean;
  undo: NonNullable<LocalSnapshot['undo']>;
  undoChanged: boolean;
  baseChanged: boolean;
  conflictsChanged: boolean;
  tx: WorkspaceTx;
  hasEntityWrites(): boolean;
  hasAnyChange(forceBackup?: boolean): boolean;
  finalize(prev: LocalSnapshot, nowMs: number, remote?: boolean): LocalSnapshot;
  journalDelta(): JournalDelta | null;
}

export function pendingEdits(meta: SyncMeta) {
  return meta.dirtySince === null ? 0 : (meta.pendingEdits ?? 1);
}
export function editVersion(meta: SyncMeta) {
  return meta.editVersion ?? pendingEdits(meta);
}
export function acknowledgeEdits(meta: SyncMeta, captured: number): Partial<SyncMeta> {
  const remaining = Math.min(
    pendingEdits(meta),
    Math.max(0, editVersion(meta) - captured),
  );
  return { pendingEdits: remaining, dirtySince: remaining ? meta.dirtySince : null };
}

export function createDraftSession(prev: LocalSnapshot): DraftSession {
  const s: DraftSession = {
    // putInto/removeFrom copy each touched map only once. Retain the rest to identify
    // metadata-only transactions without walking all candidates.
    state: { ...prev.state },
    base: prev.base,
    meta: { ...prev.meta },
    conflicts: prev.conflicts,
    dirty: {
      records: new Map<string, RecordEntry | null>(),
      decisions: new Map<string, Decision | null>(),
      tombstones: new Map<string, Tombstone | null>(),
      reports: new Map<string, Report | null>(),
    },
    auxChanged: false,
    metaChanged: false,
    undo: prev.undo ?? [],
    undoChanged: false,
    baseChanged: false,
    conflictsChanged: false,
    tx: undefined as unknown as WorkspaceTx,
    hasEntityWrites() {
      return (
        s.auxChanged ||
        s.dirty.records.size > 0 ||
        s.dirty.decisions.size > 0 ||
        s.dirty.tombstones.size > 0 ||
        s.dirty.reports.size > 0
      );
    },
    hasAnyChange(forceBackup = false) {
      return (
        forceBackup ||
        s.hasEntityWrites() ||
        s.metaChanged ||
        s.undoChanged ||
        s.baseChanged ||
        s.conflictsChanged
      );
    },
    finalize(previous: LocalSnapshot, nowMs: number, remote = false) {
      if (
        !remote &&
        s.hasEntityWrites() &&
        s.meta.dirtySince === previous.meta.dirtySince
      ) {
        s.tx.updateMeta({
          dirtySince: previous.meta.dirtySince ?? nowMs,
          autoBlocked: null,
          editVersion: editVersion(previous.meta) + 1,
          pendingEdits: pendingEdits(previous.meta) + 1,
        });
      }
      return {
        state: s.state,
        base: s.base,
        meta: s.meta,
        conflicts: s.conflicts,
        undo: s.undo,
        revision: previous.revision + 1,
      };
    },
    journalDelta() {
      if (s.meta.dirtySince === null) return null;
      const delta: JournalDelta = {};
      let any = false;
      if (s.dirty.decisions.size) {
        delta.decisions = Object.fromEntries(s.dirty.decisions);
        any = true;
      }
      if (s.dirty.records.size) {
        delta.records = Object.fromEntries(s.dirty.records);
        any = true;
      }
      if (s.dirty.tombstones.size) {
        delta.tombstones = Object.fromEntries(s.dirty.tombstones);
        any = true;
      }
      if (s.state.interests !== prev.state.interests) {
        delta.interests = s.state.interests;
        any = true;
      }
      return any ? delta : null;
    },
  };

  const updateMeta = (patch: Partial<SyncMeta>) => {
    s.meta = { ...s.meta, ...patch };
    s.metaChanged = true;
  };

  s.tx = {
    original: prev,
    setUndo(steps) {
      s.undo = steps;
      s.undoChanged = true;
    },
    get state() {
      return s.state;
    },
    putRecord: (r) => {
      s.state.records = putInto(s.state.records, r.id, r, s.dirty.records);
    },
    deleteRecord: (id) => {
      const next = removeFrom(s.state.records, id, s.dirty.records);
      if (next) s.state.records = next;
    },
    putDecision: (cid, d) => {
      s.state.decisions = putInto(s.state.decisions, cid, d, s.dirty.decisions);
    },
    deleteDecision: (cid) => {
      const next = removeFrom(s.state.decisions, cid, s.dirty.decisions);
      if (next) s.state.decisions = next;
    },
    putTombstone: (t) => {
      s.state.tombstones = putInto(s.state.tombstones, t.id, t, s.dirty.tombstones);
    },
    deleteTombstone: (id) => {
      const next = removeFrom(s.state.tombstones, id, s.dirty.tombstones);
      if (next) s.state.tombstones = next;
    },
    addReport: (path, report) => {
      if (s.state.reports[path]) return; // immutable: never overwrite cached inbox file
      s.state.reports = putInto(s.state.reports, path, report, s.dirty.reports);
    },
    setAliases: (aliases) => {
      s.state.aliases = aliases;
      s.auxChanged = true;
    },
    setIntegrations: (integrations) => {
      s.state.integrations = integrations;
      s.auxChanged = true;
    },
    setInterests: (text) => {
      s.state.interests = text;
      s.auxChanged = true;
    },
    setBase: (base) => {
      s.base = cloneStoredBase(base);
      s.baseChanged = true;
    },
    setConflicts: (conflicts) => {
      s.conflicts = conflicts;
      s.conflictsChanged = true;
    },
    updateMeta,
    restoreReports(reports) {
      diffMap(
        s.state.reports,
        reports,
        (path, report) => {
          s.state.reports = putInto(s.state.reports, path, report, s.dirty.reports);
        },
        (path) => {
          s.state.reports = removeFrom(s.state.reports, path, s.dirty.reports)!;
        },
      );
    },
    applyWorkspace: (next) => {
      diffMap(
        s.state.records,
        next.records,
        (_k, r) => s.tx.putRecord(r),
        (id) => s.tx.deleteRecord(id),
      );
      diffMap(
        s.state.decisions,
        next.decisions,
        (cid, d) => s.tx.putDecision(cid, d),
        (cid) => s.tx.deleteDecision(cid),
      );
      diffMap(
        s.state.tombstones,
        next.tombstones,
        (_id, t) => s.tx.putTombstone(t),
        (id) => s.tx.deleteTombstone(id),
      );
      for (const path of Object.keys(next.reports)) {
        if (!s.state.reports[path]) s.tx.addReport(path, next.reports[path]);
      }
      if (canonical(s.state.aliases) !== canonical(next.aliases))
        s.tx.setAliases(next.aliases);
      if (canonical(s.state.integrations) !== canonical(next.integrations))
        s.tx.setIntegrations(next.integrations);
      if (s.state.interests !== next.interests) s.tx.setInterests(next.interests);
    },
  };

  return s;
}
