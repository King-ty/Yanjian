import { HttpFail, readBodyJson } from '../http.ts';
import type { RouteContext } from '../types.ts';

const isLocalHttpOrigin = (o: string): boolean =>
  o.startsWith('http://localhost') || o.startsWith('http://127.0.0.1');

function allowedCallbackUrls(
  allowOrigins: string[],
  allowLocalHttp: boolean,
): string[] {
  return allowOrigins
    .filter((o) => o.startsWith('https://') || (allowLocalHttp && isLocalHttpOrigin(o)))
    .flatMap((o) => [
      new URL(o).origin + '/auth/callback',
      new URL(o).origin + '/Yanjian/auth/callback',
    ]);
}

export function allowedExchangeRedirect(
  uri: string,
  allowOrigins: string[],
  allowLocalHttp: boolean,
): boolean {
  if (uri.length > 500) return false;
  try {
    const u = new URL(uri);
    if (u.search || u.hash) return false;
    if (!allowOrigins.some((o) => u.origin === new URL(o).origin)) return false;
    if (u.protocol !== 'https:' && !(allowLocalHttp && isLocalHttpOrigin(u.origin)))
      return false;
    return (
      allowedCallbackUrls(allowOrigins, allowLocalHttp).includes(uri) ||
      /^\/[A-Za-z0-9_-]+\/auth\/callback$/.test(u.pathname)
    );
  } catch {
    return false;
  }
}

export async function handleOAuthRoutes(ctx: RouteContext): Promise<Response | null> {
  const { url, env } = ctx;

  if (url.pathname === '/auth/config') {
    if (ctx.request.method !== 'GET') return ctx.fail(405, 'Method not allowed');
    return ctx.send(200, { clientId: env.GITHUB_CLIENT_ID });
  }

  if (url.pathname !== '/auth/oauth/exchange') return null;

  if (ctx.request.method !== 'POST') return ctx.fail(405, 'Method not allowed');
  if (!ctx.allowOrigin) return ctx.fail(403, 'Origin required and must be allowlisted');

  const body = await readBodyJson(ctx.request, 8192);
  const keys = Object.keys(body).sort().join(',');
  if (keys !== 'code,code_verifier,redirect_uri')
    throw new HttpFail(400, 'Unexpected fields');

  const code = body.code;
  const codeVerifier = body.code_verifier;
  const redirectUri = body.redirect_uri;
  if (typeof code !== 'string' || !/^[-_a-zA-Z0-9.]{1,512}$/.test(code)) {
    throw new HttpFail(400, 'Invalid authorization code');
  }
  if (
    typeof codeVerifier !== 'string' ||
    !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)
  ) {
    throw new HttpFail(400, 'Invalid PKCE code_verifier');
  }
  const allowLocalHttp = env.ALLOW_LOCAL_HTTP === '1';
  if (
    typeof redirectUri !== 'string' ||
    !allowedExchangeRedirect(redirectUri, ctx.allowOrigins, allowLocalHttp)
  ) {
    throw new HttpFail(400, 'redirect_uri not allowed');
  }
  if (!env.GITHUB_CLIENT_SECRET || !env.GITHUB_CLIENT_ID) {
    return ctx.fail(503, 'OAuth client secret not configured on gateway');
  }

  const tokenRes = await ctx.fetchImpl('https://github.com/login/oauth/access_token', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'Yanjian-Gateway',
    },
    body: new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
    }).toString(),
  });
  if (!tokenRes.ok) return ctx.fail(401, 'GitHub 换码服务暂不可用或授权已失效，请重试');

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    token_type?: string;
    expires_in?: number;
    error?: string;
  };
  if (
    tokenJson.error ||
    !tokenJson.access_token ||
    !/^[\w.:-]{8,512}$/.test(tokenJson.access_token)
  ) {
    return ctx.fail(401, '登录授权码无效或已过期，请重新点击一键登录');
  }

  const userRes = await ctx.fetchImpl('https://api.github.com/user', {
    method: 'GET',
    redirect: 'manual',
    headers: {
      Authorization: 'Bearer ' + tokenJson.access_token,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Yanjian-Gateway',
    },
  });
  if (!userRes.ok) return ctx.fail(401, '无法验证 GitHub 身份，请重试');
  const user = (await userRes.json()) as { id?: number };
  if (!user.id || String(user.id) !== String(env.OWNER_ID)) {
    return ctx.fail(403, '此 GitHub 账户不是本研笺实例的所有者');
  }

  return ctx.send(200, {
    access_token: tokenJson.access_token,
    token_type: tokenJson.token_type || 'bearer',
    ownerRepo: env.DATA_REPO,
    branch: env.DATA_BRANCH || 'main',
    ...(typeof tokenJson.expires_in === 'number'
      ? { expires_in: tokenJson.expires_in }
      : {}),
  });
}
