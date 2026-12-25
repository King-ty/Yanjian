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
