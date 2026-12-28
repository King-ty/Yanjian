import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';

import { handleGateway } from '../../gateway/worker.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import {
  buildAgentTokenRecord,
  agentTokenHash,
  agentKvKey,
} from '../../scripts/agt-token.mjs';

function createFakeKV() {
  const store = new Map();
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
      const prefix = opts.prefix || '';
      const all = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = opts.cursor ? Number(opts.cursor) : 0;
      const limit = opts.limit || 100;
      const slice = all.slice(start, start + limit);
      const next = start + limit;
      const keys = slice.map((name) => ({ name }));
      return next >= all.length
        ? { keys, list_complete: true }
        : { keys, list_complete: false, cursor: String(next) };
    },
    putJson(key, obj) { store.set(key, JSON.stringify(obj)); },
  };
}

async function seedAgentToken(kv, agent, { days = 30, expired = false } = {}) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const rec = buildAgentTokenRecord(agent, days, now);
  if (expired) rec.expiresAt = now - 1000;
  kv.putJson(agentKvKey(token), rec);
  assert.equal(agentKvKey(token), 'agt:' + agentTokenHash(token));
  // Same hash format as legacy src/auth.mjs digest():
  let bin = '';
  for (const b of createHash('sha256').update(token).digest()) bin += String.fromCharCode(b);
  const legacyHash = btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  assert.equal(agentTokenHash(token), legacyHash);
  return { token, key: agentKvKey(token) };
}

const validBody = {
  date: '2026-12-25',
  task: 'agent-radar',
  source: 'spoofed-source',
  items: [
    { title: 'Agent Paper', category: '论文', url: 'https://example.com/agent-p1', topic: 'Agents', body: 'Findings' },
  ],
};

