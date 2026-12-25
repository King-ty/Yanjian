import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import type { RouteContext } from '../types.ts';
import { requireAgentAuth } from '../guards.ts';
import {
  createDayFeedLoader,
  createAllInboxFeedLoader,
  createRepoTextReader,
} from '../repo-io.ts';
import { handleAgentReadRoutes, type AgentRouteDeps } from './agent-read.ts';
import { handleAgentWriteRoutes } from './agent-write.ts';

export async function handleAgentApiRoutes(
  ctx: RouteContext,
): Promise<Response | null> {
  const { pathname } = ctx.url;
  if (!pathname.startsWith('/api/agent/v1')) return null;

  // Strictly scoped to this prefix; never expose human routes or token minting.
  const auth = await requireAgentAuth(ctx);
  if (!ctx.env.GITHUB_VAULT_TOKEN)
    return ctx.fail(503, 'Gateway vault token not configured');

  const branch = ctx.env.DATA_BRANCH || 'main';
  const transport = createGitHubTransport({
    ownerRepo: ctx.env.DATA_REPO,
    token: ctx.env.GITHUB_VAULT_TOKEN,
    fetchImpl: ctx.fetchImpl,
    timeoutMs: 20000,
  });
  const readTextAt = createRepoTextReader(ctx.env, ctx.fetchImpl);
  const loadDayItems = createDayFeedLoader(transport, branch, readTextAt);
  const loadAllItems = createAllInboxFeedLoader(transport, branch, readTextAt);
  const deps: AgentRouteDeps = {
    branch,
    transport,
    readTextAt,
    loadDayItems,
    loadAllItems,
  };

  const readRes = await handleAgentReadRoutes(ctx, deps);
  if (readRes) return readRes;

  const writeRes = await handleAgentWriteRoutes(ctx, deps, auth.agent);
  if (writeRes) return writeRes;

  return ctx.fail(404, 'Not found');
}
