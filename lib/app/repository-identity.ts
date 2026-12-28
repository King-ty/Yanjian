import type { ConnectionConfig } from './types.ts';
import {
  assertRepositoryIdentity,
  createGitHubTransport,
} from '../sync/github-transport.ts';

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
  assertRepositoryIdentity(meta, ownerRepo, expectedRepoId, options.requirePush);
  if (options.verifyBranch) await transport.getBranchHead(branch);
  return { ownerRepo, branch, expectedRepoId: meta.id };
}
