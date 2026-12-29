import { EMPTY_TREE_SHA } from '../domain/git-trees.ts';
import type { FileChange } from '../domain/workspace.ts';
import { gitBlobSha } from './git-sha.ts';
import { textToBase64 } from '../utils/encoding.ts';
import { AmbiguousCommitError, HeadMovedError, SyncError } from './errors.ts';
import { SHA40, type createHttpClient } from './http-client.ts';

type Request = ReturnType<typeof createHttpClient>;
const MAX_FILES = 50;
const MAX_TREE = 3 * 1024 * 1024;
const encode = new TextEncoder();

// Leave room for GraphQL framing and Base64. These are client budgets.
export function needsTree(changes: FileChange[]) {
  if (changes.length > MAX_FILES) return true;
  let size = 0;
  for (const { path, content } of changes) {
    size +=
      encode.encode(path).length + 64 + (content ? encode.encode(content).length : 0);
    if (size > 2 * 1024 * 1024) return true;
  }
  return false;
}

type ObjectResponse = {
  sha?: string;
  tree?: { sha?: string };
  parents?: { sha?: string }[];
};
function checked(value: unknown): asserts value {
  if (!value)
    throw new SyncError('retry', 'GitHub 返回的 Git 对象不完整，已停止更新分支');
}
function objectId(value: unknown): string {
  checked(typeof value === 'string' && SHA40.test(value));
  return value as string;
}

export async function publishTree(opts: {
  branch: string;
  expectedHeadOid: string;
  headline: string;
  opId: string;
  changes: FileChange[];
  request: Request;
  apiBase: string;
  head: () => Promise<string>;
}): Promise<{ commitSha: string }> {
  const { branch, expectedHeadOid, headline, opId, changes, request, apiBase, head } =
    opts;
  async function object(path: string, payload?: unknown): Promise<ObjectResponse> {
    const res = await request(
      apiBase + '/git/' + path,
      payload ? { method: 'POST', body: JSON.stringify(payload) } : {},
    );
    const data = await res.json().catch(() => null);
    checked(data && typeof data === 'object');
    return data as ObjectResponse;
  }
  if ((await head()) !== expectedHeadOid) throw new HeadMovedError();
  const base = await object('commits/' + expectedHeadOid);
  checked(base.sha === expectedHeadOid);
  let treeSha = objectId(base.tree?.sha);
  const tree: unknown[] = [];
  let size = 128; // includes the SHA, delimiters and JSON keys
  async function stage() {
    if (!tree.length) return;
    const next = await object('trees', {
      base_tree: treeSha === EMPTY_TREE_SHA ? undefined : treeSha,
      tree,
    });
    treeSha = objectId(next.sha);
    tree.length = 0;
    size = 128;
  }
  for (const { path, content } of changes) {
    const file = { path, type: 'blob', mode: '100644' };
    let row: typeof file & ({ sha: string | null } | { content: string }) =
      content === null ? { ...file, sha: null } : { ...file, content };
    let bytes = encode.encode(JSON.stringify(row)).length + 1;
    if (content !== null && bytes + 128 > MAX_TREE) {
      if (encode.encode(content).length > 5 * 1024 * 1024)
        throw new SyncError('blocked', '仓库文件过大，已停止写入', { status: 413 });
      const blob = await object('blobs', {
        content: textToBase64(content),
        encoding: 'base64',
      });
      const sha = objectId(blob.sha);
      checked(sha === (await gitBlobSha(content)));
      row = { ...file, sha };
      bytes = encode.encode(JSON.stringify(row)).length + 1;
    }
    if (tree.length === MAX_FILES || size + bytes > MAX_TREE) await stage();
    tree.push(row);
    size += bytes;
  }
  await stage();
  const commit = await object('commits', {
    tree: treeSha,
    parents: [expectedHeadOid],
    message: headline.slice(0, 200) + '\n\nYanjian-Op-ID: ' + opId,
  });
  const commitSha = objectId(commit.sha);
  checked(
    commit.tree?.sha === treeSha &&
      commit.parents?.length === 1 &&
      commit.parents[0].sha === expectedHeadOid,
  );
  // Until this point all objects are unreachable. A concurrent descendant
  // makes this single non-forced update fail without publishing any chunks.
  if ((await head()) !== expectedHeadOid) throw new HeadMovedError();
  const ref = 'refs/heads/' + branch;
  try {
    const res = await request(
      apiBase + '/git/refs/heads/' + encodeURIComponent(branch),
      {
        method: 'PATCH',
        body: JSON.stringify({ sha: commitSha, force: false }),
      },
    );
    const result = (await res.json()) as { ref?: string; object?: { sha?: string } };
    checked(result?.ref === ref && result?.object?.sha === commitSha);
    return { commitSha };
  } catch (error) {
    if (error instanceof SyncError && error.kind !== 'retry') {
      if (
        (error.status === 409 || error.status === 422) &&
        (await head()) !== expectedHeadOid
      )
        throw new HeadMovedError();
      throw error;
    }
    throw new AmbiguousCommitError(opId, expectedHeadOid);
  }
}
