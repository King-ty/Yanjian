import { pendingEdits } from '../platform/workspace-tx.ts';
import { workspaceArchive, type BackupContents } from '../domain/backup.ts';
import { canonical } from '../utils/canonical.ts';
import { snapshotInterval } from '../platform/history.ts';
import type { Platform, LocalStore } from '../platform/types.ts';
import type { ConnectionConfig } from './types.ts';

export async function saveIfChanged(
  store: LocalStore,
  now: number,
  active = () => true,
) {
  const before = store.getSnapshot();
  const latest = (await store.listBackups())[0];
  if (latest && now >= latest.at && now - latest.at < snapshotInterval) return false;
  if (latest) {
    const row = await store.readBackupRow(latest.id);
    if (
      row &&
      canonical(row.state) === canonical(before.state) &&
      canonical(row.conflicts ?? []) === canonical(before.conflicts)
    )
      return false;
  }
  if (!active()) return false;
  await store.transact(
    (tx) => {
      if (!active() || tx.original.revision !== before.revision)
        throw Error('资料已变化，请重试');
    },
    { forceBackup: true, reason: 'auto' },
  );
  return true;
}

// One delayed attempt per editing burst. Merely opening the workspace and
// receiving remote metadata never starts the timer.
export function backupAfterEdits(store: LocalStore, now: () => number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  return {
    request() {
      if (!active || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        void saveIfChanged(store, now(), () => active).catch(() => {});
      }, snapshotInterval);
      (timer as unknown as { unref?: () => void }).unref?.();
    },
    stop() {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}
export type BackupSession = { store: LocalStore; key: string };
export type BackupDeps = {
  active: () => BackupSession;
  connection: () => ConnectionConfig;
  platform: Pick<Platform, 'downloadFile' | 'now'>;
};
export async function backupContents(
  deps: BackupDeps,
  id?: string,
): Promise<BackupContents> {
  const { platform } = deps;
  const active = deps.active();
  const source = active.key ? deps.connection() : null;
  if (id !== undefined) {
    const row = await active.store.readBackupRow(id);
    if (!row) throw Error('本机快照已不存在');
    return {
      state: row.state,
      conflicts: row.conflicts ?? [],
      source,
      pending: row.info.pending ?? null,
      exportedAt: new Date(row.info.at).toISOString(),
      partial: row.conflicts === undefined,
    };
  }
  const snap = active.store.getSnapshot();
  return {
    exportedAt: new Date(platform.now()).toISOString(),
    state: snap.state,
    conflicts: snap.conflicts,
    pending: pendingEdits(snap.meta),
    source,
  };
}

export function createBackupActions(deps: BackupDeps) {
  return {
    async exportLocalBackup(id?: string) {
      const active = deps.active();
      const archive = await workspaceArchive(await backupContents(deps, id));
      if (active !== deps.active()) throw Error('工作区已切换');
      await deps.platform.downloadFile(
        'yanjian-local-backup-' + Date.now() + '.json',
        JSON.stringify({ ...archive, note: '本导出不含任何 GitHub/Zotero Token' }) +
          '\n',
      );
    },
    async createLocalSnapshot() {
      const active = deps.active();
      await active.store.transact(
        () => {
          if (active !== deps.active()) throw Error('工作区已切换');
        },
        { forceBackup: true, reason: 'manual' },
      );
    },
    async listLocalSnapshots() {
      const active = deps.active();
      const rows = await active.store.listBackups();
      if (active !== deps.active()) throw Error('工作区已切换');
      return rows;
    },
  };
}
