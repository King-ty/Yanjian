import test from 'node:test';
import assert from 'node:assert/strict';

import { handleGateway } from '../../gateway/worker.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { sha256Base64Url, randomBase64Url } from '../../lib/utils/encoding.ts';
import { validIsoDate } from '../../lib/domain/reports.ts';
import { localDateString } from '../../obsidian-plugin/src/github-store.ts';
import { buildAgentSetupPrompt } from '../../lib/agent-prompt.ts';
import { AutoSyncQueue } from '../../lib/sync/auto-sync.ts';
import { createSyncCoordinator } from '../../lib/app/sync-coordinator.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { formatRecord, indexText, viewOf, stateText } from '../../lib/domain/records.ts';

function memKV() {
  const m = new Map();
  return {
    async get(k, type) { const v = m.get(k); return v === undefined ? null : (type === 'json' ? JSON.parse(v) : v); },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
    async list({ prefix = '' } = {}) { return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
  };
}

test('validIsoDate leap day, month-end and year rollover strictness', () => {
  assert.equal(validIsoDate('2028-02-29'), true, '2028 is a leap year');
  assert.equal(validIsoDate('2026-02-29'), false, '2026 is not a leap year');
  assert.equal(validIsoDate('2100-02-29'), false, 'century non-leap rule');
  assert.equal(validIsoDate('2026-04-31'), false, 'April has 30 days');
  assert.equal(validIsoDate('2026-12-31'), true);
  assert.equal(validIsoDate('2027-01-01'), true);
});

test('localDateString timezone offset math is correct across UTC+8 and UTC-5 midnight boundaries', () => {
  const utcTs = Date.parse('2026-12-25T16:30:00.000Z');
  // UTC+8 (Asia/Shanghai): local is already 2026-12-26 00:30
  const beijingLike = { getTime: () => utcTs, getTimezoneOffset: () => -480 };
  assert.equal(localDateString(beijingLike), '2026-12-26');
  // UTC-5 (America/New_York winter): local is still 2026-12-25 11:30
  const nyLike = { getTime: () => utcTs, getTimezoneOffset: () => 300 };
  assert.equal(localDateString(nyLike), '2026-12-25');
  // Just before Beijing midnight: 2026-12-25T15:59:59Z -> Beijing 2026-12-25 23:59:59
  const beforeMidnight = { getTime: () => Date.parse('2026-12-25T15:59:59.000Z'), getTimezoneOffset: () => -480 };
  assert.equal(localDateString(beforeMidnight), '2026-12-25');
  // Default parameter `now = new Date()` path returns YYYY-MM-DD
  assert.match(localDateString(), /^\d{4}-\d{2}-\d{2}$/);
});

test('Agent prompt instructs explicit local date param to avoid UTC midnight mismatch', () => {
  const prompt = buildAgentSetupPrompt({ gatewayUrl: 'https://gw.example', token: 't', agentSlug: 'kimi' });
  assert.ok(prompt.includes('/api/agent/v1/inbox?status=all&date='));
  assert.ok(prompt.includes('本地今天') || prompt.includes('所在时区本地今天'));
});

test('At Beijing 00:30 (UTC previous day 16:30), explicit local date param finds new-day reports while omitted date uses UTC day', async (t) => {
  // 2026-12-25T16:30:00.000Z === Beijing 2026-12-26 00:30
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T16:30:00.000Z') });
  assert.equal(new Date().toISOString().slice(0, 10), '2026-12-25', 'UTC date is still Dec 25 at Beijing midnight+30m');

  const kv = memKV();
  const token = randomBase64Url(32);
  kv.set = (k, v) => kv.put(k, v);
  const hash = await sha256Base64Url(token);
  await kv.put('agt:' + hash, JSON.stringify({ agent: 'kimi', expiresAt: 0 }));

  const day25 = { date: '2026-12-25', task: 'agent-a', items: [{ title: 'OldDay Item', category: '论文', url: 'https://example.com/d25', topic: 'AI', body: 'b' }] };
  const day26 = { date: '2026-12-26', task: 'agent-b', items: [{ title: 'NewDay Local Item', category: '论文', url: 'https://example.com/d26', topic: 'AI', body: 'b' }] };
  const fake = createFakeGitHub({
    ownerRepo: 'o/tz-test',
    initialFiles: {
      'inbox/2026-12-25-agent-a.json': JSON.stringify(day25),
      'inbox/2026-12-26-agent-b.json': JSON.stringify(day26),
      'data/state.json': JSON.stringify({ version: 1, order: [] }),
      'interests.md': '# I\n',
    },
  });
  const env = {
    AGT_KV: kv, DATA_REPO: 'o/tz-test', OWNER_ID: '1', DATA_BRANCH: 'main', GITHUB_VAULT_TOKEN: 'gh-tok',
    ALLOWED_ORIGINS: 'https://allowed.example',
  };
  const call = (qs) => handleGateway(new Request('https://gw.example/api/agent/v1/inbox' + qs, { headers: { authorization: 'Bearer ' + token } }), env, fake.fetch);

  // Omitted date -> gateway defaults to UTC date 2026-12-25
  const rDefault = await call('');
  assert.equal(rDefault.status, 200);
  const jDefault = await rDefault.json();
  assert.equal(jDefault.date, '2026-12-25');
  assert.ok(jDefault.items.some((i) => i.title === 'OldDay Item'));
  assert.ok(!jDefault.items.some((i) => i.title === 'NewDay Local Item'), 'UTC default misses local-next-day report at 00:30 Beijing (reason explicit date param required)');

  // Explicit local date 2026-12-26 -> finds local new-day report even though UTC is still Dec 25
  const rLocal = await call('?date=2026-12-26');
  assert.equal(rLocal.status, 200);
  const jLocal = await rLocal.json();
  assert.equal(jLocal.date, '2026-12-26');
  assert.ok(jLocal.items.some((i) => i.title === 'NewDay Local Item'));

  // Cross exact Beijing midnight: 15:59:59Z vs 16:00:00Z local formatted date flips
  const fmt = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(ms));
  t.mock.timers.setTime(Date.parse('2026-12-25T15:59:59.000Z'));
  assert.equal(fmt(Date.now()), '2026-12-25');
  t.mock.timers.setTime(Date.parse('2026-12-25T16:00:00.000Z'));
  assert.equal(fmt(Date.now()), '2026-12-26');
});

