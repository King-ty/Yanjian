import test from 'node:test';
import assert from 'node:assert/strict';

import { createBridgeClient, MobileBridgeError } from '../../lib/platform/mobile/bridge.ts';
import { createMobileCredentialStore } from '../../lib/platform/mobile/credentials.ts';
import { assertQaWriteAllowed, createQaGuardedFetch } from '../../lib/platform/mobile/qa-guard.ts';
import { createNativeFetch } from '../../lib/platform/mobile/http.ts';
import { createMobileOAuthRunner, expectedMobileCallbackUrl, MOBILE_CALLBACK_PREFIX } from '../../lib/platform/mobile/oauth.ts';
import { createConnectionConfigStore } from '../../lib/app/connection-config.ts';
import { createMobilePlatform } from '../../lib/platform/mobile/platform.ts';
import { bindQaConnection } from '../../lib/platform/mobile/qa-connection.ts';
import { exchangeOAuthCode, OAUTH_FLOW_KEY, startOAuthFlow } from '../../lib/app/oauth-flow.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    m,
  };
}

test('mobile QA keeps a verified branch on restart and uses it for the next OAuth connection', () => {
  const storage = memStorage();
  const store = createConnectionConfigStore(storage);
  const target = { ownerRepo: 'example-owner/sample-qa', branch: 'trial-safe', expectedRepoId: 1234567 };
  const current = bindQaConnection(storage, store, target);
  assert.deepEqual(store.getConnection(), target);
  const selected = { ...target, branch: 'trial-b' };
  store.setConnection(selected);
  assert.deepEqual(current(), selected);
  bindQaConnection(storage, store, target);
  assert.deepEqual(store.getConnection(), selected);
  const changed = { ...target, branch: 'new-run' };
  bindQaConnection(storage, store, changed);
  assert.deepEqual(store.getConnection(), changed);
});

test('mobile QA never borrows a branch from a different or unverified repository', () => {
  const storage = memStorage();
  const store = createConnectionConfigStore(storage);
  const target = { ownerRepo: 'team/sample', branch: 'trial', expectedRepoId: 97 };
  const current = bindQaConnection(storage, store, target);
  for (const other of [{ ownerRepo: 'team/other' }, { expectedRepoId: 98 }, { expectedRepoId: undefined }, { branch: 'a..b' }]) {
    store.setConnection({ ...target, branch: 'another', ...other });
    assert.deepEqual(current(), target);
    bindQaConnection(storage, store, target);
    assert.deepEqual(store.getConnection(), target);
  }
  assert.throws(() => bindQaConnection(storage, store, { ...target, branch: 'bad/name' }), /Invalid QA branch/);
  const locked = { ...storage, setItem() { throw Error('storage unavailable'); } };
  assert.throws(() => bindQaConnection(locked, createConnectionConfigStore(locked), { ...target, branch: 'another' }), /persist QA/);
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((r, j) => { resolve = r; reject = j; });
  return { promise, resolve, reject };
}

test('bridge client: resolves, rejects, ignores stray events, timeout, close, invalid args and postMessage throw', async () => {
  const listeners = new Set();
  let uuidSeq = 0;
  const sent = [];
  const timers = new Map();
  let timerId = 0;
  const cleared = [];
  const client = createBridgeClient({
    postMessage: (raw) => sent.push(JSON.parse(raw)),
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    randomUUID: () => 'id-' + (++uuidSeq),
    setTimer: (fn) => { const id = ++timerId; timers.set(id, fn); return id; },
    clearTimer: (id) => { cleared.push(id); timers.delete(id); },
    defaultTimeoutMs: 5000,
  });
  const emit = (detail) => { for (const fn of [...listeners]) fn(detail); };

  const p1 = client.call('appInfo', {});
  assert.equal(client.pendingCount(), 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].v, 1);
  assert.equal(sent[0].command, 'appInfo');
  emit(null);
  emit({ noId: 1 });
  emit({ id: 'unknown-late-id', ok: true, data: 1 });
  assert.equal(client.pendingCount(), 1);
  emit({ id: sent[0].id, ok: true, data: { platform: 'harmonyos' } });
  assert.deepEqual(await p1, { platform: 'harmonyos' });
  assert.equal(client.pendingCount(), 0);
  emit({ id: sent[0].id, ok: true, data: 'duplicate' }); // late duplicate ignored

  const p2 = client.call('credentials.remove', { slot: 'github' });
  const errP2 = assert.rejects(p2, (e) => e instanceof MobileBridgeError && e.code === 'user_denied' && e.message === 'nope');
  emit({ id: sent[1].id, ok: false, code: 'user_denied', message: 'nope' });
  await errP2;

  const p3 = client.call('openExternal', { url: 'https://example.com' });
  const errP3 = assert.rejects(p3, (e) => e.code === 'native_error' && e.message === 'Native bridge call failed');
  emit({ id: sent[2].id, ok: false, code: '', message: '' });
  await errP3;

  // Timeout branch + second fire of same timer callback (already deleted)
  const p4 = client.call('http.request', { url: 'https://api.github.com' }, { timeoutMs: 1234 });
  const errP4 = assert.rejects(p4, (e) => e.code === 'timeout');
  const activeTimers = [...timers.entries()];
  assert.equal(activeTimers.length, 1);
  assert.equal(activeTimers[0][1] !== undefined, true);
  const timerEntry = [...timers.entries()][0];
  timerEntry[1]();
  await errP4;
  assert.equal(client.pendingCount(), 0);
  timerEntry[1](); // !pending.delete(id) -> return branch

  // Invalid args & invalid command
  await assert.rejects(client.call('BadCommand', {}), (e) => e.code === 'invalid_args');
  await assert.rejects(client.call('appInfo', null), (e) => e.code === 'invalid_args');
  await assert.rejects(client.call('appInfo', []), (e) => e.code === 'invalid_args');

  // postMessage throwing synchronously
  const clientThrow = createBridgeClient({
    postMessage: () => { throw new Error('boom'); },
    subscribe: () => () => {},
  });
  await assert.rejects(clientThrow.call('appInfo'), (e) => e.code === 'bridge_unavailable' && e.message === 'boom');
  clientThrow.close();

  // close() rejects all pending and unsubscribes
  const pendingBeforeClose = client.call('appInfo', {});
  const errBeforeClose = assert.rejects(pendingBeforeClose, (e) => e.code === 'bridge_closed');
  client.close();
  client.close();
  await errBeforeClose;
  assert.equal(listeners.size, 0);
  assert.equal(client.pendingCount(), 0);
  await assert.rejects(client.call('appInfo'), (e) => e.code === 'bridge_closed');

  // Default postMessage timer fallback path without injected timers runs normally
  const l2 = new Set();
  const c2 = createBridgeClient({
    postMessage: (raw) => {
      const parsed = JSON.parse(raw);
      setTimeout(() => {
        for (const fn of [...l2]) fn({ id: parsed.id, ok: true, data: 42 });
      }, 1);
    },
    subscribe: (fn) => { l2.add(fn); return () => l2.delete(fn); },
  });
  assert.equal(await c2.call('appInfo', {}, { timeoutMs: 0 }), 42); // timeoutMs <=0 falls back to default
  c2.close();
});

