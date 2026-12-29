import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { invokeGateway } from '../../agents/gateway-client.mjs';
import { invoke, tools } from '../../agents/service.mjs';
import { safeError } from '../../agents/store.mjs';
import { handleGateway } from '../../gateway/worker.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { formatRecord } from '../../lib/domain/records.ts';
import { agentKvKey, buildAgentTokenRecord } from '../../scripts/agt-token.mjs';

test('gateway gives index reads a longer deadline without extending or retrying submissions', async (t) => {
  const deadlines = [];
  let current;
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    deadlines.push(ms);
    current = new AbortController();
    return current.signal;
  });
  const cfg = { base: 'https://example.org', token: 'synthetic' };
  let calls = 0;
  const slow = async (_, { signal }) => {
    calls++;
    assert.equal(signal, current.signal);
    current.abort();
    signal.throwIfAborted();
  };
  const readTimeout = /Gateway query timed out/;
  for (const command of ['list', 'get', 'search', 'relations', 'inbox', 'check']) {
    const input = command === 'get' || command === 'relations' ? { id: 'Q' } :
      command === 'search' ? { query: 'term' } : {};
    await assert.rejects(invokeGateway(command, input, cfg, slow), readTimeout);
  }
  await assert.rejects(invokeGateway('submit', {}, cfg, slow), /submission timed out.*same batch key/);
  await assert.rejects(invokeGateway('interests', {}, cfg, async () => {
    calls++;
    return { json: () => { current.abort(); throw new Error('invalid'); } };
  }), readTimeout);
  assert.equal(calls, 8);
  assert.deepEqual(deadlines, [...Array(6).fill(120000), 25000, 25000]);
});

function setupGateway() {
  const today = new Date().toISOString().slice(0, 10);
  const rec = {
    id: 'Q1', kind: 'question', title: 'Deep Research Question', topic: 'Agents', url: 'https://example.com/q',
    starred: false, updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'Full body of Q1',
  };
  const fake = createFakeGitHub({
    ownerRepo: 'o/data',
    initialFiles: {
      'records/question/Q1.md': formatRecord(rec),
      'data/desk.json': JSON.stringify({ version: 1, entries: [rec] }) + '\n',
      'data/state.json': JSON.stringify({ version: 1, order: ['Q1'] }) + '\n',
      'data/feedback.json': JSON.stringify({
        version: 1,
        items: [{ id: 'AUTO-2026-12-24-daily-0123456789abcdef', url: 'https://example.com/bad', title: 'Bad', topic: 'X', category: '论文', task: 'daily', key: 'url:https://example.com/bad', reason: '不相关', at: '2026-12-24T00:00:00.000Z' }],
      }) + '\n',
      'interests.md': '# Interests\n',
      [`inbox/${today}-daily.json`]: JSON.stringify({
        date: today, task: 'daily',
        items: [{ title: 'Today Paper', category: '论文', url: 'https://example.com/today1', topic: 'LLM', body: 'body' }],
      }) + '\n',
    },
  });
  const kvStore = new Map();
  const agtToken = randomBytes(32).toString('base64url');
  kvStore.set(agentKvKey(agtToken), JSON.stringify(buildAgentTokenRecord('mcp-agent', 30)));

  const env = {
    GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'cs', GITHUB_VAULT_TOKEN: 'vault-pat',
    OWNER_ID: '11111', DATA_REPO: 'o/data', DATA_BRANCH: 'main', AGT_KV: {
      async get(k, type) { const v = kvStore.get(k); return v && type === 'json' ? JSON.parse(v) : v ?? null; },
    },
  };
  const fetcher = (input, init) => handleGateway(
    new Request(typeof input === 'string' ? input : input.url, {
      method: init?.method || 'GET',
      headers: init?.headers || {},
      body: typeof init?.body === 'string' ? init.body : undefined,
    }),
    env,
    fake.fetch,
  );
  const cliEnv = {
    YANJIAN_GATEWAY_URL: 'https://gw.yanjian.test',
    YANJIAN_AGENT_TOKEN: agtToken,
  };
  return { agtToken, cliEnv, fake, fetcher, today };
}

test('CLI/MCP service in gateway mode calls all tools via HTTP with scoped agent token', async () => {
  const { agtToken, cliEnv, fake, fetcher, today } = setupGateway();
  const run = (cmd, input = {}) => invoke(cmd, input, cliEnv, fetcher);

  const interests = await run('interests');
  assert.equal(interests.markdown, '# Interests\n');

  const inbox = await run('inbox');
  assert.equal(inbox.date, today, 'gateway inbox defaults to today for multi-agent board');
  assert.equal(inbox.items.length, 1);

  const fb = await run('feedback', { query: '不相关' });
  assert.equal(fb.total, 1);

  const list = await run('list');
  assert.equal(list.total, 1);
  const search = await run('search', { query: 'Deep' });
  assert.equal(search.total, 1);
  const got = await run('get', { id: 'Q1' });
  assert.equal(got.body, 'Full body of Q1', 'get returns full record object');

  const chk = await run('check', { items: [{ url: 'https://example.com/today1', title: 'Today Paper' }] });
  assert.equal(chk.results[0].status, 'inbox');

  // Offline validate works even with gateway env (no network needed).
  const val = await invoke('validate', { date: today, task: 'agent-x', items: [{ title: 'T', category: '论文', url: 'https://example.com/v', topic: 'X', body: 'B' }] }, cliEnv, async () => { throw new Error('should not fetch'); });
  assert.equal(val.valid, true);

  // Submit gated by YANJIAN_ALLOW_SUBMIT, then posts to gateway with forced source from token.
  await assert.rejects(run('submit', { date: today, task: 'agent-mcp', items: [{ title: 'Sub', category: '论文', url: 'https://example.com/sub1', topic: 'A', body: 'B' }] }), /disabled/);

  const writeEnv = { ...cliEnv, YANJIAN_ALLOW_SUBMIT: '1' };
  const writeTools = tools(writeEnv);
  assert.ok(writeTools.some((t) => t.name === 'yanjian_submit'));
  assert.ok(!tools(cliEnv).some((t) => t.name === 'yanjian_submit'));

  const sub = await invoke('submit', { date: today, task: 'agent-mcp', items: [{ title: 'Sub', category: '论文', url: 'https://example.com/sub1', topic: 'A', body: 'B' }] }, writeEnv, fetcher);
  assert.equal(sub.status, 'created');
  assert.equal(sub.verified, true);
  const savedPath = Object.keys(fake.filesAtHead()).find((p) => p.includes('agent-mcp'));
  assert.equal(JSON.parse(fake.filesAtHead()[savedPath]).source, 'mcp-agent');

  // Bad token -> clean error, token NEVER leaked in safeError.
  const badEnv = { ...cliEnv, YANJIAN_AGENT_TOKEN: 'z'.repeat(43) };
  let errMsg = '';
  try {
    await invoke('inbox', {}, badEnv, fetcher);
  } catch (e) {
    errMsg = safeError(e);
  }
  assert.ok(errMsg.includes('Agent token'));
  assert.equal(errMsg.includes('z'.repeat(43)), false, 'error message must not leak token');
  assert.notEqual(agtToken, '');
});
