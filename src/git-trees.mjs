// Non-recursive Git tree helpers. Never request recursive=1 so large records/
// directories cannot truncate or overflow tree listings.
export class TreeReadError extends Error {
  constructor(status = 502) {
    super('Tree read failed');
    this.status = status;
  }
}

const HEX_SHA = /^[0-9a-f]{40}$/;

export function treeShaOK(value) {
  return typeof value === 'string' && HEX_SHA.test(value);
}

function checkedTree(t) {
  if (!t || typeof t !== 'object' || t.truncated !== false || !Array.isArray(t.tree)) {
    throw new TreeReadError(502);
  }
  return t.tree;
}

// getTree(refOrSha) returns parsed JSON from GitHub's GET /git/trees/<refOrSha>.
// Returns immediate child entries with fullPath set to their repository path.
// Missing directories return []; file entries shadowing a directory segment return [].
export async function listTreeDir(getTree, rootTreeRef, dir = '') {
  let cur = rootTreeRef;
  const segments = dir ? dir.split('/') : [];
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.includes('\\')) {
      throw new TreeReadError(400);
    }
    const rows = checkedTree(await getTree(cur));
    const next = rows.find(e => e && e.path === segment);
    if (!next) return [];
    if (next.type !== 'tree' || next.mode !== '040000' || !treeShaOK(next.sha)) {
      return [];
    }
    cur = next.sha;
  }
  const rows = checkedTree(await getTree(cur));
  return rows.map(e => ({...e, fullPath: (dir ? dir + '/' : '') + e.path}));
}