test('mobile credentials: bootstrap validation, remembered vs session-only persistence and serial write queue', async () => {
  await assert.rejects(createMobileCredentialStore({ bridgeCall: async () => null }), (e) => e.code === 'storage_unavailable');
  await assert.rejects(createMobileCredentialStore({ bridgeCall: async () => ({ slots: [] }) }), (e) => e.code === 'storage_unavailable');

  let idc = 0;
  const calls = [];
  const gateFirstWrite = deferred();
  const creds = await createMobileCredentialStore({
    randomUUID: () => 'g-' + (++idc),
    bridgeCall: async (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === 'credentials.readAll') {
        return { slots: {
          github: { token: 'tokG', remembered: true, generation: 'g-init', expiresAt: 999 },
          zotero: { token: 'tokZ', remembered: false, generation: '' },
          obsidianVault: { bad: 1 },
        } };
      }
      if (cmd === 'credentials.write' && args.value.token === 'A') {
        await gateFirstWrite.promise;
      }
      if (cmd === 'credentials.write' && args.value.token === 'BAD_FAIL') throw new Error('disk full');
      return { ok: true };
    },
  });

  assert.deepEqual(creds.read('github'), { token: 'tokG', remembered: true, generation: 'g-init', expiresAt: 999 });
  assert.equal(creds.read('zotero').token, 'tokZ');
  assert.equal(creds.read('zotero').remembered, false);
  assert.equal(typeof creds.revision('zotero'), 'string');
  assert.equal(creds.revision('obsidianVault'), '');
  assert.equal(creds.read('obsidianVault').token, '');
  assert.equal(creds.isCurrent('obsidianVault', ''), false);

  const events = [];
  const unobs = creds.observe((slot) => events.push(slot));
  creds.save('github', { token: 'A', remembered: true, expiresAt: 555 });
  creds.save('github', { token: 'B', remembered: true });
  // B's native write must not have started while A is blocked on gate.
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(calls.filter((c) => c.cmd === 'credentials.write').length, 1);
  gateFirstWrite.resolve();
  await creds.flush();
  const writeTokens = calls.filter((c) => c.cmd === 'credentials.write').map((c) => c.args.value.token);
  assert.deepEqual(writeTokens, ['A', 'B'], 'writes strictly serialized in call order');
  assert.equal(creds.read('github').token, 'B');
  assert.ok(creds.isCurrent('github', creds.revision('github')));

  // Unremembered save keeps token in memory only and enqueues remove on native store
  calls.length = 0;
  creds.save('github', { token: 'SESSION_ONLY', remembered: false });
  assert.equal(creds.read('github').token, 'SESSION_ONLY');
  assert.equal(creds.read('github').remembered, false);
  await creds.flush();
  assert.equal(calls.some((c) => c.cmd === 'credentials.write'), false);
  assert.ok(calls.some((c) => c.cmd === 'credentials.remove'));

  // Failure on last write surfaces in flush; subsequent success clears lastError
  creds.save('github', { token: 'BAD_FAIL', remembered: true });
  await assert.rejects(creds.flush(), /disk full/);
  creds.save('github', { token: 'GOOD', remembered: true, expiresAt: 'not-a-number' });
  assert.equal(creds.read('github').expiresAt, undefined);
  await creds.flush();

  // clear + observe unsubscribe
  const beforeClearRev = creds.revision('github');
  creds.clear('github');
  assert.equal(creds.read('github').token, '');
  assert.notEqual(creds.revision('github'), beforeClearRev);
  assert.equal(creds.isCurrent('github', creds.revision('github')), false);
  assert.ok(events.includes('github'));
  unobs();
  const lenBefore = events.length;
  creds.save('zotero', { token: 'Z2', remembered: true });
  assert.equal(events.length, lenBefore, 'unsubscribed listener not called');
  await creds.flush();
});

