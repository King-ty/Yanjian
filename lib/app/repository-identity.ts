import { SyncError } from '../sync/errors.ts';
import type { ConnectionConfig } from './types.ts';
import {
  assertRepositoryIdentity,
  createGitHubTransport,
} from '../sync/github-transport.ts';

export class EmptyRepository extends Error {
  repoId: number;
  constructor(id: number) {
    super('该私库尚无初始提交');
    this.name = 'EmptyRepository';
    this.repoId = id;
  }
}

export async function verifyRepository(
  fetchImpl: typeof fetch,
  token: string,
  input: ConnectionConfig,
  options: {
    verifyBranch?: boolean;
    requirePush?: boolean;
    initializeEmpty?: boolean;
    current?: () => boolean;
  } = {},
): Promise<ConnectionConfig> {
  const { ownerRepo, branch, expectedRepoId } = input;
  if (!/^[\w.-]+\/[\w.-]+$/.test(ownerRepo))
    throw new Error('仓库格式应为 owner/repo（例如 your-name/research-desk）');
  const transport = createGitHubTransport({ ownerRepo, token, fetchImpl });
  const meta = await transport.getRepoMeta();
  assertRepositoryIdentity(meta, ownerRepo, expectedRepoId, options.requirePush);
  if (options.verifyBranch) {
    try {
      await transport.getBranchHead(branch);
    } catch (error) {
      if (
        !(error instanceof SyncError) ||
        ![404, 409].includes(error.status) ||
        !options.requirePush ||
        branch !== meta.default_branch
      )
        throw error;
      const { checkEmptyRepository } = await import('../sync/empty-repository.ts');
      const initialized = await checkEmptyRepository({
        transport,
        fetchImpl,
        token,
        branch,
        repoId: meta.id,
        approved: options.initializeEmpty === true && expectedRepoId === meta.id,
        current: options.current ?? (() => false),
      });
      if (!initialized) throw new EmptyRepository(meta.id);
    }
  }
  return { ownerRepo, branch, expectedRepoId: meta.id };
}