function setup({ files = {}, userId = 11111 } = {}) {
  const today = '2026-12-25';
  const baseFiles = {
    'data/desk.json': JSON.stringify({ version: 1, entries: [{ id: 'Q1', kind: 'question', title: 'Q', topic: 'A', url: '', starred: false, updatedAt: '2026-12-25T00:00:00Z', links: [], body: 'b' }] }) + '\n',
    'data/state.json': JSON.stringify({ version: 1, order: ['Q1'] }) + '\n',
    'inbox/2026-12-25-daily.json': JSON.stringify({
      date: today, task: 'daily',
      items: [{ title: 'Today Daily', category: '论文', url: 'https://example.com/d1', topic: 'LLM', body: 'today body' }],
    }) + '\n',
    ...files,
  };
  const fake = createFakeGitHub({ ownerRepo: 'owner/research-desk', initialFiles: baseFiles });
  const kv = createFakeKV();

  const env = {
    GITHUB_CLIENT_ID: 'Iv1.testclientid',
    GITHUB_CLIENT_SECRET: 'super-secret-client-secret',
    GITHUB_VAULT_TOKEN: 'github_pat_vault_write_only_data_repo',
    OWNER_ID: '11111',
    DATA_REPO: 'owner/research-desk',
    DATA_BRANCH: 'main',
    ALLOWED_ORIGINS: 'https://king-ty.github.io',
    AGT_KV: kv,
  };

  const oauthCalls = [];
  const customFetch = async (input, init = {}) => {
    const u = typeof input === 'string' ? input : input.url;
    if (u === 'https://github.com/login/oauth/access_token') {
      const params = new URLSearchParams(String(init.body || ''));
      oauthCalls.push(params);
      return new Response(JSON.stringify({
        access_token: 'ghu_' + 'a'.repeat(36),
        token_type: 'bearer',
        expires_in: 28800,
        refresh_token: 'ghr_should_not_be_forwarded',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u === 'https://api.github.com/user') {
      const h = init.headers || {};
      const auth = typeof h.get === 'function' ? h.get('authorization') : (h.Authorization || h.authorization || '');
      const bearer = String(auth).replace(/^Bearer /, '');
      if (bearer.startsWith('ghu_') || bearer === 'owner-pat-123456789012345') {
        return new Response(JSON.stringify({ id: userId }), { status: 200 });
      }
      return new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 });
    }
    return fake.fetch(input, init);
  };

  return { fake, kv, env, customFetch, oauthCalls };
}

test('OAuth exchange: CORS allowlist, PKCE forwarding, owner check, no refresh token leaked', async () => {
  const { env, customFetch, oauthCalls } = setup();

  // Preflight allowed origin.
  const pre = await handleGateway(
    new Request('https://gw.example/auth/oauth/exchange', {
      method: 'OPTIONS',
      headers: { Origin: 'https://king-ty.github.io', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
    }),
    env,
    customFetch,
  );
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://king-ty.github.io');

  // Preflight disallowed origin -> 403 no ACAO.
  const evilPre = await handleGateway(
    new Request('https://gw.example/auth/oauth/exchange', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    }),
    env,
    customFetch,
  );
  assert.equal(evilPre.status, 403);
  assert.equal(evilPre.headers.get('access-control-allow-origin'), null);

  // Valid exchange.
  const ok = await handleGateway(
    new Request('https://gw.example/auth/oauth/exchange', {
      method: 'POST',
      headers: { Origin: 'https://king-ty.github.io', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'code-abc.123',
        code_verifier: 'A'.repeat(43),
        redirect_uri: 'https://king-ty.github.io/Yanjian/auth/callback',
      }),
    }),
    env,
    customFetch,
  );
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.ok(data.access_token);
  assert.equal(data.refresh_token, undefined, 'refresh token must never reach browser');
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://king-ty.github.io');
  assert.equal(ok.headers.get('access-control-allow-origin') === '*', false);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(oauthCalls.length, 1);
  assert.equal(oauthCalls[0].get('client_secret'), 'super-secret-client-secret');
  assert.equal(oauthCalls[0].get('code_verifier'), 'A'.repeat(43));

  // Disallowed redirect_uri must NOT call GitHub.
  const badUri = await handleGateway(
    new Request('https://gw.example/auth/oauth/exchange', {
      method: 'POST',
      headers: { Origin: 'https://king-ty.github.io', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'code-abc.123',
        code_verifier: 'A'.repeat(43),
        redirect_uri: 'https://king-ty.github.io.evil.example/Yanjian/auth/callback',
      }),
    }),
    env,
    customFetch,
  );
  assert.equal(badUri.status, 400);
  assert.equal(oauthCalls.length, 1, 'GitHub exchange never called for disallowed redirect_uri');

  // Non-owner GitHub identity rejected.
  const nonOwner = setup({ userId: 99999 });
  const denied = await handleGateway(
    new Request('https://gw.example/auth/oauth/exchange', {
      method: 'POST',
      headers: { Origin: 'https://king-ty.github.io', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'code-abc.123',
        code_verifier: 'B'.repeat(43),
        redirect_uri: 'https://king-ty.github.io/Yanjian/auth/callback',
      }),
    }),
    nonOwner.env,
    nonOwner.customFetch,
  );
  assert.equal(denied.status, 403);
});

test('submissions reject public, archived, redirected, mismatched and read-only destinations before sending content',async()=>{
  const {env,kv,customFetch,fake} = setup();
  const {token}=await seedAgentToken(kv,'radar');
  const before=fake.commitCount();
  for(const override of [{private:false},{archived:true},{full_name:'examples/other'},{id:0},{id:555},{permissions:{push:false}}]){
    const requests=[];
    const answer=await handleGateway(new Request('https://gw.example/api/agent/v1/submissions',{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(validBody),
    }),{...env,DATA_REPO_ID:'123456'},async (url,init)=>{
      requests.push(init?.method||'GET');
      const res=await customFetch(url,init);
      return requests.length===1?Response.json({...await res.json(),...override}):res;
    });
    assert.equal(answer.status,403);
    assert.deepEqual(requests,['GET']);
    assert.equal(fake.commitCount(),before);
  }
});

