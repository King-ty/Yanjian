import type {
  LocalSnapshot,
  LocalStore,
  WorkspaceTx,
  ZoteroJob,
  ZoteroMode,
} from '../platform/types.ts';
import type { CredentialPort } from '../platform/credentials.ts';
import type { RecordEntry } from '../domain/types.ts';
import { editVersion, pendingEdits } from '../platform/workspace-tx.ts';
import { canonical } from '../utils/canonical.ts';
import { pushRecordToZotero } from '../external-push.ts';
import { toErrorMessage } from '../utils/error.ts';
import type { ExternalNotice } from './types.ts';

export function zoteroMode(s: LocalSnapshot): ZoteroMode {
  if (s.meta.zoteroMode) return s.meta.zoteroMode;
  const legacy = s.state.integrations.zotero?.autoPush;
  return legacy === undefined ? 'after-sync' : legacy ? 'immediate' : 'manual';
}

function writeJob(tx: WorkspaceTx, id: string, job?: ZoteroJob) {
  const jobs = { ...tx.original.meta.zoteroJobs };
  if (job) jobs[id] = job;
  else delete jobs[id];
  tx.updateMeta({ zoteroJobs: jobs });
}

// Only a new record accepted on this device creates an automatic job.
// Neither a remote merge nor switching modes scans the existing library.
export function scheduleZotero(tx: WorkspaceTx, record: RecordEntry) {
  const mode = zoteroMode(tx.original);
  const cfg = tx.state.integrations.zotero;
  if (!cfg || mode === 'manual' || tx.state.integrations.links?.[record.id]?.zotero)
    return;
  writeJob(tx, record.id, {
    id: record.id,
    userId: cfg.userId,
    token: crypto.randomUUID(),
    mode,
    version: editVersion(tx.original.meta) + 1,
    phase: 'waiting',
  });
}

function ready(s: LocalSnapshot, job: ZoteroJob) {
  const { id, mode } = job;
  const current = s.state.records[id];
  if (
    !current ||
    job.phase !== 'waiting' ||
    mode === 'manual' ||
    zoteroMode(s) !== mode ||
    job.userId !== s.state.integrations.zotero?.userId ||
    s.conflicts.some((c) => c.id === id)
  )
    return false;
  if (mode === 'immediate') return true;
  // A successful unrelated push cannot acknowledge a newer local edition.
  return (
    !!s.base.headOid &&
    editVersion(s.meta) - pendingEdits(s.meta) >= job.version &&
    canonical(current) === canonical(s.base.state.records[id])
  );
}