test('QA write guard blocks every non-test-repo write shape and passes allowed ones', async () => {
  assert.throws(() => assertQaWriteAllowed('https://api.github.com/x', {}, 'bad-format'), /QA 写保护未配置/);
  assert.equal(assertQaWriteAllowed('https://api.github.com/x', { method: 'get' }, 'owner/qa'), undefined);
  assert.equal(assertQaWriteAllowed('https://api.github.com/x', { method: 'HEAD' }, 'owner/qa'), undefined);
  assert.equal(assertQaWriteAllowed({ url: 'https://api.github.com/x', method: 'GET' }, undefined, 'owner/qa'), undefined);
  assert.equal(assertQaWriteAllowed({ url: 'https://api.github.com/x', method: '' }, undefined, 'owner/qa'), undefined);
  assert.throws(() => assertQaWriteAllowed(null, { method: 'POST' }, 'owner/qa'), /非法请求 URL/);
  assert.throws(() => assertQaWriteAllowed({ url: 123 }, { method: 'POST' }, 'owner/qa'), /非法请求 URL/);

  // non-GET branches
  await assert.rejects((async () => assertQaWriteAllowed('not a url', { method: 'POST' }, 'owner/qa'))(), /非法请求 URL/);
  assert.throws(() => assertQaWriteAllowed('https://other.example/x', { method: 'POST' }, 'owner/qa'), /禁止向非 GitHub 主机/);
  // GraphQL cases
  const gqlOk = JSON.stringify({ variables: { input: { branch: { repositoryNameWithOwner: 'Owner/QA' } } } });
  assert.equal(assertQaWriteAllowed('https://api.github.com/graphql', { method: 'POST', body: gqlOk }, 'owner/qa'), undefined);
  assert.throws(() => assertQaWriteAllowed('https://api.github.com/graphql', { method: 'POST', body: JSON.stringify({ variables: { input: { branch: { repositoryNameWithOwner: 'owner/prod' } } } }) }, 'owner/qa'), /GraphQL 写目标不是测试仓库/);
  assert.throws(() => assertQaWriteAllowed('https://api.github.com/graphql', { method: 'POST', body: '{bad json' }, 'owner/qa'), /GraphQL 写目标/);
  assert.throws(() => assertQaWriteAllowed('https://api.github.com/graphql', { method: 'POST', body: 123 }, 'owner/qa'), /GraphQL 写目标/);
  assert.throws(() => assertQaWriteAllowed('https://api.github.com/graphql', { method: 'POST', body: '123' }, 'owner/qa'), /GraphQL 写目标/);
  // REST paths
  assert.equal(assertQaWriteAllowed('https://api.github.com/repos/owner/qa/contents/inbox/x.json', { method: 'PUT' }, 'owner/qa'), undefined);
  assert.throws(() => assertQaWriteAllowed('https://api.github.com/repos/owner/qa2/contents/x', { method: 'PUT' }, 'owner/qa'), /禁止写非测试仓库路径/);
  assert.throws(() => assertQaWriteAllowed('https://api.github.com/repos', { method: 'POST' }, 'owner/qa'), /禁止写非测试仓库路径/);

  let innerCalls = 0;
  const guarded = createQaGuardedFetch(async () => { innerCalls++; return new Response('{}', { status: 200 }); }, () => 'owner/qa');
  assert.equal((await guarded('https://api.github.com/repos/owner/qa')).status, 200);
  await assert.rejects(guarded('https://api.github.com/repos/owner/prod/x', { method: 'DELETE' }), /QA 写保护/);
  assert.equal(innerCalls, 1, 'blocked write never reached inner fetch');
});

