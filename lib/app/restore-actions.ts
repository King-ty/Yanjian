import {
  backupContents,
  type BackupDeps,
  type BackupSession,
} from './backup-actions.ts';
import { workspaceArchive, openBackup, diffBackup } from '../domain/backup.ts';
import { emptyWorkspace, type WorkspaceState } from '../domain/workspace.ts';
import type { Conflict } from '../domain/types.ts';
import { editVersion, pendingEdits } from '../platform/workspace-tx.ts';
import type { SyncLock } from '../platform/locks.ts';
import { mergeRestored } from '../sync/restore-merge.ts';

type RestorePlan = {
  id: string;
  session: BackupSession;
  revision: number;
  state: WorkspaceState;
  conflicts: Conflict[];
  pending: number;
};
type RestoreDeps = BackupDeps & {
  busy: () => boolean;
  detach: () => void;
  refresh: () => Promise<void>;
  lock: SyncLock;
};
export type RestoreMode = 'merge' | 'replace';
export type RestoreInput = { file: string } | { snapshot: string };
const stale = () => Error('资料已变化，请重新预览');
export function createRestoreActions(deps: RestoreDeps) {
  // The UI receives only counts and an opaque one-use id. The checked data
  // and exact workspace revision remain private until confirmation.
  let plan: RestorePlan | undefined;
  let generation = 0;
  function cancelRestore() {
    generation++;
    plan = undefined;
  }
  return {
    cancelRestore,
    async previewRestore(input: RestoreInput, mode: RestoreMode = 'merge') {
      cancelRestore();
      const gen = generation,
        session = deps.active(),
        here = session.store.getSnapshot();
      const backup = await openBackup(
        'file' in input
          ? input.file
          : JSON.stringify(
              await workspaceArchive(await backupContents(deps, input.snapshot)),
            ),
      );
      const { source, partial, exportedAt, pending } = backup;
      const current = deps.connection();
      if (
        gen !== generation ||
        session !== deps.active() ||
        here.revision !== session.store.getSnapshot().revision
      )
        throw stale();
      if (
        session.key &&
        source &&
        (source.expectedRepoId !== current.expectedRepoId ||
          source.branch !== current.branch)
      )
        throw Error('备份归属与当前工作区不符');
      if (mode === 'replace' && partial) throw Error('旧版或不完整备份只支持合并');
      const merge = mode === 'merge';
      const next = merge ? mergeRestored(here.state, backup.state) : backup;
      const conflicts = [
        ...new Map(
          [
            ...(merge ? here.conflicts : []),
            ...backup.conflicts,
            ...next.conflicts,
          ].map((c) => [c.id, c]),
        ).values(),
      ];
      const id = crypto.randomUUID();
      plan = {
        id,
        session,
        revision: here.revision,
        state: next.state,
        conflicts,
        pending: Math.max(1, pending ?? 0, merge ? pendingEdits(here.meta) : 0),
      };
      return {
        id,
        mode,
        source,
        partial: !!partial,
        exportedAt,
        pending,
        conflicts: conflicts.length,
        diff: diffBackup(here.state, backup.state),
      };
    },
    async confirmRestore(id: string) {
      const p = plan;
      if (!p || p.id !== id) throw stale();
      cancelRestore();
      const gen = generation;
      await deps.lock.run(async () => {
        if (
          gen !== generation ||
          deps.active() !== p.session ||
          p.session.store.getSnapshot().revision !== p.revision
        )
          throw stale();
        if (deps.busy()) throw Error('正在同步或推送，请稍后重试');
        const { store } = p.session;
        await store.transact(
          (tx) => {
            if (
              gen !== generation ||
              deps.active() !== p.session ||
              tx.original.revision !== p.revision
            )
              throw stale();
            if (deps.busy()) throw Error('正在同步或推送，请稍后重试');
            deps.detach();
            tx.restoreReports(p.state.reports);
            tx.applyWorkspace(p.state);
            tx.setConflicts(p.conflicts);
            tx.setBase({
              headOid: '',
              state: emptyWorkspace(),
              fileShas: {},
              fileTexts: {},
            });
            tx.setUndo([]);
            tx.updateMeta({
              restored: 'offline',
              autoBlocked: null,
              unverifiedOps: [],
              pendingCommit: undefined,
              notBefore: 0,
              zoteroJobs: {},
              zoteroMode: 'manual',
              dirtySince: deps.platform.now(),
              pendingEdits: p.pending,
              editVersion: editVersion(tx.original.meta) + p.pending,
            });
          },
          { remote: true, forceBackup: true, reason: 'pre-restore' },
        );
        await deps.refresh();
      });
    },
  };
}
