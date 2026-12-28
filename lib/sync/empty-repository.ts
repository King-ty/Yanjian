import { createHttpClient, SHA40 } from './http-client.ts';
import { assertRepositoryIdentity, type GitHubTransport } from './github-transport.ts';
import { SyncError } from './errors.ts';
import { textToBase64 } from '../utils/encoding.ts';
import { gitBlobSha } from './git-sha.ts';

// A missing branch is not evidence of an empty repository. Only offer
// setup for the verified default branch after listing all branches as empty.
export async function checkEmptyRepository(options: {
  transport: GitHubTransport;
  token: string;
  fetchImpl: typeof fetch;
  branch: string;
  repoId: number;
  approved: boolean;
  current: () => boolean;
}) {
  const { transport, fetchImpl, token, branch, repoId, approved, current } = options;
  const request = createHttpClient({
    token,
    fetchImpl,
    concurrency: 1,
    timeoutMs: 25000,
  });
  const base = 'https://api.github.com/repos/' + transport.ownerRepo;
  const res = await request(base + '/branches?per_page=1');
  const branches: unknown = await res.json().catch(() => null);
  if (res.status !== 200 || !Array.isArray(branches) || branches.length)
    throw new SyncError('blocked', '请核对私库名称、分支和令牌权限');
  if (!approved) return false;
  const meta = await transport.getRepoMeta();
  assertRepositoryIdentity(meta, transport.ownerRepo, repoId, true);
  if (!current() || meta.default_branch !== branch)
    throw new SyncError('blocked', '目标仓库或分支已变更，请重新验证');
  // Create-only, no SHA, no user data, no branch creation or retry loop.
  // The normal sync rechecks the branch and merges any concurrent content.
  const content = '{}\n';
  const path = 'data/aliases.json';
  const created = await request(base + '/contents/' + path, {
    method: 'PUT',
    body: JSON.stringify({
      message: 'Initialize Yanjian data',
      branch,
      content: textToBase64(content),
    }),
  });
  const output = (await created.json().catch(() => null)) as {
    content?: { path?: string; sha?: string };
    commit?: { sha?: string };
  } | null;
  if (
    created.status !== 201 ||
    output?.content?.path !== path ||
    output?.content?.sha !== (await gitBlobSha(content)) ||
    typeof output?.commit?.sha !== 'string' ||
    !SHA40.test(output.commit.sha)
  )
    throw new SyncError('blocked', '未能确认初始化结果，请重新验证仓库');
  await transport.getBranchHead(branch);
  return true;
}