test('native http fetch adapter: origins, headers, body and Response conversion edge cases', async () => {
  const bridgeCalls = [];
  const f = createNativeFetch({
    bridgeCall: async (cmd, args, opts) => {
      bridgeCalls.push({ cmd, args, opts });
      return {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'set-cookie': 'a=b', 'content-encoding': 'gzip', 'content-length': '99', 'x-ok': '1', 'x-num': 7 },
        bodyBase64: Buffer.from('{"ok":true}').toString('base64'),
      };
    },
    getAllowedOrigins: () => ['https://api.github.com', 'not a url origin', 'https://research-desk.yanjian-lab.workers.dev/'],
  });

  const r1 = await f('https://api.github.com/repos/a/b', { method: 'POST', headers: new Headers({ Authorization: 'Bearer t', Origin: 'https://evil', Host: 'evil' }), body: '{"x":1}' });
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), { ok: true });
  assert.equal(r1.headers.get('set-cookie'), null);
  assert.equal(r1.headers.get('content-encoding'), null);
  assert.equal(r1.headers.get('x-ok'), '1');
  const sentH = bridgeCalls[0].args.headers;
  assert.equal(sentH.authorization, 'Bearer t');
  assert.equal(sentH.origin, undefined);
  assert.equal(sentH.host, undefined);
  assert.equal(sentH['content-length'], undefined);
  assert.equal(bridgeCalls[0].args.body, '{"x":1}');
  assert.deepEqual(bridgeCalls[0].opts, { timeoutMs: 45_000 });

  // URL object input + array tuple headers
  await f(new URL('https://api.github.com/x'), { headers: [['X-Two', '2'], ['X-Dup', 'a'], ['X-Dup', 'b']] });
  // Request-like object input + plain headers with non-string value (filtered) + empty bodyBase64 + status 204
  const f204 = createNativeFetch({
    bridgeCall: async () => ({ status: 204, headers: {}, bodyBase64: '' }),
    getAllowedOrigins: () => ['https://api.zotero.org'],
  });
  const r204 = await f204({ url: 'https://api.zotero.org/users/1/items' }, { headers: { 'Zotero-API-Key': 'K', 'x-bad': 123 }, body: null });
  assert.equal(r204.status, 204);
  assert.equal(await r204.text(), '');

  // status <200 normalized to 502, bodyBase64 non-string
  const f150 = createNativeFetch({ bridgeCall: async () => ({ status: 150, bodyBase64: 99 }), getAllowedOrigins: () => ['https://api.github.com'] });
  assert.equal((await f150('https://api.github.com/')).status, 502);

  await assert.rejects(f('not a url'), (e) => e.code === 'invalid_args');
  await assert.rejects(f('https://evil.example/x'), (e) => e.code === 'blocked_host');
  await assert.rejects(f('https://user:pw@api.github.com/x'), (e) => e.code === 'invalid_args');
  await assert.rejects(f('https://api.github.com/x', { body: new Uint8Array([1]) }), (e) => e.code === 'invalid_args');

  const badResp = createNativeFetch({ bridgeCall: async () => 'not obj', getAllowedOrigins: () => ['https://api.github.com'] });
  await assert.rejects(badResp('https://api.github.com/'), (e) => e.code === 'network_failed');
});