export function createZoteroDelivery(deps: {
  store: LocalStore;
  credentials: CredentialPort;
  fetchImpl: typeof fetch;
  onNotice: (n: ExternalNotice) => void;
  onEdit?: () => void;
  pending: (key: string, busy: boolean) => void;
  active?: () => boolean;
}) {
  const { store } = deps;
  const running = new Set<string>();
  const active = () => deps.active?.() ?? true;
  const report = (kind: 'ok' | 'err', text: string) =>
    deps.onNotice({ kind, text, id: Date.now() });

  async function setZoteroMode(mode: ZoteroMode) {
    if (!['immediate', 'after-sync', 'manual'].includes(mode))
      throw Error('无效的推送模式');
    await store.transact((tx) => {
      if (mode === tx.original.meta.zoteroMode) return;
      if (mode === zoteroMode(tx.original)) {
        tx.updateMeta({ zoteroMode: mode });
        return;
      }
      const jobs = Object.fromEntries(
        Object.entries(tx.original.meta.zoteroJobs ?? {}).filter(
          ([, job]) =>
            job.phase !== 'waiting' &&
            (job.phase !== 'checking' || job.mode === 'manual'),
        ),
      );
      tx.updateMeta({ zoteroMode: mode, zoteroJobs: jobs });
    });
  }

  async function deliver(id: string, automatic?: ZoteroJob) {
    if (!active() || running.has(id)) return;
    running.add(id);
    deps.pending('zotero:' + id, true);
    let job: ZoteroJob | undefined;
    let record: RecordEntry | undefined;
    try {
      const cred = deps.credentials.read('zotero');
      await store.transact((tx) => {
        const s = tx.original;
        const cfg = s.state.integrations.zotero;
        if (!cfg || !cred.token)
          throw Error('请先在「设置」中配置 Zotero 用户 ID 与 API Key');
        const prev = s.meta.zoteroJobs?.[id];
        if (automatic && (!prev || prev.token !== automatic.token || !ready(s, prev)))
          return;
        if (
          (prev?.phase === 'sending' || prev?.phase === 'checking') &&
          Date.now() - (prev.startedAt ?? 0) < 120000
        )
          return;
        record = s.state.records[id];
        if (!record) throw Error('记录不存在');
        job = {
          id,
          userId: cfg.userId,
          version: prev?.version ?? editVersion(s.meta),
          mode: automatic?.mode ?? 'manual',
          phase: 'checking',
          startedAt: Date.now(),
          token: prev?.userId === cfg.userId ? prev.token : crypto.randomUUID(),
        };
        writeJob(tx, id, job);
      });
      if (!job || !record) return;
      const task = job;
      const expected = record;
      const s = store.getSnapshot();
      const config = s.state.integrations.zotero!;
      const result = await pushRecordToZotero({
        fetchImpl: async (input, init) => {
          // Recheck the actual record before the write, including changes made
          // while the API was searching for an existing entry.
          if (
            !active() ||
            deps.credentials.read('zotero').generation !== cred.generation
          )
            throw Error('工作区已切换');
          const writing = init?.method === 'POST' || init?.method === 'PUT';
          if (writing) {
            // Re-read the persisted job under the same cross-tab lock as the mode change.
            // A canceled lookup never gets permission to write.
            await store.transact((tx) => {
              const current = tx.original.meta.zoteroJobs?.[id];
              if (
                !active() ||
                current?.phase !== 'checking' ||
                current.token !== task.token ||
                tx.state.integrations.zotero?.userId !== task.userId ||
                (automatic && zoteroMode(tx.original) !== task.mode) ||
                canonical(tx.state.records[id]) !== canonical(expected)
              )
                throw Error('推送已取消');
              writeJob(tx, id, { ...current, phase: 'sending', startedAt: Date.now() });
            });
          }
          const live = store.getSnapshot();
          if (
            !active() ||
            deps.credentials.read('zotero').generation !== cred.generation ||
            live.state.integrations.zotero?.userId !== task.userId ||
            live.meta.zoteroJobs?.[id]?.token !== task.token ||
            (automatic && zoteroMode(live) !== task.mode) ||
            canonical(live.state.records[id]) !== canonical(expected)
          )
            throw Error('推送已取消');
          const fetchImpl = deps.fetchImpl;
          return fetchImpl(input, init);
        },
        userId: task.userId,
        apiKey: cred.token,
        collectionKey: config.collectionKey,
        existingKey: s.state.integrations.links?.[id]?.zotero?.key,
        record: expected,
        writeToken: task.token,
        requireLookup: true,
      });
      let linked = false;
      await store.transact((tx) => {
        if (tx.original.meta.zoteroJobs?.[id]?.token !== task.token) return;
        writeJob(tx, id);
        const current = tx.state.integrations;
        if (current.zotero?.userId !== task.userId || !tx.state.records[id]) return;
        const links = current.links ?? {};
        if (links[id]?.zotero?.key === result.key) return;
        tx.setIntegrations({
          ...current,
          links: { ...links, [id]: { ...links[id], zotero: { key: result.key } } },
        });
        linked = true;
      });
      if (linked) deps.onEdit?.();
      report(
        'ok',
        '已' +
          (result.status === 'linked'
            ? '关联'
            : result.status === 'updated'
              ? '更新'
              : '推送到') +
          ' Zotero：' +
          expected.title,
      );
      return true;
    } catch (e) {
      const failed = job;
      if (failed)
        await store
          .transact((tx) => {
            if (tx.original.meta.zoteroJobs?.[id]?.token === failed.token)
              writeJob(tx, id, { ...failed, phase: 'failed' });
          })
          .catch(() => {});
      report('err', 'Zotero：' + toErrorMessage(e));
    } finally {
      running.delete(id);
      deps.pending('zotero:' + id, false);
    }
  }

  let draining = false;
  async function drain() {
    if (draining || !active() || !deps.credentials.read('zotero').token) return;
    draining = true;
    try {
      const seen = new Set<string>();
      while (active()) {
        const s = store.getSnapshot();
        const job = Object.values(s.meta.zoteroJobs ?? {}).find(
          (j) => !running.has(j.id) && !seen.has(j.token) && ready(s, j),
        );
        if (!job) return;
        seen.add(job.token);
        await deliver(job.id, job);
      }
    } finally {
      draining = false;
    }
  }
  return {
    setZoteroMode,
    resumeZotero: () => {
      void drain().catch((e) => report('err', 'Zotero：' + toErrorMessage(e)));
    },
    pushZotero: async (record: RecordEntry) => {
      await deliver(record.id);
    },
    async pushZoteroBatch(ids: readonly string[]) {
      const selected = new Set(ids);
      let sent = 0;
      for (const id of selected) if (await deliver(id)) sent++;
      return { sent, total: selected.size };
    },
  };
}
