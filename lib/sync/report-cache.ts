import type { StoredBase, WorkspaceState } from '../domain/workspace.ts';
import { canonical } from '../utils/canonical.ts';
import { SyncError } from './errors.ts';

type Reports = WorkspaceState['reports'];

// Reconcile only a proven remote cache entry. A local import has no previous
// remote object and deleting a remote path is not permission to remove it.
// The caller supplies an empty base if the scope or integrity check failed.
export function planReportRefresh(
  base: StoredBase,
  remote: Reports,
  paths: ReadonlyMap<string, string>,
) {
  const before = base.state.reports;
  const changed = Object.keys(before).filter(
    (p) => base.fileShas?.[p] && base.fileShas[p] !== paths.get(p),
  );
  const added = Object.keys(remote).filter((p) => !before[p]);
  function conflict(): never {
    throw new SyncError('blocked', '同名报告内容不同，请先核对原文件');
  }
  return (state: WorkspaceState) => {
    const local = state.reports;
    let next = local;
    for (const p of added) {
      if (local[p] && canonical(local[p]) !== canonical(remote[p])) conflict();
    }
    for (const p of changed) {
      // Missing decoded content at a present path is not a deletion.
      if (paths.has(p) && !remote[p]) conflict();
      if (!local[p]) continue;
      if (canonical(local[p]) !== canonical(before[p])) {
        if (remote[p] && canonical(local[p]) !== canonical(remote[p])) conflict();
        continue;
      }
      if (next === local) next = { ...local };
      if (remote[p]) next[p] = remote[p];
      else delete next[p];
    }
    return next === local ? state : { ...state, reports: next };
  };
}