test('exchangeOAuthCode covers validation matrix and clean success results', async () => {
  const goodFlow = { state: 'st1', codeVerifier: 'cv_' + 'a'.repeat(43), redirectUri: 'https://king-ty.github.io/Yanjian/auth/callback', remembered: false, gatewayUrl: 'https://gw.example', returnHash: '#library' };
  const mkStore = (val) => {
    const s = memStorage();
    if (val !== undefined) s.setItem(OAUTH_FLOW_KEY, typeof val === 'string' ? val : JSON.stringify(val));
    return s;
  };
  const okRes = { status: 200, body: { access_token: 'tok_valid_123456789', expires_in: 3600, ownerRepo: 'o/r', branch: 'main' } };
  const fetchOk = async () => okRes;

  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'http://[', storage: mkStore(goodFlow), fetchExchange: fetchOk }), /回调地址无效/);
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?error=' + 'x'.repeat(80), storage: mkStore(goodFlow), fetchExchange: fetchOk }), (e) => e.message.startsWith('GitHub 授权被取消或未通过（') && e.message.includes('x'.repeat(60)) && !e.message.includes('x'.repeat(61)));
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=a&code=b&state=st1', storage: mkStore(goodFlow), fetchExchange: fetchOk }), /回调参数不完整/);
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=&state=st1', storage: mkStore(goodFlow), fetchExchange: fetchOk }), /回调参数不完整/);
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=c1', storage: mkStore(goodFlow), fetchExchange: fetchOk }), /回调参数不完整/);
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=c1&state=st1', storage: mkStore(undefined), fetchExchange: fetchOk }), /未找到登录会话/);
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=c1&state=st1', storage: mkStore('{bad'), fetchExchange: fetchOk }), /登录会话数据损坏/);
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=c1&state=st1', storage: mkStore('null'), fetchExchange: fetchOk }), /登录 state 校验失败/);
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=c1&state=WRONG', storage: mkStore(goodFlow), fetchExchange: fetchOk }), /登录 state 校验失败/);
  for (const patch of [{ codeVerifier: '' }, { redirectUri: 123 }, { gatewayUrl: '' }, { redirectUri: 'not a url' }]) {
    const bad = { ...goodFlow, ...patch };
    await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=c1&state=st1', storage: mkStore(bad), fetchExchange: fetchOk }), /登录 state 校验失败|回调地址无效/);
  }

  // Origin / path mismatch with trailing slash tolerance on valid one
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://evil.example/Yanjian/auth/callback?code=c1&state=st1', storage: mkStore(goodFlow), fetchExchange: fetchOk }), /回调地址与发起时不一致/);
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Other/auth/callback?code=c1&state=st1', storage: mkStore(goodFlow), fetchExchange: fetchOk }), /回调地址与发起时不一致/);

  // Failure branches of exchange response
  for (const [status, body, re] of [
    [400, { error: 'denied_reason' }, /换取令牌失败：denied_reason/],
    [502, {}, /换取令牌失败：HTTP 502/],
    [500, null, /换取令牌失败：HTTP 500/],
    [200, { access_token: 123 }, /换取令牌失败：HTTP 200/],
    [200.5, { access_token: 'tok_valid_123' }, /换取令牌失败/],
  ]) {
    await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=c1&state=st1', storage: mkStore(goodFlow), fetchExchange: async () => ({ status, body }) }), re);
  }
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=c1&state=st1', storage: mkStore(goodFlow), fetchExchange: async () => ({ status: 200, body: { access_token: 'has space' } }) }), /返回的令牌格式异常/);
  await assert.rejects(exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=c1&state=st1', storage: mkStore(goodFlow), fetchExchange: async () => ({ status: 200, body: { access_token: 'a'.repeat(513) } }) }), /返回的令牌格式异常/);

  // Success trailing slash, remembered false, invalid returnHash fallback, optional omissions & no expiresIn
  const storeOk = mkStore(goodFlow);
  const res1 = await exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback/?code=c1&state=st1', storage: storeOk, fetchExchange: async (p) => {
    assert.equal(p.redirect_uri, goodFlow.redirectUri);
    return { status: 200, body: { access_token: 'tok_ok_1' } };
  } });
  assert.equal(res1.remembered, false);
  assert.equal(res1.returnHash, '#library');
  assert.equal(res1.branch, 'main');
  assert.equal(res1.expiresIn, undefined);
  assert.equal(res1.ownerRepo, undefined);
  assert.equal(storeOk.getItem(OAUTH_FLOW_KEY), null, 'flow key removed after exchange');

  // remember true & valid returnHash & expiresIn & ownerRepo when returnHash is custom invalid
  const storeOk2 = mkStore({ ...goodFlow, remembered: true, returnHash: 'javascript:bad' });
  const res2 = await exchangeOAuthCode({ callbackUrl: 'https://king-ty.github.io/Yanjian/auth/callback?code=c1&state=st1', storage: storeOk2, fetchExchange: async () => ({ status: 200, body: { access_token: 'tok_ok_2', expires_in: Number.NaN, ownerRepo: 'bad repo', branch: '' } }) });
  assert.equal(res2.remembered, true);
  assert.equal(res2.returnHash, '#inbox');
  assert.equal(res2.expiresIn, undefined);
  assert.equal(res2.ownerRepo, undefined);
  assert.equal(res2.branch, 'main');
});

