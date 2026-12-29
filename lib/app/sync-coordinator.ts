import { SyncError } from '../sync/errors.ts';
import { createSyncReceipt } from './sync-receipt.ts';
import type { LocalStore } from '../platform/types.ts';
import type { SyncLock } from '../platform/locks.ts';
import type { GitHubTransport } from '../sync/github-transport.ts';
import { SyncEngine } from '../sync/engine.ts';
import { AutoSyncQueue, type SyncPhase } from '../sync/auto-sync.ts';
import { createSyncSchedule, getSyncSchedule } from './sync-schedule.ts';
import type { LifecyclePort, SyncCoordinatorSnapshot, StorageLike } from './types.ts';

export function createSyncCoordinator(deps: {
  store: LocalStore;
  storage?: StorageLike;
  workspace?: string;
  rateUntil?: () => number;
  getTransport: (beforeRequest: () => void) => GitHubTransport | null;
  lock: SyncLock;
  getBranch: () => string;
  getExpectedRepoId?: () => number | undefined;
  canAutoSync: () => boolean;
  now: () => number;
  lifecycle?: LifecyclePort;
  onChange: () => void;
  onAfterCommit?: (info: {
    commitSha: string;
    recordsChanged: boolean;
  }) => Promise<void>;
}) {
  const receipt = createSyncReceipt(deps.storage, deps.workspace);
  const recorded = receipt.read().lastSuccess;
  const snap: SyncCoordinatorSnapshot = {
    phase: 'idle',
    repositorySetup: 'checking',
    progress: null,
    message: '',
    lastSyncedAt: recorded ? new Date(recorded).toISOString() : null,
    lastError: null,
    syncing: false,
  };
  const notify = () => deps.onChange();
  const pauseKey = 'yanjian.sync.paused.v1.' + deps.workspace;
  let paused = false;
  if (deps.workspace) {
    try {
      paused = deps.storage?.getItem(pauseKey) === '1';
    } catch {
      /* Session-only mode. */
    }
  }
  const allowed = () => !paused && deps.canAutoSync();
  // Do not abort an in-flight mutation. Its response is still the source of truth.
  const beforeRequest = () => {
    if (paused) throw new SyncError('retry', '同步已暂停');
  };

  const engine = new SyncEngine({
    store: deps.store,
    getTransport: () => deps.getTransport(beforeRequest),
    lock: deps.lock,
    branch: deps.getBranch,
    expectedRepoId: () => deps.getExpectedRepoId?.(),
    now: deps.now,
    deviceId: 'app-facade',
    onProgress: (p) => {
      if (!snap.lastSyncedAt && p.phase === 'merging') {
        snap.repositorySetup = p.needsInitialization ? 'initializing' : 'existing';
      }
      if (p.staged && p.done && p.total) receipt.update(p.done, p.total);
      if (p.phase === 'downloading' || p.phase === 'committing') beforeRequest();
      if (p.phase === 'done') snap.progress = null;
      else {
        snap.progress = {
          label:
            p.phase === 'listing'
              ? '正在检查远端目录'
              : p.phase === 'downloading'
                ? '正在拉取变更文件'
                : p.phase === 'merging'
                  ? '正在合并多设备改动'
                  : '正在提交到 GitHub',
          ...(p.done !== undefined ? { done: p.done } : {}),
          ...(p.total !== undefined ? { total: p.total } : {}),
        };
      }
      notify();
    },
    ...(deps.onAfterCommit ? { onAfterCommit: deps.onAfterCommit } : {}),
  });

  async function runOnce(): Promise<boolean> {
    beforeRequest();
    const out = await engine.sync();
    if (!snap.lastSyncedAt)
      snap.repositorySetup =
        snap.repositorySetup === 'initializing' ? 'initialized' : 'existing';
    const completed = deps.now();
    snap.lastSyncedAt = new Date(completed).toISOString();
    receipt.confirm(completed, out.status === 'noop');
    snap.lastError = null;
    snap.message = out.pushedFiles ? `已同步 ${out.pushedFiles} 个文件` : '已是最新';
    return true;
  }

  const queue = new AutoSyncQueue(
    async () => runOnce(),
    allowed,
    (s: SyncPhase) => {
      snap.phase = s.phase;
      snap.syncing = s.phase === 'running';
      if (s.phase === 'running') snap.message = '正在同步…';
      else if (paused && s.phase === 'retry' && s.message === '同步已暂停') {
        snap.progress = null;
        snap.lastError = null;
        snap.message = s.message;
      } else if (s.phase === 'retry') {
        snap.lastError = s.message || '网络暂不可用';
        snap.message = s.message || '请稍后重试';
      } else if (s.phase === 'blocked') {
        snap.lastError = s.message || '同步需要处理';
        snap.message = '需要处理';
      }
      notify();
    },
  );

  let cleanups: Array<() => void> = [];
  let stopped = false;
  let visible = deps.lifecycle?.isForeground?.() ?? true;
  const storage = deps.storage;
  const schedule =
    storage && deps.lifecycle
      ? createSyncSchedule({
          settings: () => getSyncSchedule(storage),
          onTick: notify,
          dirty: () => deps.store.getSnapshot().meta.dirtySince !== null,
          trigger: () => {
            if (visible && !snap.syncing && allowed()) queue.request();
          },
        })
      : null;
  function resetSchedule() {
    if (!stopped && visible && allowed()) schedule?.reset();
    else schedule?.cancel();
  }

  return {
    timing() {
      return {
        paused,
        asOf: deps.now(),
        rateUntil: deps.rateUntil?.() ?? 0,
        staged: receipt.read().staged,
        next: schedule?.next() ?? null,
      };
    },
    getSnapshot(): SyncCoordinatorSnapshot {
      return { ...snap, progress: snap.progress ? { ...snap.progress } : null };
    },

    start(initialSyncEnabled: boolean): Promise<void> {
      if (deps.lifecycle) {
        resetSchedule();
        cleanups.push(
          deps.lifecycle.onForeground(() => {
            visible = true;
            resetSchedule();
            if (allowed() && !snap.syncing) queue.request();
          }),
          deps.lifecycle.onHidden(() => {
            if (!visible) return;
            visible = false;
            schedule?.cancel();
            queue.pause();
            if (allowed() && deps.store.getSnapshot().meta.dirtySince !== null) {
              void queue.flushNow(true).catch(() => {});
            }
          }),
        );
      }
      if (initialSyncEnabled && visible && !paused)
        return queue.flushNow(true).then(() => undefined);
      return Promise.resolve();
    },

    // The store tracks unconfirmed edits. Editing must not schedule a network job.
    notifyLocalEdit() {
      notify();
    },

    resetConnectionState() {
      queue.reset();
      snap.lastError = null;
      snap.message = '';
      snap.progress = null;
      notify();
    },

    stop(): void {
      if (stopped) return;
      stopped = true;
      for (const fn of cleanups) fn();
      cleanups = [];
      schedule?.cancel();
      queue.dispose();
    },

    resetSchedule,
    holdBackground(held: boolean) {
      resetSchedule();
      if (held) queue.pause();
      else queue.resume();
    },

    setAutoSyncEnabled(enabled: boolean) {
      resetSchedule();
      if (!enabled) queue.pause();
    },

    setPaused(value: boolean) {
      if (stopped || paused === value || (!value && snap.syncing)) return;
      paused = value;
      if (deps.workspace) {
        try {
          deps.storage?.setItem(pauseKey, paused ? '1' : '0');
        } catch {
          /* Preserve the in-memory pause when storage is full. */
        }
      }
      if (paused) queue.pause();
      resetSchedule();
      notify();
    },

    async syncNow(): Promise<void> {
      if (paused) return;
      // Single path through queue (never bypasses counters or serial chain).
      snap.lastError = null;
      snap.message = '正在同步…';
      notify();
      try {
        await queue.flushNow();
      } catch (e) {
        snap.lastError = e instanceof Error ? e.message : String(e);
        snap.message = '同步未完成';
      } finally {
        snap.progress = null;
        notify();
      }
    },
  };
}
