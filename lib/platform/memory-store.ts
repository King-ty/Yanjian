// Pure in-memory LocalStore implementation sharing workspace-tx semantics with IndexedDB store.
// Used by Obsidian plugin (in-memory mirror of GitHub), CLI tools and unit tests.

import type { BackupInfo, LocalSnapshot, LocalStore } from './types.ts';
import { cloneWorkspace, emptyWorkspace } from '../domain/workspace.ts';
import { createDraftSession } from './workspace-tx.ts';

export function createMemoryLocalStore(initial?: Partial<LocalSnapshot>): LocalStore {
  const now = () => Date.now();
  let snapshot: LocalSnapshot = {
    state: emptyWorkspace(),
    base: { headOid: '', state: emptyWorkspace(), fileShas: {}, fileTexts: {} },
    meta: { dirtySince: null, unverifiedOps: [], notBefore: 0, autoBlocked: null },
    conflicts: [],
    revision: 0,
    ...initial,
  };
  const backups: Array<{ info: BackupInfo; state: LocalSnapshot['state'] }> = [];
  const listeners = new Set<(s: LocalSnapshot) => void>();

  const emit = () => {
    for (const fn of listeners) fn(snapshot);
  };

  return {
    async open() {},

    getSnapshot() {
      return snapshot;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async reload() {},

    async transact(mutator, opts = {}) {
      const prev = snapshot;
      const session = createDraftSession(prev);
      mutator(session.tx);
      if (!session.hasAnyChange(opts.forceBackup)) return;

      const next = session.finalize(prev, now(), opts.remote);
      if (opts.forceBackup) {
        const info: BackupInfo = {
          id: now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
          at: now(),
          reason: opts.reason || 'manual',
        };
        backups.unshift({ info, state: cloneWorkspace(prev.state) });
        if (backups.length > 30) backups.length = 30;
      }
      snapshot = next;
      emit();
    },

    async listBackups() {
      return backups.map((b) => ({ ...b.info })).sort((a, b) => b.at - a.at);
    },

    async readBackup(id) {
      const found = backups.find((b) => b.info.id === id);
      return found ? cloneWorkspace(found.state) : null;
    },

    close() {
      listeners.clear();
    },
  };
}
