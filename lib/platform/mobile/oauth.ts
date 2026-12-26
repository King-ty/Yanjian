import {
  startOAuthFlow,
  computeCallbackUrl,
  exchangeOAuthCode,
  type OAuthExchangeResult,
} from '../../app/oauth-flow.ts';
import type { StorageLike } from '../../app/types.ts';
import { MobileBridgeError, type BridgeCallFn } from './bridge.ts';

const plainObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export const MOBILE_OAUTH_ORIGIN = 'https://king-ty.github.io';
export const MOBILE_OAUTH_BASE_URL = '/Yanjian/';
export const MOBILE_CALLBACK_PREFIX = 'https://king-ty.github.io/Yanjian/auth/callback';

export function createMobileOAuthRunner(deps: {
  bridgeCall: BridgeCallFn;
  fetchImpl: typeof fetch;
  flushCredentials?: () => Promise<void>;
  navigateHash?: (hash: string) => void;
  startFlow?: typeof startOAuthFlow;
}) {
  const startFlow = deps.startFlow || startOAuthFlow;
  return async function runMobileOAuth(opts: {
    gatewayUrl: string;
    remembered: boolean;
    returnHash: string;
    sessionStorage: StorageLike;
    storage: StorageLike;
    applyResult: (result: OAuthExchangeResult) => Promise<void>;
  }): Promise<void> {
    let authorizeUrl = '';
    await startFlow({
      gatewayUrl: opts.gatewayUrl,
      remembered: opts.remembered,
      baseUrl: MOBILE_OAUTH_BASE_URL,
      origin: MOBILE_OAUTH_ORIGIN,
      storage: opts.sessionStorage,
      fetchImpl: deps.fetchImpl,
      navigate: (u) => {
        authorizeUrl = u;
      },
      returnHash: opts.returnHash,
    });
    if (!authorizeUrl)
      throw new MobileBridgeError('oauth_failed', 'OAuth authorize URL missing');

    const bridge = deps.bridgeCall;
    const authRes = await bridge(
      'oauth.authorize',
      {
        authorizeUrl,
        callbackUrlPrefix: MOBILE_CALLBACK_PREFIX,
      },
      { timeoutMs: 300_000 },
    );
    if (
      !plainObj(authRes) ||
      typeof authRes.callbackUrl !== 'string' ||
      !authRes.callbackUrl
    ) {
      throw new MobileBridgeError(
        'auth_failed',
        'OAuth bridge returned invalid callback',
      );
    }
    const callbackUrl = authRes.callbackUrl;

    const result = await exchangeOAuthCode({
      callbackUrl,
      storage: opts.sessionStorage,
      fetchExchange: async (payload) => {
        const raw = await bridge(
          'oauth.exchange',
          {
            gatewayUrl: opts.gatewayUrl,
            code: payload.code,
            codeVerifier: payload.code_verifier,
            redirectUri: payload.redirect_uri,
          },
          { timeoutMs: 60_000 },
        );
        if (!plainObj(raw) || typeof raw.status !== 'number' || !('body' in raw)) {
          throw new MobileBridgeError(
            'oauth_failed',
            'Malformed oauth.exchange response',
          );
        }
        return { status: raw.status, body: raw.body };
      },
    });

    await opts.applyResult(result);
    if (deps.flushCredentials) await deps.flushCredentials();
    if (deps.navigateHash) deps.navigateHash(result.returnHash);
  };
}

export function expectedMobileCallbackUrl(): string {
  return computeCallbackUrl(MOBILE_OAUTH_BASE_URL, MOBILE_OAUTH_ORIGIN);
}
