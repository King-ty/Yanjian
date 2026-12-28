import type { StoredBase } from '../domain/workspace.ts';
import type { LocalSnapshot } from '../platform/types.ts';
import { sha256Base64Url } from '../utils/encoding.ts';
import { recordPath } from '../domain/records.ts';
import { reportPath } from '../domain/reports.ts';
import { recordFileRe } from '../domain/workspace.ts';
import { isSmallCachedPath } from './remote-state.ts';

// Bump the format when the set of tracked paths or interpretation changes.
// Old clients still read state and fileShas from their original keys.
export function cacheScope(
  ownerRepo: string,
  branch: string,
  id?: number,
  version: 2 | 3 = 3,
) {
  return JSON.stringify([version, ownerRepo.toLowerCase(), branch, id]);
}

function digest(base: StoredBase, scope: string, dirs: Record<string, string>) {
  return sha256Base64Url(
    JSON.stringify([
      scope,
      base.headOid,
      dirs,
      base.fileShas,
      base.fileTexts,
      base.state,
    ]),
  );
}

export async function isVerifiedBase(base: StoredBase, scope: string) {
  const c = base.cache;
  return !!(
    c &&
    c.scope === scope &&
    base.fileShas &&
    base.fileTexts &&
    c.directories &&
    c.digest === (await digest(base, scope, c.directories))
  );
}

export function noPendingChanges(s: LocalSnapshot) {
  return (
    s.meta.dirtySince === null &&
    !s.meta.pendingEdits &&
    s.conflicts.length === 0 &&
    !s.meta.unverifiedOps.length &&
    !s.meta.autoBlocked
  );
}

export async function sealBase(
  base: StoredBase,
  scope: string,
  dirs: Record<string, string>,
  changed: string[] = [],
): Promise<StoredBase> {
  const records = new Set(Object.values(base.state.records).map(recordPath));
  for (const p of Object.keys(base.fileShas!)) {
    if (
      (recordFileRe.test(p) && !records.has(p)) ||
      (reportPath.test(p) && !base.state.reports[p]) ||
      (isSmallCachedPath(p) && typeof base.fileTexts?.[p] !== 'string')
    )
      return base;
  }
  const directories = { ...dirs };
  // Only the commit SHA is returned for a push. Mark its ancestor tree IDs
  // unknown. Their unchanged siblings can still be reused on the next pull.
  for (const p of changed) {
    delete directories[''];
    for (let i = p.lastIndexOf('/'); i > 0; i = p.lastIndexOf('/', i - 1))
      delete directories[p.slice(0, i)];
  }
  return {
    ...base,
    cache: { scope, directories, digest: await digest(base, scope, directories) },
  };
}
