import type { StorageLike } from './types.ts';

export type StagedCount = { done: number; total: number };
type Receipt = { lastSuccess: number; staged: StagedCount | null };
const valid = (n: number) => Number.isSafeInteger(n) && n > 0;

// Display only. Restoring or validating actual content is always the engine's job.
export function createSyncReceipt(storage?: StorageLike, workspace = '') {
  const key = 'yanjian.sync.receipt.v1.' + workspace;
  let saved: Receipt = { lastSuccess: 0, staged: null };
  if (storage && workspace) {
    try {
      const data = JSON.parse(storage.getItem(key) || 'null') as Receipt | null;
      if (data && valid(data.lastSuccess) && data.lastSuccess <= 8640000000000000)
        saved.lastSuccess = data.lastSuccess;
      const p = data?.staged;
      if (p && valid(p.done) && valid(p.total) && p.done <= p.total)
        saved.staged = { done: p.done, total: p.total };
    } catch {
      /* Corrupt or unavailable display state cannot block a sync. */
    }
  }
  function persist() {
    if (!storage || !workspace) return;
    try {
      storage.setItem(key, JSON.stringify(saved));
    } catch {
      /* Session-only receipt. */
    }
  }
  return {
    read: () => ({ ...saved, staged: saved.staged ? { ...saved.staged } : null }),
    update(done: number, total: number) {
      if (done <= 0) return;
      saved.staged = { done, total };
      persist();
    },
    confirm(time: number, unchanged: boolean) {
      // No browser writes, including metadata, on the clean no-op path.
      saved = { lastSuccess: time, staged: null };
      if (!unchanged) persist();
    },
  };
}
