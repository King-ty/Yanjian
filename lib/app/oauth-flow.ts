import { fetchWithInit } from '../utils/http.ts';
import { bytesToBase64Url } from '../utils/encoding.ts';
import type { StorageLike } from './types.ts';

export const OAUTH_FLOW_KEY = 'yanjian.oauth.flow.v1';

export interface OAuthFlowStored {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  remembered: boolean;
  gatewayUrl: string;
  returnHash: string;
}

export function computeCallbackUrl(baseUrl: string, origin: string): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  return new URL(normalizedBase + 'auth/callback', origin).href;
}

export async function startOAuthFlow(opts: {
  gatewayUrl: string;
  remembered: boolean;
  baseUrl: string;
  origin: string;
  storage: StorageLike;
  fetchImpl: typeof fetch;
  navigate: (url: string) => void;
  returnHash?: string;
}): Promise<void> {
  const gatewayUrl = opts.gatewayUrl.trim().replace(/\/+$/, '');
  if (
    !gatewayUrl.startsWith('https://') &&
    !gatewayUrl.startsWith('http://127.0.0.1') &&
    !gatewayUrl.startsWith('http://localhost')
  ) {
    throw new Error('网关地址需为 https:// 开头');
  }

  const cfgRes = await fetchWithInit(opts.fetchImpl, gatewayUrl + '/auth/config', {
    method: 'GET',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  if (!cfgRes.ok) {
    throw new Error(
      `无法读取登录配置（HTTP ${cfgRes.status}），请确认兼容网关已部署并检查网关地址`,
    );
  }
  const cfg = (await cfgRes.json()) as { clientId?: string };
  if (!cfg.clientId || typeof cfg.clientId !== 'string') {
    throw new Error('网关未配置 GitHub App clientId');
  }

  const verifierBytes = crypto.getRandomValues(new Uint8Array(32));
  const stateBytes = crypto.getRandomValues(new Uint8Array(32));
  const codeVerifier = bytesToBase64Url(verifierBytes);
  const state = bytesToBase64Url(stateBytes);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(codeVerifier),
  );
  const codeChallenge = bytesToBase64Url(new Uint8Array(digest));
  const redirectUri = computeCallbackUrl(opts.baseUrl, opts.origin);

  const flow: OAuthFlowStored = {
    state,
    codeVerifier,
    redirectUri,
    remembered: opts.remembered,
    gatewayUrl,
    returnHash: opts.returnHash || '#inbox',
  };
  opts.storage.setItem(OAUTH_FLOW_KEY, JSON.stringify(flow));

  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  opts.navigate('https://github.com/login/oauth/authorize?' + params.toString());
}

export interface OAuthExchangeResult {
  token: string;
  remembered: boolean;
  expiresIn?: number;
  returnHash: string;
  ownerRepo?: string;
  branch: string;
  redirectUri: string;
  expectedRepoId?: number;
}

export type OAuthExchangeTransport = (payload: {
  code: string;
  code_verifier: string;
  redirect_uri: string;
}) => Promise<{ status: number; body: unknown }>;

export async function exchangeOAuthCode(opts: {
  callbackUrl: string;
  storage: StorageLike;
  fetchExchange: OAuthExchangeTransport;
}): Promise<OAuthExchangeResult> {
  let url: URL;
  try {
    url = new URL(opts.callbackUrl);
  } catch {
    throw new Error('回调地址无效，请重新发起登录。');
  }
  const errParam = url.searchParams.get('error');
  if (errParam)
    throw new Error(
      'GitHub 授权被取消或未通过（' + String(errParam).slice(0, 60) + '）',
    );
  const codes = url.searchParams.getAll('code');
  const states = url.searchParams.getAll('state');
  if (codes.length !== 1 || states.length !== 1 || !codes[0] || !states[0]) {
    throw new Error('回调参数不完整（缺少 code 或 state），请重新发起登录。');
  }
  const rawFlow = opts.storage.getItem(OAUTH_FLOW_KEY);
  if (!rawFlow)
    throw new Error(
      '未找到登录会话（可能已过期或在其他标签页发起），请回到研笺重新点击登录。',
    );
  let flow: OAuthFlowStored;
  try {
    flow = JSON.parse(rawFlow) as OAuthFlowStored;
  } catch {
    throw new Error('登录会话数据损坏，请重新发起登录。');
  }
  if (
    !flow ||
    typeof flow !== 'object' ||
    flow.state !== states[0] ||
    typeof flow.codeVerifier !== 'string' ||
    !flow.codeVerifier ||
    typeof flow.redirectUri !== 'string' ||
    !flow.redirectUri ||
    typeof flow.gatewayUrl !== 'string' ||
    !flow.gatewayUrl
  ) {
    throw new Error('登录 state 校验失败，为保护账户安全已中止，请重新登录。');
  }
  let expected: URL;
  try {
    expected = new URL(flow.redirectUri);
  } catch {
    throw new Error('登录会话中的回调地址无效，请重新发起登录。');
  }
  const gotPath = url.pathname.replace(/\/+$/, '');
  const wantPath = expected.pathname.replace(/\/+$/, '');
  if (url.origin !== expected.origin || gotPath !== wantPath) {
    throw new Error('回调地址与发起时不一致，为保护账户安全已中止。');
  }

  const res = await opts.fetchExchange({
    code: codes[0] as string,
    code_verifier: flow.codeVerifier,
    redirect_uri: flow.redirectUri,
  });
  const body =
    res.body && typeof res.body === 'object'
      ? (res.body as Record<string, unknown>)
      : {};
  if (
    !Number.isInteger(res.status) ||
    res.status < 200 ||
    res.status >= 300 ||
    typeof body.access_token !== 'string' ||
    !body.access_token
  ) {
    const reason =
      typeof body.error === 'string' ? body.error.slice(0, 120) : `HTTP ${res.status}`;
    throw new Error('换取令牌失败：' + reason);
  }
  const token = body.access_token as string;
  if (/[\s\x00-\x1f]/.test(token) || token.length > 512) {
    throw new Error('返回的令牌格式异常');
  }

  const returnHash =
    typeof flow.returnHash === 'string' && /^#[\w/-]*$/.test(flow.returnHash)
      ? flow.returnHash
      : '#inbox';
  const ownerRepo =
    typeof body.ownerRepo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(body.ownerRepo)
      ? body.ownerRepo
      : undefined;
  const branch = typeof body.branch === 'string' && body.branch ? body.branch : 'main';
  opts.storage.removeItem(OAUTH_FLOW_KEY);

  return {
    token,
    remembered: flow.remembered !== false,
    ...(typeof body.expires_in === 'number' && Number.isFinite(body.expires_in)
      ? { expiresIn: body.expires_in }
      : {}),
    returnHash,
    ...(ownerRepo !== undefined ? { ownerRepo } : {}),
    branch,
    redirectUri: flow.redirectUri,
  };
}