test('mobile oauth runner with real startFlow, mocked bridge callbacks and edge failures', async () => {
  const session = memStorage();
  const store = memStorage();
  const gw = 'https://gw.example';
  const fetchImpl = async (url) => {
    assert.ok(String(url).includes('/auth/config'));
    return new Response(JSON.stringify({ clientId: 'Iv1.testclient' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const flushed = [];
  const applied = [];
  const navs = [];
  const bridgeCall = async (cmd, args, opts) => {
    if (cmd === 'oauth.authorize') {
      assert.deepEqual(opts, { timeoutMs: 300_000 });
      assert.ok(args.authorizeUrl.startsWith('https://github.com/login/oauth/authorize?'));
      const flow = JSON.parse(session.getItem(OAUTH_FLOW_KEY));
      return { callbackUrl: args.callbackUrlPrefix + '?code=CODE123&state=' + flow.state };
    }
    if (cmd === 'oauth.exchange') {
      assert.deepEqual(opts, { timeoutMs: 60_000 });
      assert.equal(args.code, 'CODE123');
      assert.equal(args.redirectUri, expectedMobileCallbackUrl());
      return { status: 200, body: { access_token: 'tok_from_oauth_123456', expires_in: 600, ownerRepo: 'owner/qa', branch: 'main' } };
    }
    throw new Error('unexpected command ' + cmd);
  };
  const runner = createMobileOAuthRunner({ bridgeCall, fetchImpl, flushCredentials: async () => { flushed.push(1); }, navigateHash: (h) => navs.push(h) });
  await runner({ gatewayUrl: gw, remembered: true, returnHash: '#inbox', sessionStorage: session, storage: store, applyResult: async (r) => { applied.push(r); } });
  assert.equal(applied.length, 1);
  assert.equal(applied[0].token, 'tok_from_oauth_123456');
  assert.equal(flushed.length, 1);
  assert.deepEqual(navs, ['#inbox']);

  // Without flushCredentials callback and custom startFlow returning without navigate -> throws
  const runnerNoNav = createMobileOAuthRunner({ bridgeCall, fetchImpl, startFlow: async () => {} });
  await assert.rejects(runnerNoNav({ gatewayUrl: gw, remembered: false, returnHash: '#inbox', sessionStorage: session, storage: store, applyResult: async () => {} }), /OAuth authorize URL missing/);

  // Bad oauth.authorize response
  const runnerBadAuth = createMobileOAuthRunner({
    bridgeCall: async (cmd) => (cmd === 'oauth.authorize' ? { callbackUrl: '' } : { status: 200, body: {} }),
    fetchImpl,
  });
  await assert.rejects(runnerBadAuth({ gatewayUrl: gw, remembered: true, returnHash: '#inbox', sessionStorage: session, storage: store, applyResult: async () => {} }), /OAuth bridge returned invalid callback/);

  // Bad oauth.exchange response
  const runnerBadEx = createMobileOAuthRunner({
    bridgeCall: async (cmd, args) => {
      if (cmd === 'oauth.authorize') {
        const flow = JSON.parse(session.getItem(OAUTH_FLOW_KEY));
        return { callbackUrl: MOBILE_CALLBACK_PREFIX + '?code=C1&state=' + flow.state };
      }
      return { wrong: true };
    },
    fetchImpl,
  });
  await assert.rejects(runnerBadEx({ gatewayUrl: gw, remembered: true, returnHash: '#inbox', sessionStorage: session, storage: store, applyResult: async () => {} }), /Malformed oauth.exchange response/);
});

test('mobile backup waits for the native result and distinguishes cancellation from errors', async () => {
  let finish;
  let calls = 0;
  const { platform } = await createMobilePlatform({
    workspace: createMemoryLocalStore(), storage: memStorage(),
    async bridgeCall(cmd) {
      if (cmd === 'credentials.readAll') return { slots: {} };
      assert.equal(cmd, 'exportText');
      calls++;
      return new Promise((resolve, reject) => { finish = { resolve, reject }; });
    },
  });
  const download = (contents = '{}') => platform.downloadFile('demo.json', contents);
  const writing = download();
  assert.ok(writing instanceof Promise);
  finish.reject(new MobileBridgeError('storage_unavailable', 'write failed'));
  await assert.rejects(writing, { code: 'storage_unavailable' });
  const cancelled = download();
  finish.reject(new MobileBridgeError('cancelled', 'cancelled'));
  await cancelled;
  const ok = download('x'.repeat(5 * 1024 * 1024));
  finish.resolve({ ok: true });
  await ok;
  await assert.rejects(download('x'.repeat(128 * 1024 * 1024 + 1)), /too large/);
  assert.equal(calls, 3);
});

test('createMobilePlatform: kind mobile, syncLock serialization, openExternal scheme filter, downloadFile and QA fetch integration', async () => {
  const calls = [];
  const bridgeCall = async (cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === 'credentials.readAll') return { slots: {} };
    if (cmd === 'http.request') return { status: 200, bodyBase64: '', headers: {} };
    return { ok: true };
  };
  const storage = memStorage();
  storage.setItem('yanjian.gateway.url.v1', gwCustom());
  const { platform, flushCredentials } = await createMobilePlatform({
    workspace: createMemoryLocalStore(),
    bridgeCall,
    storage,
    qaAllowedRepo: 'owner/qa-mobile',
  });
  assert.equal(platform.kind, 'mobile');
  assert.equal(platform.now() <= Date.now(), true);

  // syncLock executes sequentially even on failure
  const order = [];
  await Promise.all([
    platform.syncLock.run(async () => { order.push(1); await new Promise((r) => setTimeout(r, 10)); order.push(2); }),
    platform.syncLock.run(async () => { order.push(3); throw new Error('inside lock'); }).catch(() => {}),
  ]);
  assert.deepEqual(order, [1, 2, 3]);

  platform.openExternal('javascript:alert(1)');
  platform.openExternal('not a url');
  platform.openExternal('zotero://select/library/items/ABCD1234');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(calls.filter((c) => c.cmd === 'openExternal').length, 1);

  await platform.downloadFile('../../../bad name.json', '{"a":1}');
  await platform.downloadFile('', 'x');
  await new Promise((r) => setTimeout(r, 5));
  const exp = calls.filter((c) => c.cmd === 'exportText');
  assert.equal(exp.length, 2);
  assert.ok(!exp[0].args.filename.includes('/'));
  assert.equal(exp[1].args.filename, 'yanjian-export.json');

  // QA guard wired into platform.fetch (write to non-QA host blocked before bridge)
  await assert.rejects(platform.fetch('https://api.github.com/repos/other/repo/contents/x', { method: 'PUT' }), /QA 写保护/);
  const gw = 'https://gateway.example.com';
  await assert.rejects(platform.fetch(gw + '/api/agent/v1/submissions', { method: 'POST' }), /QA 写保护/);
  await assert.rejects(platform.fetch(gwCustom() + '/auth/config'), /Host not allowed/);
  createConnectionConfigStore(storage).setGatewayUrl(gwCustom());
  const res = await platform.fetch(gwCustom() + '/auth/config');
  assert.equal(res.status, 200);
  await flushCredentials();

  // Without qaAllowedRepo (normal production mobile platform)
  const prodP = await createMobilePlatform({ workspace: createMemoryLocalStore(), bridgeCall, storage: memStorage() });
  await assert.rejects(prodP.platform.fetch(gw + '/auth/config', { method: 'POST', body: '{}' }), /Host not allowed/);
  createConnectionConfigStore(storage).setGatewayUrl('');
  await assert.rejects(platform.fetch(gwCustom() + '/auth/config'), /Host not allowed/);
  assert.equal(calls.filter(c => c.cmd === 'http.request').length, 1);
});

function gwCustom() { return 'https://custom-gw.example.com'; }

test('share-submit pure builders: URL extraction, sanitization, schema-valid candidate output', async () => {
  const { extractSharedUrls, buildShareCandidate, makeShareBatch } = await import('../../lib/app/share-submit.ts');
  const { validateReport } = await import('../../lib/domain/reports.ts');
  assert.deepEqual(extractSharedUrls(null), []);
  assert.deepEqual(extractSharedUrls({ urls: 'not-array', texts: [] }), []);
  const ex = extractSharedUrls({ urls: ['https://example.com/a.', 'not-url', 'https://example.com/a', 42], texts: ['看看这个 https://arxiv.org/abs/2612.12345v2，谢谢', 'https://example.com/a,'] });
  assert.deepEqual(ex, ['https://example.com/a', 'https://arxiv.org/abs/2612.12345v2']);
  assert.equal(extractSharedUrls({ urls: Array.from({ length: 12 }, (_, i) => 'https://example.com/' + i) }).length, 8);

  const batch = makeShareBatch();
  assert.match(batch, /^s[a-f0-9]{6}$/);
  const built = buildShareCandidate('https://example.com/item.', '第一行标题\n详细说明', { now: new Date('2026-12-26T08:00:00.000Z'), batch: 'fixed1' });
  assert.equal(built.path, 'inbox/2026/12/26/agent-share-fixed1.json');
  assert.equal(validateReport(JSON.parse(built.text), built.path), true);
  const parsed = JSON.parse(built.text);
  assert.equal(parsed.source, 'share');
  assert.equal(parsed.items[0].title, '第一行标题');

  const bDefault = buildShareCandidate('https://example.com/no-note');
  assert.equal(bDefault.path.startsWith('inbox/'), true);
  assert.throws(() => buildShareCandidate('http://insecure.example/x'), /https:\/\//);
  assert.throws(() => buildShareCandidate('   '), /https:\/\//);
});

test('AppFacade share methods cover missing runner and injected runner branches', async () => {
  const { facade } = await (async () => {
    const { createAppFacade } = await import('../../lib/app/app-facade.ts');
    const { createMemoryLocalStore } = await import('../../lib/platform/memory-store.ts');
    const { createCredentialStore } = await import('../../lib/platform/credentials.ts');
    const st = memStorage();
    return { facade: createAppFacade({
      platform: { kind: 'mobile', workspace: createMemoryLocalStore(), credentials: createCredentialStore({ local: st, session: st }), fetch: async () => new Response('{}'), openExternal: () => {}, downloadFile: () => {}, syncLock: { run: (w) => w() }, now: () => Date.now() },
      storage: st,
    }) };
  })();
  assert.equal(facade.supportsShareInbox, false);
  assert.deepEqual(await facade.consumeSharedUrls(), []);
  await assert.rejects(facade.submitSharedUrl('https://example.com/x'), /不支持链接投递/);

  const { createAppFacade } = await import('../../lib/app/app-facade.ts');
  const { createMemoryLocalStore } = await import('../../lib/platform/memory-store.ts');
  const { createCredentialStore } = await import('../../lib/platform/credentials.ts');
  const st = memStorage();
  const got = [];
  const facade2 = createAppFacade({
    platform: { kind: 'mobile', workspace: createMemoryLocalStore(), credentials: createCredentialStore({ local: st, session: st }), fetch: async () => new Response('{}'), openExternal: () => {}, downloadFile: () => {}, syncLock: { run: (w) => w() }, now: () => Date.now() },
    storage: st,
    shareSubmitRunner: async (url, note) => { got.push([url, note]); },
    consumeSharedRunner: async () => ['https://example.com/s1'],
  });
  assert.equal(facade2.supportsShareInbox, true);
  await facade2.submitSharedUrl('https://example.com/ok', '备注');
  assert.deepEqual(got, [['https://example.com/ok', '备注']]);
  assert.deepEqual(await facade2.consumeSharedUrls(), ['https://example.com/s1']);
});

test('shared links verify a pinned private repository and current workspace before publishing a dated report', async () => {
  const { createShareSubmitRunner } = await import('../../lib/app/share-submit.ts');
  const { createFakeGitHub } = await import('../helpers/fake-github.mjs');
  for (const mode of ['public','mismatch','unpinned','switch','ok']) {
    const repo = createFakeGitHub({privateRepo:mode!=='public'});
    const conn={ownerRepo:'owner/research-desk',branch:'main',expectedRepoId:mode==='unpinned'?undefined:mode==='mismatch'?789:123456};
    const submit=createShareSubmitRunner({
      connection:()=>({...conn}), token:()=> 'sample', fetchImpl:async (...args)=>{
        const response=await repo.fetch(...args);
        if (mode==='switch') conn.branch='other';
        return response;
      }
    });
    if (mode==='ok') {
      await submit('https://example.com/research', 'note');
      const paths=Object.keys(repo.filesAtHead());
      assert.equal(paths.length,1);
      assert.match(paths[0],/^inbox\/\d{4}\/\d{2}\/\d{2}\/agent-share-[a-z0-9]+\.json$/);
      assert.equal(JSON.parse(repo.readFileAtHead(paths[0])).items[0].body,'note');
    } else {
      await assert.rejects(submit('https://example.com/research'),/私有仓库|仓库数字|工作区|配置|连接/);
      assert.equal(repo.commitCount(),1);
      assert.equal(repo.requestLog.some(req=>req.method==='POST'),false);
    }
  }
});