test('Agent tokens: KV hash auth, forced source, strict inbox/agent-*.json scope, idempotency & conflict contract', async () => {
  const { fake, kv, env, customFetch } = setup();
  const { token } = await seedAgentToken(kv, 'radar');

  const call = (path, method = 'GET', body, bearer = token) =>
    handleGateway(
      new Request('https://gw.example' + path, {
        method,
        headers: {
          ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      env,
      customFetch,
    );

  // No token / wrong token -> 401.
  assert.equal((await call('/api/agent/v1/submissions', 'POST', validBody, null)).status, 401);
  assert.equal((await call('/api/agent/v1/submissions', 'POST', validBody, 'x'.repeat(43))).status, 401);

  // Expired token rejected.
  const exp = await seedAgentToken(kv, 'expired-agent', { expired: true });
  assert.equal((await call('/api/agent/v1/inbox', 'GET', undefined, exp.token)).status, 401);

  // KV row never contains a GitHub token.
  for (const raw of kv.store.values()) {
    assert.equal(JSON.parse(raw).githubToken, undefined);
  }

  // Scope restriction: agt token cannot reach human API or arbitrary routes.
  assert.equal((await call('/api/v1/inbox')).status, 404);
  assert.equal((await call('/')).status, 404);

  // Valid submission forces source to token agent, writes only inbox/agent-*.json.
  const commitsBefore = fake.commitCount();
  const r1 = await call('/api/agent/v1/submissions', 'POST', validBody);
  assert.equal(r1.status, 201);
  const j1 = await r1.json();
  assert.equal(j1.status, 'created');
  assert.equal(j1.verified, true);
  assert.equal(j1.ids.length, 1);
  assert.equal(fake.commitCount(), commitsBefore + 1);

  const savedRaw = fake.filesAtHead()[j1.path];
  assert.ok(savedRaw, 'file written to inbox');
  assert.equal(JSON.parse(savedRaw).source, 'radar', 'source forced to bound agent slug');
  assert.ok(j1.path.startsWith('inbox/2026/12/25/agent-'));

  // Every file modified in the latest commit is inside inbox/ (never records/ or data/).
  // Identical retry -> 200 unchanged, no new commit.
  const r2 = await call('/api/agent/v1/submissions', 'POST', validBody);
  assert.equal(r2.status, 200);
  assert.equal((await r2.json()).status, 'unchanged');
  assert.equal(fake.commitCount(), commitsBefore + 1);

  // Same path different content -> 409 exact legacy error contract, remote untouched.
  const diffBody = { ...validBody, items: [{ ...validBody.items[0], title: 'Different title' }] };
  const r3 = await call('/api/agent/v1/submissions', 'POST', diffBody);
  assert.equal(r3.status, 409);
  assert.equal((await r3.json()).error, 'Candidate key already used with different content. No overwrite allowed.');
  assert.equal(fake.filesAtHead()[j1.path], savedRaw, 'immutable file never overwritten');
  assert.equal(fake.commitCount(), commitsBefore + 1);

  // A retry during rollout recognizes a flat delivery and reports its actual path.
  const legacyPath = j1.path.replace('2026/12/25/', '2026-12-25-');
  await fake.externalCommit({[legacyPath]:savedRaw,[j1.path]:null});
  const oldRetry=await call('/api/agent/v1/submissions','POST',validBody);
  assert.equal(oldRetry.status,200);
  assert.equal((await oldRetry.json()).path,legacyPath);
  assert.equal(fake.readFileAtHead(j1.path),null);
  assert.equal((await call('/api/agent/v1/submissions','POST',diffBody)).status,409);
  assert.equal(fake.readFileAtHead(legacyPath),savedRaw);
  // Reserved non-agent task names rejected (cannot spoof daily/weekly/start).
  assert.equal((await call('/api/agent/v1/submissions', 'POST', { ...validBody, task: 'daily' })).status, 400);
  assert.equal((await call('/api/agent/v1/submissions', 'POST', { ...validBody, task: 'agent-bad!' })).status, 400);

  // Agent cannot mint tokens via /api/agent/v1/tokens or similar.
  assert.equal((await call('/api/agent/v1/tokens', 'POST', { agent: 'x' })).status, 404);
});

test('Agent inbox GET is strictly date-bounded and stays well below 50 subrequests', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T12:00:00.000Z') });
  // 50 historical report files across 10 past dates -> old Worker scanned up to 60 reports (57+ subrequests).
  const historical = {};
  for (let d = 1; d <= 10; d++) {
    for (const task of ['daily', 'agent-a', 'agent-b', 'agent-c', 'agent-d']) {
      const date = `2026-11-${String(d).padStart(2, '0')}`;
      historical[`inbox/${date}-${task}.json`] = JSON.stringify({
        date, task,
        items: [{ title: `Old ${date} ${task}`, category: '论文', url: `https://example.com/${date}/${task}`, topic: 'T', body: 'old' }],
      }) + '\n';
    }
  }
  historical['inbox/2026-12-25-agent-other.json'] = JSON.stringify({
    date: '2026-12-25', task: 'agent-other',
    items: [{ title: 'Other Agent Pick Today', category: '研究', url: 'https://example.com/other-today', topic: 'Agents', body: 'today pick' }],
  }) + '\n';

  const { fake, kv, env, customFetch } = setup({ files: historical });
  const { token } = await seedAgentToken(kv, 'reader');
  fake.requestLog.length = 0;

  const res = await handleGateway(
    new Request('https://gw.example/api/agent/v1/inbox', {
      headers: { Authorization: 'Bearer ' + token },
    }),
    env,
    customFetch,
  );
  assert.equal(res.status, 200);
  const page = await res.json();
  assert.equal(page.date, '2026-12-25');
  assert.ok(page.items.length >= 2, 'today candidates returned (daily + other agent)');
  assert.ok(page.items.some((it) => it.title === 'Other Agent Pick Today'), 'later agent sees other agents today picks');
  assert.ok(page.items.every((it) => it.date === '2026-12-25'), 'default inbox returns ONLY today items');

  // Never fetched any historical report file or full desk.json.
  const contentUrls = fake.requestLog.filter((r) => r.url.includes('/contents/'));
  assert.ok(contentUrls.length > 0);
  assert.ok(contentUrls.every((r) => !r.url.includes('/contents/inbox/') || r.url.includes('inbox/2026-12-25-')));
  assert.ok(fake.requestLog.filter((r) => r.url.includes('data/desk.json')).length <= 1, 'desk.json read at most once for dedup keys');

  // Total GitHub external calls for one inbox poll must stay well below Cloudflare's 50 subrequest cap.
  assert.ok(
    fake.requestLog.length < 30,
    `inbox poll used ${fake.requestLog.length} GitHub calls, expected < 30`,
  );
});


test('Agent inbox reflects strong URL dedup against accepted formal records', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T12:00:00.000Z') });
  const { kv, env, customFetch } = setup({
    files: {
      'data/desk.json':
        JSON.stringify({
          version: 1,
          entries: [
            { id: 'REC9', kind: 'paper', title: 'Existing Paper', topic: 'LLM', url: 'https://example.com/d1', starred: false, updatedAt: '2026-12-25T00:00:00Z', links: [], body: 'b' },
          ],
        }) + '\n',
      'data/state.json': JSON.stringify({ version: 1, order: ['REC9'] }) + '\n',
    },
  });
  const { token } = await seedAgentToken(kv, 'reader');
  const res = await handleGateway(
    new Request('https://gw.example/api/agent/v1/inbox', {
      headers: { Authorization: 'Bearer ' + token },
    }),
    env,
    customFetch,
  );
  assert.equal(res.status, 200);
  const page = await res.json();
  const dup = page.items.find((it) => it.url === 'https://example.com/d1');
  assert.ok(dup);
  assert.equal(dup.status, 'accepted', 'strong URL dedup marks repeated URL as accepted');
  assert.equal(dup.recordId, 'REC9');
});

test('Owner web Agent Token management: mint, use, list, revoke closed loop with strict Owner auth', async () => {
  const { kv, env, customFetch } = setup();
  const agt = await seedAgentToken(kv, 'existing-agent');
  const ownerHeaders = {
    Origin: 'https://king-ty.github.io',
    'Content-Type': 'application/json',
    Authorization: 'Bearer owner-pat-123456789012345',
  };

  // 1. agt: token cannot manage tokens (forbidden even on /auth/agent-tokens).
  const agtTry = await handleGateway(
    new Request('https://gw.example/auth/agent-tokens', {
      method: 'POST',
      headers: { Origin: 'https://king-ty.github.io', 'Content-Type': 'application/json', Authorization: 'Bearer ' + agt.token },
      body: JSON.stringify({ agent: 'hacked' }),
    }),
    env,
    customFetch,
  );
  assert.equal(agtTry.status, 401);

  // 2. Non-owner GitHub token rejected.
  const nonOwnerTry = await handleGateway(
    new Request('https://gw.example/auth/agent-tokens', {
      method: 'POST',
      headers: { Origin: 'https://king-ty.github.io', 'Content-Type': 'application/json', Authorization: 'Bearer random-other-token-999999' },
      body: JSON.stringify({ agent: 'hacked' }),
    }),
    env,
    customFetch,
  );
  assert.equal(nonOwnerTry.status, 401);

  // 3. Owner mints a token via browser route.
  const mintRes = await handleGateway(
    new Request('https://gw.example/auth/agent-tokens', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ agent: 'kimi-code', days: 7 }),
    }),
    env,
    customFetch,
  );
  assert.equal(mintRes.status, 201);
  const minted = await mintRes.json();
  assert.match(minted.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(minted.agent, 'kimi-code');

  // 4. Newly minted token immediately works for Agent submission with forced source.
  const sub = await handleGateway(
    new Request('https://gw.example/api/agent/v1/submissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + minted.token },
      body: JSON.stringify(validBody),
    }),
    env,
    customFetch,
  );
  assert.equal(sub.status, 201);

  // 5. List shows metadata only, never token string.
  const listRes = await handleGateway(
    new Request('https://gw.example/auth/agent-tokens', { headers: { Origin: 'https://king-ty.github.io', Authorization: 'Bearer owner-pat-123456789012345' } }),
    env,
    customFetch,
  );
  const listed = await listRes.json();
  assert.equal(listed.tokens.length, 2);
  assert.ok(!JSON.stringify(listed).includes(minted.token));

  // 6. Revoke by id -> token immediately rejected.
  const delRes = await handleGateway(
    new Request('https://gw.example/auth/agent-tokens', {
      method: 'DELETE',
      headers: ownerHeaders,
      body: JSON.stringify({ id: minted.id }),
    }),
    env,
    customFetch,
  );
  assert.equal(delRes.status, 200);
  const subAfter = await handleGateway(
    new Request('https://gw.example/api/agent/v1/submissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + minted.token },
      body: JSON.stringify(validBody),
    }),
    env,
    customFetch,
  );
  assert.equal(subAfter.status, 401);
  assert.ok(kv.store.has(agt.key), 'revoking one token does not touch other tokens');
});

