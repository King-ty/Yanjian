import type { ConnectionConfig } from './types.ts';
import { createGitHubTransport } from '../sync/github-transport.ts';

export async function verifyRepository(
  fetchImpl: typeof fetch,
  token: string,
  input: ConnectionConfig,
  options: { verifyBranch?: boolean; requirePush?: boolean } = {},
): Promise<ConnectionConfig> {
  const { ownerRepo, branch, expectedRepoId } = input;
  if (!/^[\w.-]+\/[\w.-]+$/.test(ownerRepo))
    throw new Error('仓库格式应为 owner/repo（例如 your-name/research-desk）');
  const transport = createGitHubTransport({ ownerRepo, token, fetchImpl });
  const meta = await transport.getRepoMeta();
  if (meta.private !== true || meta.archived)
    throw new Error('为保护研究隐私，数据仓库必须是 Private 私有仓库');
  if (
    !Number.isSafeInteger(meta.id) ||
    meta.id < 1 ||
    meta.full_name?.toLowerCase() !== ownerRepo.toLowerCase() ||
    (expectedRepoId !== undefined && meta.id !== expectedRepoId)
  )
    throw new Error('仓库数字 ID 与预期不符');
  const perms = (meta as { permissions?: { push?: boolean } }).permissions;
  if (options.requirePush && perms?.push === false)
    throw new Error(
      '该 Token 对此仓库只有读取权限，请使用具备 Contents 读写权限的 Fine-grained Token',
    );
  if (options.verifyBranch) await transport.getBranchHead(branch);
  return { ownerRepo, branch, expectedRepoId: meta.id };
}
