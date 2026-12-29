import type { TreeEntry } from './types.ts';

// Non-recursive Git tree helpers. Never request recursive=1 so large records/
// directories cannot truncate or overflow tree listings.
export class TreeReadError extends Error {
  status: number;
  constructor(status = 502) {
    super('Tree read failed');
    this.name = 'TreeReadError';
    this.status = status;
  }
}

// Git's canonical SHA-1 tree for zero entries (git hash-object -t tree --stdin
// with empty input). Only use this for an ID supplied by a verified parent.
export const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const HEX_SHA = /^[0-9a-f]{40}$/;

export function treeShaOK(value: unknown): value is string {
  return typeof value === 'string' && HEX_SHA.test(value);
}

function checkedTree(t: unknown): TreeEntry[] {
  if (
    !t ||
    typeof t !== 'object' ||
    (t as { truncated?: unknown }).truncated !== false ||
    !Array.isArray((t as { tree?: unknown }).tree)
  ) {
    throw new TreeReadError(502);
  }
  return (t as { tree: TreeEntry[] }).tree;
}

export async function listTreeDir(
  getTree: (refOrSha: string) => Promise<unknown>,
  rootTreeRef: string,
  dir = '',
): Promise<TreeEntry[]> {
  let cur = rootTreeRef;
  const segments = dir ? dir.split('/') : [];
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.includes('\\')) {
      throw new TreeReadError(400);
    }
    const rows = checkedTree(await getTree(cur));
    const next = rows.find((e) => e && e.path === segment);
    if (!next) return [];
    if (next.type !== 'tree' || next.mode !== '040000' || !treeShaOK(next.sha)) {
      return [];
    }
    cur = next.sha;
  }
  const rows = checkedTree(await getTree(cur));
  return rows.map((e) => ({ ...e, fullPath: (dir ? dir + '/' : '') + e.path }));
}
