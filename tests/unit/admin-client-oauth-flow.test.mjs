import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { createGatewayAdminClient } from '../../lib/app/gateway-admin-client.ts';
import {
  startOAuthFlow,
  computeCallbackUrl,
  OAUTH_FLOW_KEY,
} from '../../lib/app/oauth-flow.ts';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('gateway-admin-client validates config, propagates server errors and calls endpoints', async () => {
  const requests = [];
  let behavior = async () => new Response(JSON.stringify({ tokens: [{ id: 'a', agent: 'kimi' }] }), { status: 200 });
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    return behavior(url, init);
  };
  let gw = '  https://gw.example.com///  ';
  let ownerToken = 'ghp_owner_token_1234567890';
  const admin = createGatewayAdminClient({
    fetchImpl,
    getGatewayUrl: () => gw,
    getOwnerToken: () => ownerToken,
  });

  const list = await admin.listAgentTokens();
  assert.deepEqual(list, [{ id: 'a', agent: 'kimi' }]);
  assert.equal(requests[0].url, 'https://gw.example.com/auth/agent-tokens');
  assert.equal(requests[0].init.method, 'GET');
  assert.equal(requests[0].init.headers.Authorization, 'Bearer ' + ownerToken);
  assert.equal(requests[0].init.headers['Content-Type'], undefined);

  // Missing tokens array -> empty array.
  behavior = async () => new Response(JSON.stringify({}), { status: 200 });
  assert.deepEqual(await admin.listAgentTokens(), []);

  // Mint with body + Content-Type header.
  behavior = async () => new Response(JSON.stringify({ token: 't', id: 'i' }), { status: 201 });
  const minted = await admin.mintAgentToken('codex', 30);
  assert.deepEqual(minted, { token: 't', id: 'i' });
  assert.equal(requests.at(-1).init.method, 'POST');
  assert.equal(requests.at(-1).init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(requests.at(-1).init.body), { agent: 'codex', days: 30 });

  // Revoke sends DELETE with JSON body.
  behavior = async () => new Response(JSON.stringify({ ok: true }), { status: 200 });
  await admin.revokeAgentToken('hash123');
  assert.equal(requests.at(-1).init.method, 'DELETE');
  assert.deepEqual(JSON.parse(requests.at(-1).init.body), { id: 'hash123' });

  // Server JSON error -> error message sliced to 200 chars.
  behavior = async () => new Response(JSON.stringify({ error: 'x'.repeat(250) }), { status: 400 });
  await assert.rejects(admin.listAgentTokens(), (e) => e.message === 'x'.repeat(200));

  // Non-JSON error body -> HTTP <status>.
  behavior = async () => new Response('<html>bad gateway</html>', { status: 502 });
  await assert.rejects(admin.listAgentTokens(), /HTTP 502/);

  // Network rejection -> friendly gateway unreachable error.
  behavior = async () => { throw new TypeError('ECONNREFUSED'); };
  await assert.rejects(admin.listAgentTokens(), /无法连接兼容网关/);

  // Config validation errors.
  gw = '   ';
  await assert.rejects(admin.listAgentTokens(), /请先填写兼容网关地址/);
  gw = 'https://gw.example.com';
  ownerToken = '';
  await assert.rejects(admin.listAgentTokens(), /请先通过 GitHub 连接/);
});

test('startOAuthFlow validates gateway URL/config, computes PKCE and builds redirect URL', async () => {
  const cfgOk = () => new Response(JSON.stringify({ clientId: 'Iv1.abc123' }), { status: 200 });

  assert.equal(computeCallbackUrl('/Yanjian', 'https://king-ty.github.io'), 'https://king-ty.github.io/Yanjian/auth/callback');
  assert.equal(computeCallbackUrl('/Yanjian/', 'https://king-ty.github.io'), 'https://king-ty.github.io/Yanjian/auth/callback');

  // Reject non-https non-local gateway.
  await assert.rejects(
    startOAuthFlow({
      gatewayUrl: 'http://evil.example.com',
      remembered: true,
      baseUrl: '/',
      origin: 'https://example.com',
      storage: memStorage(),
      fetchImpl: async () => cfgOk(),
      navigate: () => {},
    }),
    /网关地址需为 https:\/\/ 开头/,
  );

  // Non-OK /auth/config response.
  await assert.rejects(
    startOAuthFlow({
      gatewayUrl: 'https://gw.example.com/',
      remembered: true,
      baseUrl: '/',
      origin: 'https://example.com',
      storage: memStorage(),
      fetchImpl: async () => new Response('down', { status: 503 }),
      navigate: () => {},
    }),
    /HTTP 503/,
  );

  // Missing clientId in config.
  await assert.rejects(
    startOAuthFlow({
      gatewayUrl: 'https://gw.example.com',
      remembered: true,
      baseUrl: '/',
      origin: 'https://example.com',
      storage: memStorage(),
      fetchImpl: async () => new Response(JSON.stringify({ clientId: '' }), { status: 200 }),
      navigate: () => {},
    }),
    /网关未配置 GitHub App clientId/,
  );

  // Success with custom returnHash, https gateway and trailing slashes.
  const storage = memStorage();
  let navUrl = '';
  let requestedUrl = '';
  await startOAuthFlow({
    gatewayUrl: ' https://gw.example.com/ ',
    remembered: false,
    baseUrl: 'Yanjian',
    origin: 'https://king-ty.github.io',
    storage,
    returnHash: '#library',
    fetchImpl: async (url) => {
      requestedUrl = url;
      return cfgOk();
    },
    navigate: (u) => { navUrl = u; },
  });
  assert.equal(requestedUrl, 'https://gw.example.com/auth/config');
  const flow = JSON.parse(storage.getItem(OAUTH_FLOW_KEY));
  assert.equal(flow.returnHash, '#library');
  assert.equal(flow.remembered, false);
  assert.equal(flow.gatewayUrl, 'https://gw.example.com');
  assert.equal(flow.redirectUri, 'https://king-ty.github.io/Yanjian/auth/callback');
  assert.equal(flow.codeVerifier.length, 43);
  assert.equal(flow.state.length, 43);

  const u = new URL(navUrl);
  assert.equal(u.origin + u.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(u.searchParams.get('client_id'), 'Iv1.abc123');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('state'), flow.state);
  const expectedChallenge = createHash('sha256').update(flow.codeVerifier).digest('base64url');
  assert.equal(u.searchParams.get('code_challenge'), expectedChallenge);
  assert.ok(!navUrl.includes(flow.codeVerifier), 'code_verifier never leaks into redirect URL');

  // Default returnHash and localhost http allowed.
  const storage2 = memStorage();
  await startOAuthFlow({
    gatewayUrl: 'http://127.0.0.1:8787',
    remembered: true,
    baseUrl: '/',
    origin: 'http://127.0.0.1:5173',
    storage: storage2,
    fetchImpl: async () => cfgOk(),
    navigate: () => {},
  });
  assert.equal(JSON.parse(storage2.getItem(OAUTH_FLOW_KEY)).returnHash, '#inbox');
});