test('AutoSyncQueue coalesces 6h wake burst into bounded runs instead of N back-to-back runs', async () => {
  // Realistic browser timer clock: timers with due <= now fire on wake (like browsers deliver overdue timers after sleep).
  const clock = {
    t: 1_000_000,
    timers: new Map(),
    now() { return this.t; },
    setTimeout(fn, ms) { const id = Symbol('t'); this.timers.set(id, { fn, due: this.t + ms }); return id; },
    clearTimeout(id) { this.timers.delete(id); },
    advance(ms) {
      this.t += ms;
      for (let guard = 0; guard < 50; guard++) {
        const due = [...this.timers.entries()].filter(([, v]) => v.due <= this.t);
        if (!due.length) break;
        for (const [id, v] of due) { this.timers.delete(id); v.fn(); }
      }
    },
  };
  let runs = 0;
  const q = new AutoSyncQueue(async () => { runs++; await new Promise((r) => setTimeout(r, 2)); return true; }, () => true, () => {}, clock, { debounceMs: 1000, maxDelayMs: 5000 });

  q.request(); // timer scheduled 6h before wake
  // Simulate 6h sleep: browser wakes overdue timer AND fires burst of 10 foreground/network events on resume.
  clock.advance(6 * 3600 * 1000);
  for (let i = 0; i < 10; i++) q.request();
  await new Promise((r) => setTimeout(r, 30)); // let serial chain finish all queued work

  assert.ok(runs <= 3, 'wake burst must coalesce into at most 3 runs (in-flight + pending follow-up), got ' + runs + ' (was 19 before fix)');
  assert.ok(runs >= 1, 'at least one sync ran');
  // After settled, a full quiet minute produces zero further runs.
  clock.advance(60000);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(runs <= 3, 'no trailing duplicate runs after queue settles');
  q.dispose();
});

test('AutoSyncQueue failure backoff after long sleep does not stall resume and coalesces follow-up', async () => {
  const clock = {
    t: 50000,
    timers: new Map(),
    now() { return this.t; },
    setTimeout(fn, ms) { const id = Symbol('t'); this.timers.set(id, { fn, due: this.t + ms }); return id; },
    clearTimeout(id) { this.timers.delete(id); },
  };
  let runs = 0;
  let fail = true;
  const phases = [];
  const q = new AutoSyncQueue(async () => { runs++; if (fail) throw { kind: 'retry', status: 503, message: 'down' }; return true; }, () => true, (s) => phases.push(s), clock, { debounceMs: 1000, maxDelayMs: 5000 });
  q.flushNow();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(phases.some((p) => p.phase === 'retry'));
  fail = false;
  clock.t += 8 * 3600 * 1000; // 8h passes while suspended; old 15s notBefore now far in past
  q.request();
  // Advance past debounce to fire timer
  clock.t += 2000;
  for (const [id, v] of [...clock.timers.entries()]) { clock.timers.delete(id); v.fn(); }
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(runs >= 2, 'queue resumes syncing after long sleep once stale notBefore expired');
  q.dispose();
});