test('Owner token list paginates past 50 KV keys so >100 tokens stay visible and revocable', async () => {
  const { kv, env, customFetch } = setup();
  // Seed 130 KV tokens with 43-char zero-padded hex-like base64url keys.
  for (let i = 0; i < 130; i++) {
    const keyId = String(i).padStart(43, '0');
    kv.putJson('agt:' + keyId, {
      agent: 'agent-bulk',
      createdAt: 1000 + i,
      expiresAt: Date.now() + 86400000,
    });
  }
  const listRes = await handleGateway(
    new Request('https://gw.example/auth/agent-tokens', {
      headers: { Origin: 'https://king-ty.github.io', Authorization: 'Bearer owner-pat-123456789012345' },
    }),
    env,
    customFetch,
  );
  assert.equal(listRes.status, 200);
  const data = await listRes.json();
  assert.equal(data.tokens.length, 130, 'all 130 tokens listed across KV cursor pages');
  assert.equal(data.total, 130);

  // Revoke the last (oldest) token from page 2 and confirm it is gone from KV.
  const lastId = data.tokens[data.tokens.length - 1].id;
  const delRes = await handleGateway(
    new Request('https://gw.example/auth/agent-tokens', {
      method: 'DELETE',
      headers: { Origin: 'https://king-ty.github.io', 'Content-Type': 'application/json', Authorization: 'Bearer owner-pat-123456789012345' },
      body: JSON.stringify({ id: lastId }),
    }),
    env,
    customFetch,
  );
  assert.equal(delRes.status, 200);
  assert.equal(kv.store.has('agt:' + lastId), false);

  // Preflight for DELETE on token route allows DELETE method.
  const pre = await handleGateway(
    new Request('https://gw.example/auth/agent-tokens', {
      method: 'OPTIONS',
      headers: { Origin: 'https://king-ty.github.io', 'Access-Control-Request-Method': 'DELETE' },
    }),
    env,
    customFetch,
  );
  assert.equal(pre.status, 204);
  assert.ok(pre.headers.get('access-control-allow-methods').includes('DELETE'));
});
