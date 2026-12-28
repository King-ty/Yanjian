import { emptyWorkspace, canonical, type WorkspaceState } from '../domain/workspace.ts';
import { mergeWorkspaces } from './merge.ts';

// There is no common ancestor for an imported archive. A missing row on
// either side is never evidence of a deletion. A tombstone facing a live
// record requires a human choice, even if its timestamp is later.
export function mergeRestored(local: WorkspaceState, other: WorkspaceState) {
  for (const [path, report] of Object.entries(other.reports)) {
    if (local.reports[path] && canonical(local.reports[path]) !== canonical(report))
      throw Error('同名报告内容不同，请先核对原文件');
  }
  const result = mergeWorkspaces(emptyWorkspace(), local, other);
  for (const id of new Set([
    ...Object.keys(local.tombstones),
    ...Object.keys(other.tombstones),
  ])) {
    const a = local.records[id],
      b = other.records[id];
    if (!((a && other.tombstones[id] && !b) || (b && local.tombstones[id] && !a)))
      continue;
    result.conflicts.push({
      collection: 'records',
      id: 'records:' + id,
      entityId: id,
      local: a ?? null,
      remote: b ?? null,
      base: null,
    });
    result.state.records[id] = (a ?? b)!;
    delete result.state.tombstones[id];
  }
  return result;
}
