import { createBrowserCredentialStore } from '../../../lib/platform/browser-credentials.ts';
import {
  exchangeOAuthCode,
  OAUTH_FLOW_KEY,
  type OAuthFlowStored,
} from '../../../lib/app/oauth-flow.ts';

function show(text: string, showBack = false) {
  const el = document.getElementById('status');
  if (el) el.textContent = text;
  if (showBack) {
    const actions = document.getElementById('actions');
    if (actions) actions.style.display = 'block';
    const link = document.getElementById('back-link') as HTMLAnchorElement | null;
    if (link) {
      try {
        const flowRaw = window.sessionStorage.getItem(OAUTH_FLOW_KEY);
        const flow = flowRaw ? (JSON.parse(flowRaw) as OAuthFlowStored) : null;
        const basePath = flow?.redirectUri
          ? new URL(flow.redirectUri).pathname.replace(/auth\/callback$/, '')
          : '../';
        if (link) link.href = basePath + '#settings';
      } catch {
        // Keep default relative back link.
      }
    }
  }
}

async function run() {
  try {
    show('正在与极小兼容层交换访问令牌…');
    const result = await exchangeOAuthCode({
      callbackUrl: window.location.href,
      storage: window.sessionStorage,
      fetchExchange: async (payload) => {
        const flowRaw = window.sessionStorage.getItem(OAUTH_FLOW_KEY);
        const gw = flowRaw ? (JSON.parse(flowRaw) as OAuthFlowStored).gatewayUrl : '';
        const res = await fetch(
          (gw || '').replace(/\/+$/, '') + '/auth/oauth/exchange',
          {
            method: 'POST',
            redirect: 'error',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(payload),
            cache: 'no-store',
          },
        );
        let body: unknown;
        try {
          body = await res.json();
        } catch {
          throw new Error(`兼容层返回非 JSON 响应（HTTP ${res.status}）`);
        }
        return { status: res.status, body };
      },
    });

    const creds = createBrowserCredentialStore();
    creds.save('github', {
      token: result.token,
      remembered: result.remembered,
      ...(result.expiresIn !== undefined
        ? { expiresAt: Date.now() + result.expiresIn * 1000 }
        : {}),
    });
    if (result.ownerRepo) {
      try {
        const prevRaw = window.localStorage.getItem('yanjian.connection.v1');
        const prev = prevRaw ? (JSON.parse(prevRaw) as Record<string, unknown>) : {};
        window.localStorage.setItem(
          'yanjian.connection.v1',
          JSON.stringify({
            ...prev,
            ownerRepo: result.ownerRepo,
            branch: result.branch,
            ownerRepoFromGateway: true,
          }),
        );
      } catch {
        // User can still enter repo manually.
      }
    }

    show('登录成功，正在返回研笺…');
    const basePath = new URL(result.redirectUri).pathname.replace(
      /auth\/callback$/,
      '',
    );
    window.location.replace(basePath + result.returnHash);
  } catch (err) {
    show('登录未完成：' + (err instanceof Error ? err.message : String(err)), true);
  }
}
void run();
