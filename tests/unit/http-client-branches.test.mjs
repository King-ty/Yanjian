import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AsyncLimiter,
  assertSafeRelativePath,
  encPath,
  createHttpClient,
  createRateWindow,
  SHA40,
} from '../../lib/sync/http-client.ts';
import { SyncError } from '../../lib/sync/errors.ts';

test('AsyncLimiter enforces max concurrency, queues tasks and releases slot on failure', async () => {
  const limiter = new AsyncLimiter(2);
  let active = 0;
  let peak = 0;
  const order = [];
  const jobs = Array.from({ length: 6 }, (_, i) =>
    limiter.run(async () => {
      active++;
      peak = Math.max(peak, active);
      order.push('start-' + i);
      await new Promise((r) => setTimeout(r, i === 0 ? 20 : 5));
      active--;
      if (i === 1) throw new Error('task-1-fail');
      return i * 10;
    }),
  );
  const results = await Promise.allSettled(jobs);
  assert.equal(peak, 2);
  assert.equal(results[0].value, 0);
  assert.equal(results[1].status, 'rejected');
  assert.equal(results[5].value, 50);
  assert.equal(order.length, 6);
});

test('path helpers reject traversal and unsafe segments', () => {
  assert.equal(SHA40.test('a'.repeat(40)), true);
  assert.equal(SHA40.test('abc'), false);
  assert.equal(encPath('records/paper/a b#c.md'), 'records/paper/a%20b%23c.md');
  for (const bad of ['', '/lead', 'a\\b', 'a//b', 'a/./b', 'a/../b', 'a/']) {
    assert.throws(() => assertSafeRelativePath(bad), (e) => e instanceof SyncError && e.kind === 'blocked', bad);
  }
  assert.throws(() => assertSafeRelativePath('x'.repeat(501)));
  assert.doesNotThrow(() => assertSafeRelativePath('records/paper/Q1.md'));
});

