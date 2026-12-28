import type { WorkspaceTx, ZoteroJob } from './types.ts';
export function writeJob(tx: WorkspaceTx, id: string, job?: ZoteroJob) {
  const jobs = { ...tx.original.meta.zoteroJobs };
  if (job) jobs[id] = job;
  else delete jobs[id];
  tx.updateMeta({ zoteroJobs: jobs });
}

export const preserved = '已撤销研笺收录，Zotero 条目已保留';
export const uncertain = '已撤销研笺收录，无法确认 Zotero 写入结果，请在 Zotero 核对';
export const canceled = '已取消尚未发送的 Zotero 推送';

export function undoZotero(tx: WorkspaceTx, id: string): string {
  const job = tx.original.meta.zoteroJobs?.[id];
  const linked = tx.state.integrations.links?.[id]?.zotero?.key;
  if (!job) return linked ? preserved : '';
  if (job.phase === 'sending') {
    writeJob(tx, id, { ...job, undone: true });
    return Date.now() - (job.startedAt ?? 0) > 120000
      ? uncertain
      : '已撤销研笺收录，正在核实 Zotero 写入结果';
  }
  writeJob(tx, id);
  if (linked) return preserved;
  return job.attempted ? uncertain : canceled;
}
