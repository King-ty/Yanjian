import { undoZotero } from './platform/zotero-jobs.ts';
import type { LocalStore, WorkspaceTx } from './platform/types.ts';
import { canonical } from './utils/canonical.ts';
import { type ReviewUndo, undoAvailable, reviewDepth } from './domain/review-undo.ts';

export function rememberReview(
  tx: WorkspaceTx,
  kind: ReviewUndo['kind'],
  label: string,
  ids: readonly string[],
  recordId?: string,
) {
  const old = tx.original.state;
  const decisions = ids
    .filter((id) => canonical(old.decisions[id]) !== canonical(tx.state.decisions[id]))
    .map((id) => ({ id, before: old.decisions[id], after: tx.state.decisions[id] }));
  const record =
    recordId &&
    tx.state.records[recordId] &&
    tx.state.records[recordId] !== old.records[recordId]
      ? {
          id: recordId,
          before: old.records[recordId],
          after: tx.state.records[recordId],
          tombstone: old.tombstones[recordId],
        }
      : undefined;
  if (!decisions.length && !record) return;
  const key = String(tx.original.revision + 1) + '-' + (recordId || ids[0]);
  tx.setUndo(
    [...(tx.original.undo ?? []), { key, kind, label, decisions, record }].slice(
      -reviewDepth,
    ),
  );
}

export function reviewUndoActions(
  store: LocalStore,
  now: () => string,
  deviceId: string,
  notify: () => void,
  notice?: (text: string) => void,
) {
  function pop(tx: WorkspaceTx, key: string) {
    const steps = tx.original.undo ?? [];
    const step = steps.at(-1);
    if (!step || step.key !== key) throw new Error('撤销记录已更新，请重试');
    tx.setUndo(steps.slice(0, -1));
    return step;
  }
  return {
    async undoReview(key: string) {
      let message = '';
      await store.transact((tx) => {
        const step = pop(tx, key);
        if (!undoAvailable(step, tx.state))
          throw new Error('内容或关联已有修改，已保留当前版本');
        for (const d of step.decisions) {
          if (d.before) tx.putDecision(d.id, d.before);
          else tx.deleteDecision(d.id);
        }
        const r = step.record;
        if (!r) return;
        if (r.before) tx.putRecord(r.before);
        else {
          message = undoZotero(tx, r.id);
          tx.deleteRecord(r.id);
          tx.putTombstone(
            r.tombstone ?? { id: r.id, kind: r.after.kind, deletedAt: now(), deviceId },
          );
        }
      });
      notify();
      if (message) notice?.(message);
    },
    async skipUndo(key: string) {
      await store.transact((tx) => {
        pop(tx, key);
      });
    },
  };
}