test('createHttpClient maps rate limits, retries, auth, server errors and signals', async () => {
  const client = (responses) => {
    const seen = [];
    let idx = 0;
    const fetchImpl = async (url, init) => {
      seen.push({ url, init });
      const item = typeof responses === 'function' ? await responses(url, init) : responses[idx++];
      if (item instanceof Error) throw item;
      return item;
    };
    const request = createHttpClient({
      token: () => '  tok-123  ',
      fetchImpl,
      timeoutMs: 5000,
      concurrency: 2,
    });
    return { request, seen };
  };
  const json = (status, body, headers = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

  // Success + headers + default cache no-store and explicit no-cache.
  {
    const { request, seen } = client([new Response('ok', { status: 200 }), new Response('ok', { status: 200 })]);
    await request('https://api.github.com/x');
    await request('https://api.github.com/x?ref=1', { method: 'GET', raw: true, cache: 'no-cache' });
    assert.equal(seen[0].init.headers.get('Authorization'), 'Bearer tok-123');
    assert.equal(seen[0].init.headers.get('Accept'), 'application/vnd.github+json');
    assert.equal(seen[0].init.headers.get('User-Agent'), 'Yanjian-App', 'explicit non-empty User-Agent sent (required by GitHub from Cloudflare Workers where fetch has no default UA)');
    assert.equal(seen[1].init.headers.get('Accept'), 'application/vnd.github.raw+json');
    assert.equal(seen[1].init.cache, 'no-cache');
  }

  // Empty token -> unauthorized before calling fetch.
  {
    let called = false;
    const request = createHttpClient({
      token: '   ',
      fetchImpl: async () => { called = true; return new Response(''); },
      timeoutMs: 1000,
      concurrency: 1,
    });
    await assert.rejects(request('https://x/'), (e) => e instanceof SyncError && e.kind === 'unauthorized');
    assert.equal(called, false);
  }

  // 404 allow404 vs disallowed; 401 unauthorized; 500 retry; 422 blocked.
  {
    const { request } = client([
      new Response('no', { status: 404 }),
      new Response('no', { status: 404 }),
      json(401, { message: 'Bad credentials' }),
      json(500, { message: 'Internal' }),
      json(422, { message: 'Validation' }),
    ]);
    assert.equal((await request('https://x/a', {}, true)).status, 404);
    await assert.rejects(request('https://x/a'), (e) => e instanceof SyncError && e.status === 404 && e.kind === 'blocked');
    await assert.rejects(request('https://x/a'), (e) => e.kind === 'unauthorized' && e.status === 401);
    await assert.rejects(request('https://x/a'), (e) => e.kind === 'retry' && e.status === 500 && typeof e.retryAt === 'number');
    await assert.rejects(request('https://x/a'), (e) => e.kind === 'blocked' && e.status === 422);
  }

  // 429 with numeric retry-after seconds.
  {
    const before = Date.now();
    const { request } = client([json(429, {}, { 'retry-after': '3' })]);
    await assert.rejects(request('https://x/'), (e) => {
      assert.equal(e.kind, 'retry');
      assert.equal(e.status, 429);
      assert.equal(e.message, 'GitHub API 限流，请稍后重试');
      assert.ok(e.retryAt >= before + 3000 && e.retryAt <= Date.now() + 3100);
      return true;
    });
  }

  // 403 with remaining=0 and retry-after HTTP-date string.
  {
    const future = new Date(Date.now() + 8000).toUTCString();
    const { request } = client([
      json(403, {}, { 'x-ratelimit-remaining': '0' }),
      json(429, {}, { 'retry-after': future }),
      json(403, { message: 'secondary rate limit exceeded' }),
      new Response('not json body', { status: 403, headers: { 'content-type': 'text/plain' } }),
      json(403, { message: 'Resource not accessible by integration' }),
    ]);
    await assert.rejects(request('https://x/1'), (e) => e.kind === 'retry' && e.status === 403);
    await assert.rejects(request('https://x/2'), (e) => e.kind === 'retry' && e.retryAt > Date.now() + 4000);
    await assert.rejects(request('https://x/3'), (e) => e.kind === 'retry' && e.message === 'GitHub API 限流，请稍后重试', 'secondary rate limit via JSON message');
    await assert.rejects(request('https://x/4'), (e) => e.kind === 'blocked' && e.status === 403, 'plain text 403 non-JSON body -> permission denied');
    await assert.rejects(request('https://x/5'), (e) => e.kind === 'blocked' && /权限不足/.test(e.message));
  }

  // x-ratelimit-reset future epoch when retry-after invalid.
  {
    const reset = Math.ceil(Date.now() / 1000) + 120;
    const { request } = client([json(429, {}, { 'retry-after': 'not-a-date', 'x-ratelimit-reset': String(reset) })]);
    await assert.rejects(request('https://x/'), (e) => e.kind === 'retry' && Math.abs(e.retryAt - reset * 1000) < 1000);
  }

  // Network error and combined signal (init.signal + timeout -> AbortSignal.any).
  {
    const custom = new AbortController();
    const { request, seen } = client([
      new TypeError('socket hang up'),
      new Response('ok', { status: 200 }),
    ]);
    await assert.rejects(request('https://x/'), (e) => e.kind === 'retry' && e.status === 0);
    await request('https://x/2', { signal: custom.signal, method: 'POST', body: '{"a":1}' });
    assert.equal(seen[1].init.headers.get('Content-Type'), 'application/json');
    assert.ok(seen[1].init.signal && seen[1].init.signal !== custom.signal, 'combined AbortSignal used');
  }
});

test('limits stop queued downloads and are shared with a reopened workspace, not another branch', async () => {
  const storage = new Map();
  const prefs={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
  const first = createRateWindow(prefs,'one');
  let calls = 0;
  const client = window => createHttpClient({token:'sample',concurrency:1,timeoutMs:1000,
    rateWindow:window,fetchImpl: async()=>{
      calls++;
      return new Response('',{status:429,headers:{'Retry-After':'3600'}});
    }});
  const read=client(first);
  const pending = await Promise.allSettled([read('https://example.org/a'), read('https://example.org/b')]);
  assert.equal(calls,1);
  assert.equal(pending[1].reason.retryAt,pending[0].reason.retryAt);
  const restarted=createRateWindow(prefs,'one');
  assert.equal(restarted.until(),first.until());
  assert.ok(first.until()>Date.now()+3500000);
  restarted.defer(Date.now()+10000);
  assert.equal(first.until(),restarted.until());
  assert.equal(createRateWindow(prefs,'two').until(),0);
  await assert.rejects(client(restarted)('https://example.org/'),e=>e.status===429);
  assert.equal(calls,1);
  const throwing={getItem(){throw Error()},setItem(){throw Error()}};
  const memory=createRateWindow(throwing,'one');
  memory.defer(4444);
  assert.equal(memory.until(),4444);
});