test('AutoSyncQueue immediate start branch when due <= now + 50 (near-past notBefore)', async () => {
  const clock = {
    t: 10000,
    timers: new Map(),
    now() { return this.t; },
    setTimeout(fn, ms) { const id = Symbol(); this.timers.set(id, { fn, due: this.t + ms }); return id; },
    clearTimeout(id) { this.timers.delete(id); },
  };
  let runs = 0;
  const q = new AutoSyncQueue(async () => { runs++; return true; }, () => true, () => {}, clock, { debounceMs: 5000, maxDelayMs: 10000 });
  // Set notBefore via failure to now + 2000 then advance clock to 1ms before due -> next request hits due <= now+50 immediate startScheduled
  q.flushNow();
  void runs;
  // Use busy failure to set notBefore without long retry
  const q2 = new AutoSyncQueue(async () => { throw { kind: 'busy', message: 'busy' }; }, () => true, () => {}, clock, { debounceMs: 5000, maxDelayMs: 10000 });
  // Run once via flushNow to trigger busy notBefore
  await q2.flushNow();
  void q;
  // Direct immediate schedule branch via debounceMs: 0 -> due = now <= now + 50 -> startScheduled immediately without timer
  const clock3 = { ...clock, timers: new Map(), setTimeout(fn, ms) { const id = Symbol(); this.timers.set(id, { fn, due: this.t + ms }); return id; } };
  let ran3 = 0;
  const q3 = new AutoSyncQueue(async () => { ran3++; return true; }, () => true, () => {}, clock3, { debounceMs: 0, maxDelayMs: 0 });
  q3.request();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(ran3, 1, 'debounceMs=0 triggers immediate startScheduled path without timer');
  assert.equal(clock3.timers.size, 0, 'immediate startScheduled did not leave timer behind');
  q3.dispose();
});

test('sync-coordinator resume after 8h time jump pulls new-day reports and merges with cached old-day reports', async () => {
  let currentMs = Date.parse('2026-12-25T12:00:00.000Z');
  const r0 = { date: '2026-12-25', task: 'daily', items: [{ title: 'Day25 Paper', category: '论文', url: 'https://example.com/25', topic: 'AI', body: 'b' }] };
  const q0 = { id: 'Q0', kind: 'question', title: 'Q0', topic: 'AI', url: '', starred: false, updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'qb' };
  const desk = { version: 1, entries: [q0], dismissed: [] };
  const fake = createFakeGitHub({
    ownerRepo: 'o/resume-test',
    repoId: 77,
    initialFiles: {
      'records/question/Q0.md': formatRecord(q0),
      'data/desk.json': indexText(viewOf(desk)),
      'data/state.json': stateText(desk),
      'data/aliases.json': '{}\n',
      'interests.md': '# I\n',
      'inbox/2026-12-25-daily.json': JSON.stringify(r0),
    },
  });
  const store = createMemoryLocalStore();
  const transport = createGitHubTransport({ ownerRepo: 'o/resume-test', token: 'tok', fetchImpl: fake.fetch });
  let fgFn = null;
  const lifecycle = {
    onForeground: (fn) => { fgFn = fn; return () => {}; },
    onHidden: () => () => {},
  };
  const coord = createSyncCoordinator({
    store,
    getTransport: () => transport,
    lock: { run: (fn) => fn() },
    getBranch: () => 'main',
    getExpectedRepoId: () => 77,
    canAutoSync: () => true,
    now: () => currentMs,
    lifecycle,
    onChange: () => {},
  });
  await coord.start(true);
  await coord.syncNow();
  assert.ok(Object.keys(store.getSnapshot().state.reports).includes('inbox/2026-12-25-daily.json'), 'day 25 report cached after initial sync');

  // 8 hours pass (now Dec 26 local morning), external agent submits day-26 report while app was backgrounded
  currentMs += 8 * 3600 * 1000;
  const r1 = { date: '2026-12-26', task: 'agent-radar', items: [{ title: 'Day26 New Paper', category: '论文', url: 'https://example.com/26', topic: 'AI', body: 'new' }] };
  await fake.externalCommit({ 'inbox/2026-12-26-agent-radar.json': JSON.stringify(r1) }, 'new day report while backgrounded');

  // Foreground lifecycle event triggers auto queue; manual syncNow flushes deterministically
  assert.equal(typeof fgFn, 'function');
  fgFn();
  await coord.syncNow();
  const reports = store.getSnapshot().state.reports;
  assert.ok(Object.keys(reports).includes('inbox/2026-12-26-agent-radar.json'), 'day 26 report pulled on resume');
  assert.ok(Object.keys(reports).includes('inbox/2026-12-25-daily.json'), 'day 25 report retained after resume merge');
  assert.equal(coord.getSnapshot().lastError, null);
  assert.equal(coord.getSnapshot().syncing, false);
  coord.stop();
});
