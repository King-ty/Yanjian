import { RelationError } from '../lib/domain/relation-query.ts';
import { DiscussionIndexError } from '../lib/domain/discussion-index.ts';
import { LibraryIndexError } from '../lib/domain/index-format.ts';
import { FilterError } from '../lib/domain/record-query.ts';
import { ReportConflict } from '../lib/domain/report-files.ts';
// Slim Yanjian compatibility Worker entrypoint.
// Owns ONLY routing, CORS policy and error mapping; route logic lives in ./routes/*.
// Never binds Durable Objects or static assets; Web sync never calls this Worker.

import { SubmitError } from '../lib/domain/submissions.ts';
import { QueryError } from '../lib/domain/candidates.ts';
import { SyncError } from '../lib/sync/errors.ts';
import { HttpFail, makeSend, preflightResponse } from './http.ts';
import { handleOAuthRoutes } from './routes/oauth.ts';
import { handleAgentTokenRoutes } from './routes/agent-tokens.ts';
import { handleAgentApiRoutes } from './routes/agent-api.ts';
import type { GatewayEnv, RouteContext } from './types.ts';

export type { GatewayEnv } from './types.ts';

export async function handleGateway(
  request: Request,
  env: GatewayEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const allowOrigins = (env.ALLOWED_ORIGINS || 'https://king-ty.github.io')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = request.headers.get('origin');
  const allowOrigin = origin && allowOrigins.includes(origin) ? origin : null;
  const { send, fail } = makeSend(allowOrigin);

  try {
    if (!env.AGT_KV || !env.DATA_REPO || !env.OWNER_ID)
      return fail(503, 'Gateway misconfigured');

    if (request.method === 'OPTIONS') {
      const allowMethods =
        url.pathname === '/auth/agent-tokens' ? 'GET, POST, DELETE' : 'GET, POST';
      return preflightResponse(allowOrigin, allowMethods);
    }

    // Browser requests must come from allowlisted Origin (auth uses Bearer tokens, not cookies).
    if (origin && !allowOrigin) return fail(403, 'Origin not allowed');

    const ctx: RouteContext = {
      request,
      url,
      env,
      fetchImpl: (input, init) => fetchImpl(input, init),
      allowOrigin,
      allowOrigins,
      send,
      fail,
    };

    const oauthRes = await handleOAuthRoutes(ctx);
    if (oauthRes) return oauthRes;

    const tokensRes = await handleAgentTokenRoutes(ctx);
    if (tokensRes) return tokensRes;

    const agentRes = await handleAgentApiRoutes(ctx);
    if (agentRes) return agentRes;

    return fail(404, 'Not found');
  } catch (e) {
    if (e instanceof RelationError) return fail(e.status, e.message);
    if (e instanceof DiscussionIndexError) return fail(409, e.message);
    if (e instanceof FilterError) return fail(400, e.message);
    if (e instanceof LibraryIndexError) return fail(502, e.message);
    if (e instanceof ReportConflict) return fail(409, e.message);
    if (e instanceof HttpFail) return fail(e.status, e.message);
    if (e instanceof SubmitError || e instanceof QueryError) {
      return fail(400, e.message);
    }
    if (e instanceof SyncError) {
      const status = [400, 401, 403, 404, 409, 413, 429].includes(e.status)
        ? e.status
        : 502;
      const message =
        status === 429 || e.kind === 'retry'
          ? 'GitHub busy or rate limited, retry later'
          : e.message.slice(0, 120);
      return fail(status, message);
    }
    return fail(502, 'Gateway request failed');
  }
}

export default {
  fetch(request: Request, env: GatewayEnv): Promise<Response> {
    return handleGateway(request, env);
  },
};
