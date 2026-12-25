import { sha256Base64Url } from '../lib/utils/encoding.ts';
import { HttpFail } from './http.ts';
import type { RouteContext } from './types.ts';

export const validAgentSlug = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,23}$/.test(s);

// Agent bearer token -> KV hash lookup. Never stores a GitHub token in KV.
export async function requireAgentAuth(ctx: RouteContext): Promise<{ agent: string }> {
  const authz = ctx.request.headers.get('authorization');
  const m = authz && /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authz);
  if (!m) throw new HttpFail(401, 'Invalid Authorization header');

  const tokenHash = await sha256Base64Url(m[1]);
  const agMeta = await ctx.env.AGT_KV.get<{
    agent?: unknown;
    expiresAt?: unknown;
  }>('agt:' + tokenHash, 'json');

  const nowMs = Date.now();
  if (
    !agMeta ||
    !validAgentSlug(agMeta.agent) ||
    (typeof agMeta.expiresAt === 'number' &&
      agMeta.expiresAt !== 0 &&
      agMeta.expiresAt < nowMs)
  ) {
    throw new HttpFail(401, 'Invalid or expired Agent token');
  }
  return { agent: agMeta.agent };
}

// Owner management auth: caller presents their own GitHub token in Authorization.
// Verified against GitHub /user and repo write access on EVERY call.
// Scoped agt: tokens cannot pass GitHub /user, so they can never pass this guard.
export async function requireOwnerGitHubAuth(ctx: RouteContext): Promise<void> {
  const ownerAuthz = ctx.request.headers.get('authorization') || '';
  const om = /^Bearer (\S{10,512})$/.exec(ownerAuthz);
  if (!om || /\s/.test(om[1])) {
    throw new HttpFail(401, '请先在设置中连接你的 GitHub 账户后再管理 Agent 口令');
  }
  const ghHeaders = {
    Authorization: 'Bearer ' + om[1],
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Yanjian-Gateway',
  };
  const uRes = await ctx.fetchImpl('https://api.github.com/user', {
    headers: ghHeaders,
    redirect: 'manual',
  });
  if (!uRes.ok) {
    throw new HttpFail(401, 'GitHub Token 无效或已过期，请重新连接后再管理口令');
  }
  const uJson = (await uRes.json()) as { id?: number };
  if (!uJson.id || String(uJson.id) !== String(ctx.env.OWNER_ID)) {
    throw new HttpFail(403, '只有研笺数据仓库的所有者可以管理 Agent 口令');
  }
  const rRes = await ctx.fetchImpl(
    `https://api.github.com/repos/${ctx.env.DATA_REPO}`,
    { headers: ghHeaders, redirect: 'manual' },
  );
  if (!rRes.ok) throw new HttpFail(403, '无法核实你对数据仓库的权限');
  const rJson = (await rRes.json()) as {
    private?: boolean;
    permissions?: { push?: boolean };
  };
  if (rJson.private !== true || rJson.permissions?.push === false) {
    throw new HttpFail(403, '你的 GitHub Token 需要具备数据私有仓库的写权限');
  }
}
