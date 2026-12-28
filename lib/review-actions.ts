import type { LocalStore, WorkspaceTx } from './platform/types.ts';
import { reviewMembers } from './domain/projection.ts';

// Resolve aliases and IDs outside the synchronous IndexedDB mutation. If a
// waiting writer published a different report set, compute from its snapshot.
// No user mutation is replayed.
export async function changeReviewGroup(
  store: LocalStore,
  id: string,
  apply: (tx: WorkspaceTx, members: readonly string[]) => void,
) {
  for (let turn = 0; turn < 4; turn++) {
    const seen = store.getSnapshot().state;
    const members = await reviewMembers(seen, id);
    let stale = false;
    await store.transact((tx) => {
      const current = tx.original.state;
      if (current.reports !== seen.reports || current.aliases !== seen.aliases) {
        stale = true;
        return;
      }
      apply(tx, members);
    });
    if (!stale) return;
  }
  throw new Error('收件箱已更新，请重试');
}
