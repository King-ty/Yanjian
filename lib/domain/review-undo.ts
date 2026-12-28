import type { Decision, RecordEntry, Tombstone } from './types.ts';
import { canonical } from '../utils/canonical.ts';
import type { WorkspaceState } from './workspace.ts';

export interface ReviewUndo {
  key: string;
  label: string;
  kind: 'accept' | 'dismiss' | 'append' | 'restore' | 'reason';
  decisions: { id: string; before?: Decision; after?: Decision }[];
  record?: {
    id: string;
    before?: RecordEntry;
    after: RecordEntry;
    tombstone?: Tombstone;
  };
}
export const reviewDepth = 10;

export function undoAvailable(step: ReviewUndo, state: WorkspaceState) {
  if (
    step.decisions.some((d) => canonical(state.decisions[d.id]) !== canonical(d.after))
  )
    return false;
  const r = step.record;
  if (!r) return true;
  const current = state.records[r.id];
  // The merge keeps the later timestamp even after reversing an append.
  // Compare every content field, including the star, kind and links.
  if (
    !current ||
    state.tombstones[r.id] ||
    canonical({ ...current, updatedAt: r.after.updatedAt }) !== canonical(r.after)
  )
    return false;
  if (!r.before && Object.values(state.records).some((e) => e.links.includes(r.id)))
    return false;
  return true;
}

export function describeUndo(steps: readonly ReviewUndo[] = []) {
  const top = steps.at(-1);
  if (!top) return null;
  const { kind, key, label } = top;
  return { kind, key, label, count: steps.length };
}
