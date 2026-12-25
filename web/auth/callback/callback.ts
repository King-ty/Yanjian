import { createBrowserCredentialStore } from '../../../lib/platform/browser-credentials.ts';
import { OAUTH_FLOW_KEY, type OAuthFlowStored } from '../../../lib/app/oauth-flow.ts';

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
    const url = new URL(window.location.search, window.location.origin);
    const codes = url.searchParams.getAll('code');
    const states = url.searchParams.getAll('state');
    if (url.searchParams.get('error')) {
      throw new Error(
        'GitHub 授权被取消或未通过（' +
          String(url.searchParams.get('error')).slice(0, 60) +
          '）',
      );
    }
    if (codes.length !== 1 || states.length !== 1 || !codes[0] || !states[0]) {
      throw new Error('回调参数不完整（缺少 code 或 state），请重新发起登录。');
    }

    const rawFlow = window.sessionStorage.getItem(OAUTH_FLOW_KEY);
    if (!rawFlow)
      throw new Error(
        '未找到登录会话（可能已过期或在其他标签页发起），请回到研笺重新点击登录。',
      );
    const flow = JSON.parse(rawFlow) as OAuthFlowStored;
    if (
      !flow ||
      flow.state !== states[0] ||
      !flow.codeVerifier ||
      !flow.redirectUri ||
      !flow.gatewayUrl
    ) {
      throw new Error('登录 state 校验失败，为保护账户安全已中止，请重新登录。');
    }

    show('正在与极小兼容层交换访问令牌…');
    const res = await fetch(
      flow.gatewayUrl.replace(/\/+$/, '') + '/auth/oauth/exchange',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          code: codes[0],
          code_verifier: flow.codeVerifier,
          redirect_uri: flow.redirectUri,
        }),
        cache: 'no-store',
      },
    );

    let body: {
      access_token?: unknown;
      expires_in?: unknown;
      ownerRepo?: unknown;
      branch?: unknown;
      error?: unknown;
    } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      throw new Error(`兼容层返回非 JSON 响应（HTTP ${res.status}）`);
    }
    if (!res.ok || typeof body.access_token !== 'string' || !body.access_token) {
      const reason =
        typeof body.error === 'string'
          ? body.error.slice(0, 120)
          : `HTTP ${res.status}`;
      throw new Error('换取令牌失败：' + reason);
    }
    const token = body.access_token;
    if (/[\s\x00-\x1f]/.test(token) || token.length > 512) {
      throw new Error('返回的令牌格式异常');
    }

    const expiresAt =
      typeof body.expires_in === 'number' && Number.isFinite(body.expires_in)
        ? Date.now() + body.expires_in * 1000
        : undefined;
    const creds = createBrowserCredentialStore();
    creds.save('github', {
      token,
      remembered: flow.remembered !== false,
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    });

    // Persist the data repo returned by the Owner-verified gateway so the app can
    // sync immediately after landing back on Pages (no manual repo re-entry).
    if (
      typeof body.ownerRepo === 'string' &&
      /^[\w.-]+\/[\w.-]+$/.test(body.ownerRepo)
    ) {
      try {
        const prevRaw = window.localStorage.getItem('yanjian.connection.v1');
        const prev = prevRaw ? (JSON.parse(prevRaw) as Record<string, unknown>) : {};
        const branch =
          typeof body.branch === 'string' && body.branch ? body.branch : 'main';
        window.localStorage.setItem(
          'yanjian.connection.v1',
          JSON.stringify({
            ...prev,
            ownerRepo: body.ownerRepo,
            branch,
            ownerRepoFromGateway: true,
          }),
        );
      } catch {
        // Ignore storage write errors; user can still enter repo manually.
      }
    }

    window.sessionStorage.removeItem(OAUTH_FLOW_KEY);

    show('登录成功，正在返回研笺…');
    const targetHash =
      typeof flow.returnHash === 'string' && /^#[\w/-]*$/.test(flow.returnHash)
        ? flow.returnHash
        : '#inbox';
    const basePath = new URL(flow.redirectUri).pathname.replace(/auth\/callback$/, '');
    window.location.replace(basePath + targetHash);
  } catch (err) {
    show('登录未完成：' + (err instanceof Error ? err.message : String(err)), true);
  }
}

void run();
