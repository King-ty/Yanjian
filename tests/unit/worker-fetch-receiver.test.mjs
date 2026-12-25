import test from 'node:test';
import assert from 'node:assert/strict';

import gwDefault, { handleGateway } from '../../gateway/worker.ts';
import { createHttpClient } from '../../lib/sync/http-client.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { sha256Base64Url, randomBase64Url } from '../../lib/utils/encoding.ts';

// Mirrors Cloudflare workerd native `fetch`: calling it with a receiver other than
// undefined / globalThis throws `TypeError: Illegal invocation...`.
function makeStrictFetch(handler) {
  return function strictFetch(input, init) {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError(
        "Illegal invocation: function called with incorrect `this` reference.",
      );
    }
    return handler(String(input), init || {});
  };
}

function jsonRes(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fakeKV(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    async get(key, type) {
      const v = store.get(key) ?? null;
      if (v === null) return null;
      return type === 'json' ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, String(value)); },
    async delete(key) { store.delete(key); },
    async list(opts = {}) {
      const all = [...store.keys()].filter((k) => k.startsWith(opts.prefix || ''));
      return { keys: all.map((name) => ({ name })), list_complete: true };
    },
  };
}

function envWithKv(kv) {
  return {
    GITHUB_VAULT_TOKEN: 'vault-token-for-test-123',
    OWNER_ID: '11111',
    DATA_REPO: 'owner/research-desk',
    DATA_BRANCH: 'main',
    ALLOWED_ORIGINS: 'https://king-ty.github.io',
    AGT_KV: kv,
  };
}

test('createHttpClient and createGitHubTransport work when fetchImpl is bare strict fetch', async () => {
  const calls = [];
  const strictFetch = makeStrictFetch((url) => {
    calls.push(url);
    return jsonRes(401, { message: 'Bad credentials' });
  });
  const client = createHttpClient({
    token: 'dummy',
    fetchImpl: strictFetch,
    timeoutMs: 5000,
    concurrency: 2,
  });
  await assert.rejects(client('https://api.github.com/repos/o/r/git/trees/main'), (err) => {
    assert.equal(err.kind, 'unauthorized');
    assert.equal(err.status, 401);
    assert.match(err.message, /GitHub 令牌无效或已过期/);
    return true;
  });

  const transport = createGitHubTransport({
    ownerRepo: 'owner/research-desk',
    token: 'dummy',
    fetchImpl: strictFetch,
  });
  await assert.rejects(transport.getBranchHead('main'), (err) => err.kind === 'unauthorized');
  assert.ok(calls.length >= 2);
});

test('handleGateway ctx.fetchImpl works with bare strict fetch on owner and agent routes', async () => {
  const token = randomBase64Url(32);
  const hash = await sha256Base64Url(token);
  const kv = fakeKV({
    ['agt:' + hash]: JSON.stringify({ agent: 'receiver-test', createdAt: Date.now(), expiresAt: 0 }),
  });
  const origin = 'https://king-ty.github.io';

  const strictFetch = makeStrictFetch((url, init) => {
    const auth = init.headers?.Authorization || '';
    if (url === 'https://api.github.com/user') {
      if (auth === 'Bearer owner-pat-1234567890') return jsonRes(200, { id: 11111 });
      return jsonRes(401, { message: 'Bad credentials' });
    }
    if (url === 'https://api.github.com/repos/owner/research-desk') {
      return jsonRes(200, { private: true, permissions: { push: true } });
    }
    return jsonRes(401, { message: 'Bad credentials' });
  });

  const ownerRes = await handleGateway(
    new Request('https://gw.example/auth/agent-tokens', {
      headers: { authorization: 'Bearer owner-pat-1234567890', origin },
    }),
    envWithKv(kv),
    strictFetch,
  );
  assert.equal(ownerRes.status, 200);
  const body = await ownerRes.json();
  assert.ok(Array.isArray(body.tokens) || Array.isArray(body.items) || typeof body === 'object');

  const agentRes = await handleGateway(
    new Request('https://gw.example/api/agent/v1/interests', {
      headers: { authorization: 'Bearer ' + token, origin },
    }),
    envWithKv(kv),
    strictFetch,
  );
  assert.equal(agentRes.status, 401);
  assert.match((await agentRes.json()).error, /GitHub 令牌无效或已过期/);

  const origFetch = globalThis.fetch;
  globalThis.fetch = strictFetch;
  try {
    const defaultExportRes = await gwDefault.fetch(
      new Request('https://gw.example/api/agent/v1/interests', {
        headers: { authorization: 'Bearer ' + token, origin },
      }),
      envWithKv(kv),
    );
    assert.equal(defaultExportRes.status, 401);
    assert.match((await defaultExportRes.json()).error, /GitHub 令牌无效或已过期/);
  } finally {
    globalThis.fetch = origFetch;
  }
});
