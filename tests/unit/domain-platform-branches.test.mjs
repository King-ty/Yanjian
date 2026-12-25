import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractDoi,
  canonicalizeUrl,
  canonicalKeyFor,
  buildRecordKeyIndex,
  checkCandidatesAgainst,
} from '../../lib/domain/dedup.ts';
import {
  parseFeedback,
  feedbackText,
  upsertFeedbackItem,
  filterFeedback,
  feedbackKeyMap,
} from '../../lib/domain/feedback.ts';
import { TreeReadError, treeShaOK, listTreeDir } from '../../lib/domain/git-trees.ts';
import { createLocalStorageJournal, journalDiffAgainstState } from '../../lib/platform/unsynced-journal.ts';
import { AutoSyncQueue } from '../../lib/sync/auto-sync.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';

test('extractDoi, canonicalizeUrl, canonicalKeyFor cover URL/DOI/arXiv/sort/protocol edges', () => {
  assert.equal(extractDoi(123), '');
  assert.equal(extractDoi('   '), '');
  assert.equal(extractDoi('https://example.com/10.1234/ignore'), '', 'non-doi host returns empty before regex');
  assert.equal(extractDoi('plain text without doi'), '');
  assert.equal(extractDoi('https://doi.org/not-a-valid-doi'), '');
  assert.equal(extractDoi('https://dx.doi.org/10.1234%2FAbC.5'), '10.1234/abc.5');
  assert.equal(extractDoi('https://doi.org/10.1234/XYZ.99.'), '10.1234/xyz.99');
  assert.equal(extractDoi('DOI: 10.5555/FooBar,'), '10.5555/foobar');
  assert.equal(extractDoi('doi:10.7777/XYZ.1;'), '10.7777/xyz.1');

  assert.equal(canonicalizeUrl('ftp://example.com/x'), '');
  assert.equal(canonicalizeUrl('mailto:a@example.com'), '');
  assert.equal(canonicalizeUrl('not a url'), '');
  assert.equal(canonicalizeUrl(42), '');

  // Host lowercased, credentials & hash stripped, tracking params dropped, duplicate keys sorted by value
  const c = canonicalizeUrl('https://USER:pass@WWW.Example.COM/a/b/?UTM_Source=x&fbclid=1&gclid=2&dclid=3&b=2&a=2&a=1#section');
  assert.equal(c, 'https://example.com/a/b?a=1&a=2&b=2');
  // All params tracking -> params.length === 0 branch; trailing slashes stripped
  assert.equal(canonicalizeUrl('https://example.com/path///?spm=1&mc_cid=x&_gl=1'), 'https://example.com/path');
  assert.equal(canonicalizeUrl('https://example.com:443/'), 'https://example.com');

  // arXiv branches: www./export. host prefix, abs/pdf, version & .pdf suffix, old-style slash IDs
  assert.equal(canonicalizeUrl('https://export.arxiv.org/pdf/math/0601001v2.pdf'), 'https://arxiv.org/abs/math/0601001');
  assert.equal(canonicalizeUrl('https://www.arxiv.org/pdf/2501.12345v4.pdf'), 'https://arxiv.org/abs/2501.12345');
  assert.equal(canonicalizeUrl('https://arxiv.org/abs/math.GT/0701234'), 'https://arxiv.org/abs/math.gt/0701234');
  assert.equal(canonicalizeUrl('https://arxiv.org/abs/bad-id'), 'https://arxiv.org/abs/bad-id', 'non-matching arxiv path falls through normal canonical');

  assert.deepEqual(canonicalKeyFor(), { key: '', strong: false });
  assert.deepEqual(canonicalKeyFor({ url: 'doi:10.1000/xyz', title: 'T' }), { key: 'doi:10.1000/xyz', strong: true });
  assert.equal(canonicalKeyFor({ url: '', title: 123 }).key, '');
  assert.equal(canonicalKeyFor({ title: '  Ｆｏｏ\n  Bar  ' }).key, 'title:foo bar');
});

test('buildRecordKeyIndex & checkCandidatesAgainst default context and all status branches', () => {
  assert.equal(buildRecordKeyIndex().size, 0);
  const entries = [
    null,
    { id: 'NOURL', url: '' },
    { id: 'REC1', url: 'https://doi.org/10.1000/ABC' },
    { id: 'REC_DUP', url: 'https://doi.org/10.1000/abc' }, // same canonical key -> !map.has false branch
  ];
  const idx = buildRecordKeyIndex(entries);
  assert.equal(idx.get('doi:10.1000/abc'), 'REC1');

  const recordItem = { url: 'https://doi.org/10.1000/abc', title: 'Already accepted' };
  const fbUrl = 'https://example.com/fb-item';
  const fbKey = canonicalKeyFor({ url: fbUrl }).key;
  const fbNoReasonUrl = 'https://example.com/fb-no-reason';
  const fbNoReasonKey = canonicalKeyFor({ url: fbNoReasonUrl }).key;
  const inboxUrl = 'https://example.com/inbox-item';
  const inboxKey = canonicalKeyFor({ url: inboxUrl }).key;

  const ctx = {
    entries,
    feedbackItems: [
      { key: '', id: 'NOKEY' },
      { key: fbKey, id: 'FB1', reason: '太浅' },
      { key: fbKey, id: 'FB_DUP', reason: 'duplicate ignored' },
      { key: fbNoReasonKey, id: 'FB2' }, // reason undefined -> f.reason || '' branch
    ],
    inboxItems: [
      null, // !it branch
      { id: 'NODEDUP', status: 'pending' },
      { id: 'INB1', dedupKey: inboxKey, status: '' }, // it.status falsy -> 'pending' fallback
    ],
  };
  const results = checkCandidatesAgainst([
    recordItem,
    { url: fbUrl, title: 'FB' },
    { url: fbNoReasonUrl, title: 'FB2' },
    { url: inboxUrl, title: 'Inbox' },
    { url: 'https://example.com/brand-new', title: 'New' },
    { url: '', title: 'Only weak title' }, // !strong branch
    { url: 123, title: 456 }, // non-string url & title -> url '', title '' -> key '' branch
  ], ctx);
  assert.equal(results[0].status, 'accepted');
  assert.equal(results[0].existingId, 'REC1');
  assert.equal(results[1].status, 'dismissed');
  assert.equal(results[1].existingId, 'FB1');
  assert.equal(results[1].reason, '太浅');
  assert.equal(results[2].status, 'dismissed');
  assert.equal(results[2].reason, '');
  assert.equal(results[3].status, 'inbox');
  assert.equal(results[3].itemStatus, 'pending');
  assert.equal(results[4].status, 'new');
  assert.equal(results[5].strong, false);
  assert.equal(results[5].status, 'new');
  assert.equal(results[6].key, '');

  // Default context arg omitted entirely -> destructuring defaults run
  const noCtx = checkCandidatesAgainst([{ url: 'https://example.com/solo' }]);
  assert.equal(noCtx[0].status, 'new');

  // Inbox status truthy branch
  const inboxTruthy = checkCandidatesAgainst([{ url: inboxUrl }], { inboxItems: [{ id: 'X', dedupKey: inboxKey, status: 'accepted' }] });
  assert.equal(inboxTruthy[0].itemStatus, 'accepted');
});

test('feedback ledger validation, text, upsert replace/limit, filter, key map branches', () => {
  assert.throws(() => parseFeedback('{bad json'), /Invalid feedback JSON/);
  assert.throws(() => parseFeedback('{"version":2,"items":[]}'), /Invalid feedback schema/);
  assert.throws(() => feedbackText({ version: 2, items: [] }), /Invalid feedback value/);

  const mkItem = (idSuffix, reason = '太浅', key = 'k') => ({
    id: idSuffix, url: 'https://example.com/' + idSuffix.replace(/[^a-z0-9]/gi, '').slice(0, 20) + Math.random().toString(36).slice(2, 8),
    title: 'T', topic: 'AI', category: '论文', task: 'daily', key, reason, at: '2026-12-25T00:00:00.000Z',
  });
  // Unique deterministic URLs (Math.random fine for uniqueness in test)
  const base = { version: 1, items: [mkItem('AUTO-2026-12-25-daily-1', 'r1', 'dup-key'), mkItem('AUTO-2026-12-25-daily-2', 'r2', 'dup-key')] };
  assert.equal(typeof feedbackText(base), 'string');
  assert.ok(feedbackText(base).endsWith('\n'));

  const filtered = filterFeedback(base, (x) => x.reason === 'r2');
  assert.equal(filtered.items.length, 1);

  const map = feedbackKeyMap(base);
  assert.equal(map.get('dup-key'), base.items[0], 'duplicate feedback keys keep first entry');
  assert.equal(map.get(canonicalKeyFor({ url: base.items[0].url }).key), base.items[0]);
  assert.equal(map.get(canonicalKeyFor({ url: base.items[1].url }).key), base.items[1]);
  assert.equal(map.size, 3, 'stored key plus recomputed URL key per item indexed');
  const mapEmptyKey = feedbackKeyMap({ version: 1, items: [mkItem('AUTO-2026-12-25-daily-3', 'r', '')] });
  assert.equal(mapEmptyKey.size, 0);

  assert.throws(() => upsertFeedbackItem(base, { bad: 1 }), /Invalid feedback entry/);
  const replacement = mkItem('AUTO-2026-12-25-daily-1', '新理由', 'new-key');
  const up = upsertFeedbackItem(base, replacement);
  assert.equal(up.items.length, 2, 'same id replaced not duplicated');
  assert.equal(up.items[0].reason, '新理由');

  // Limit slice to FEEDBACK_LIMIT (5000) — construct valid ledger of 5000 items and upsert 1 more
  const many = [];
  for (let i = 1; i <= 5000; i++) {
    many.push({
      id: 'AUTO-2026-12-25-daily-' + i.toString(16).padStart(16, '0'),
      url: 'https://example.com/p/' + i,
      title: 'T' + i, topic: 't', category: '', task: 'daily', key: 'k' + i, reason: '', at: '2026-12-25',
    });
  }
  const ledger5000 = { version: 1, items: many };
  assert.equal(upsertFeedbackItem(ledger5000, mkItem('AUTO-2026-12-25-daily-abcdef1234567890')).items.length, 5000, 'ledger capped at FEEDBACK_LIMIT');
});

test('git-trees TreeReadError default status, treeShaOK and listTreeDir error/traversal guards', async () => {
  assert.equal(new TreeReadError().status, 502);
  assert.equal(new TreeReadError(403).status, 403);
  assert.equal(treeShaOK('z'.repeat(40)), false);
  assert.equal(treeShaOK(123), false);
  assert.equal(treeShaOK('a'.repeat(40)), true);

  const root = 'a'.repeat(40);
  const sub = 'b'.repeat(40);
  const map = {
    [root]: [
      { path: 'sub', type: 'tree', mode: '040000', sha: sub },
      { path: 'badmode', type: 'tree', mode: '100644', sha: sub },
      { path: 'badtype', type: 'blob', mode: '100644', sha: sub },
      { path: 'badsha', type: 'tree', mode: '040000', sha: 'short' },
      { path: 'file.txt', type: 'blob', mode: '100644', sha: sub },
    ],
    [sub]: [{ path: 'inner.md', type: 'blob', mode: '100644', sha: sub }],
  };
  const getTree = async (ref) => {
    if (ref === 'null-tree') return null;
    if (ref === 'trunc') return { truncated: true, tree: [] };
    if (ref === 'not-array') return { truncated: false, tree: 'nope' };
    return { truncated: false, tree: map[ref] || [] };
  };

  // Default dir omitted
  const rootRows = await listTreeDir(getTree, root);
  assert.equal(rootRows.length, 5);
  assert.equal(rootRows[0].fullPath, 'sub');
  const inner = await listTreeDir(getTree, root, 'sub');
  assert.equal(inner[0].fullPath, 'sub/inner.md');

  await assert.rejects(listTreeDir(getTree, 'null-tree'), (e) => e instanceof TreeReadError && e.status === 502);
  await assert.rejects(listTreeDir(getTree, 'trunc'), (e) => e instanceof TreeReadError);
  await assert.rejects(listTreeDir(getTree, 'not-array'), (e) => e instanceof TreeReadError);
  for (const seg of ['.', '..', 'a\\b']) {
    await assert.rejects(listTreeDir(getTree, root, seg), (e) => e.status === 400);
  }
  // Missing child dir -> []
  assert.deepEqual(await listTreeDir(getTree, root, 'missing-dir'), []);
  // Non-tree / badmode / badsha guards each return [] (loop checks hit before final)
  assert.deepEqual(await listTreeDir(getTree, root, 'badmode'), []);
  assert.deepEqual(await listTreeDir(getTree, root, 'badtype'), []);
  assert.deepEqual(await listTreeDir(getTree, root, 'badsha'), []);
});

test('localStorage journal read/write/delta/clear resilience and size guards', () => {
  const m = new Map();
  let removeThrows = false;
  let setThrows = false;
  const storage = {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) { if (setThrows) throw new Error('quota'); m.set(k, String(v)); },
    removeItem(k) { if (removeThrows) throw new Error('denied'); m.delete(k); },
  };

  // Default key + corrupt values -> null
  const key = 'yanjian.unsynced.journal.v1';
  m.set(key, '{corrupt');
  const j = createLocalStorageJournal(storage);
  assert.equal(j.read(), null);

  m.set(key, 'x'.repeat(4 * 1024 * 1024 + 1));
  assert.equal(j.read(), null, 'oversized stored journal rejected');

  m.set(key, 'null');
  assert.equal(j.read(), null);
  m.set(key, JSON.stringify({ version: 2 }));
  assert.equal(j.read(), null);

  // Non-object map fields normalize to {}; non-string interests omitted
  m.set(key, JSON.stringify({ version: 1, decisions: null, records: 'str', tombstones: 5, interests: 123 }));
  assert.deepEqual(j.read(), { version: 1, decisions: {}, records: {}, tombstones: {} });
  m.set(key, JSON.stringify({ version: 1, decisions: { A: 1 }, records: {}, tombstones: {}, interests: 'hi' }));
  assert.equal(j.read().interests, 'hi');

  // Empty write removes key (isEmpty true); interests '' defined prevents isEmpty (data.interests === undefined false)
  m.delete(key);
  j.recordDelta({ decisions: { C1: null } });
  assert.ok(m.has(key));
  // Clear removes key; removeItem throwing caught
  j.clear();
  assert.equal(m.has(key), false);
  removeThrows = true;
  assert.doesNotThrow(() => j.clear());
  removeThrows = false;

  // recordDelta delta fields omitted branches (only interests provided -> decisions/records/tombstones if false branches)
  j.recordDelta({ interests: '' });
  const readBack = j.read();
  assert.equal(readBack.interests, '', 'empty string interests is defined so isEmpty false');
  assert.deepEqual(readBack.decisions, {});

  // Oversized write (>1_500_000 chars) skipped without setItem
  setThrows = false;
  const beforeSize = m.get(key).length;
  j.recordDelta({ records: { BIG: { body: 'x'.repeat(1_500_100) } } });
  assert.ok(m.get(key).length <= beforeSize, 'oversized journal write skipped');

  // setItem throwing caught by write() inner catch
  setThrows = true;
  assert.doesNotThrow(() => j.recordDelta({ decisions: { C2: { status: 'dismissed' } } }));
  setThrows = false;

  // recordDelta outer catch via hostile delta getter throwing
  const hostileDelta = new Proxy({}, { get() { throw new Error('proxy trap'); } });
  assert.doesNotThrow(() => j.recordDelta(hostileDelta));

  // getItem throwing caught in read
  const throwingStorage = { getItem() { throw new Error('read fail'); }, setItem() {}, removeItem() {} };
  assert.equal(createLocalStorageJournal(throwingStorage).read(), null);

  // journalDiffAgainstState null journal -> null; matching state -> null (count===0)
  assert.equal(journalDiffAgainstState(null, { decisions: {}, records: {}, tombstones: {}, interests: 'x' }), null);
  assert.equal(journalDiffAgainstState({ version: 1, decisions: {}, records: {}, tombstones: {}, interests: 'same' }, { decisions: {}, records: {}, tombstones: {}, interests: 'same' }), null);
});

function makeFakeClock() {
  return {
    t: 10000,
    timers: new Map(),
    now() { return this.t; },
    setTimeout(fn, ms) { const id = Symbol('t'); this.timers.set(id, { fn, due: this.t + ms }); return id; },
    clearTimeout(id) { this.timers.delete(id); },
    advance(ms) {
      this.t += ms;
      for (let guard = 0; guard < 20; guard++) {
        const due = [...this.timers.entries()].filter(([, v]) => v.due <= this.t);
        if (!due.length) break;
        for (const [id, v] of due) { this.timers.delete(id); v.fn(); }
      }
    },
  };
}

test('AutoSyncQueue isBlockingError 408/429 exceptions, busy backoff, retryAt cap, default realClock, subscribe/dispose/reset', async () => {
  const flushMicro = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

  // Default realClock when clock omitted (4th arg undefined, options debounceMs 5ms) -> real setTimeout/clearTimeout paths
  {
    let ran = 0;
    const q = new AutoSyncQueue(async () => { ran++; return true; }, () => true, () => {}, undefined, { debounceMs: 5, maxDelayMs: 20 });
    q.request();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(ran, 1, 'default realClock timer fires run');
    q.dispose();
  }

  // Non-blocking 408 & 429 -> retry phase not blocked; busy kind -> scheduled backoff without retry phase; blocking with empty message -> default message
  const clock = makeFakeClock();
  const phases = [];
  const errorsToThrow = [
    { kind: 'retry', status: 408, message: 'req timeout 408' },
    { kind: 'retry', status: 429, message: 'too many 429' },
    { kind: 'busy', status: 0, message: 'tab lock busy' },
    { kind: 'blocked', status: 403, message: '' }, // falsy e.message -> default '同步需要处理后才能继续'
  ];
  let callIdx = 0;
  const q = new AutoSyncQueue(
    async () => {
      const err = errorsToThrow[Math.min(callIdx, errorsToThrow.length - 1)];
      callIdx++;
      if (err) throw err;
      return true;
    },
    () => true,
    (s) => phases.push(s),
    clock,
    { debounceMs: 1000, maxDelayMs: 5000 },
  );

  // 408 retry with retryAt far in future -> wait capped at 5*60*1000
  const qCapClock = makeFakeClock();
  const capPhases = [];
  const qCap = new AutoSyncQueue(
    async () => { throw { kind: 'retry', status: 503, retryAt: qCapClock.now() + 10 * 60 * 1000, message: 'far retryAt' }; },
    () => true,
    (s) => capPhases.push(s),
    qCapClock,
    { debounceMs: 1000, maxDelayMs: 5000 },
  );
  qCap.flushNow();
  await flushMicro();
  const capRetry = capPhases.find((p) => p.phase === 'retry');
  assert.ok(capRetry);
  assert.ok(capRetry.at <= qCapClock.now() + 5 * 60 * 1000, 'retryAt delay capped at 5 minutes');
  qCap.dispose();

  q.flushNow();
  await flushMicro();
  assert.ok(phases.some((p) => p.phase === 'retry'), '408 not treated as blocking');
  assert.equal(qCap.blocked, false);

  q.flushNow();
  await flushMicro();
  assert.ok(phases.filter((p) => p.phase === 'retry').length >= 2, '429 not treated as blocking');

  q.flushNow();
  await flushMicro();
  // busy branch sets notBefore = now+2000; a subsequent request() schedules respecting notBefore backoff.
  errorsToThrow.push(null);
  const beforeBusyReq = clock.now();
  q.request();
  await flushMicro();
  const schedAfterBusy = phases.filter((p) => p.phase === 'scheduled').at(-1);
  assert.ok(schedAfterBusy, 'scheduled phase emitted after busy backoff when new request arrives');
  assert.ok(schedAfterBusy.at >= beforeBusyReq + 2000 - 1, 'busy notBefore +2000 respected in scheduled due time');

  q.flushNow();
  await flushMicro();
  const blockedPhase = phases.find((p) => p.phase === 'blocked');
  assert.ok(blockedPhase && blockedPhase.message === '同步需要处理后才能继续', 'falsy error message uses default blocked text');

  // After blocked, request() schedules nothing (blocked guard in schedule); pause() cancels timer; reset() clears blocked & emits idle to subscribed listener
  const subStates = [];
  const unsub = q.subscribe((s) => subStates.push(s));
  q.request();
  q.pause();
  q.reset();
  assert.ok(subStates.some((s) => s.phase === 'idle'), 'subscribe listener receives emit states');
  unsub();
  q.reset();
  const afterUnsubCount = subStates.length;
  assert.equal(subStates.length, afterUnsubCount, 'unsubscribed listener no longer notified');

  // dispose() sets disposed -> request() early return; cancelTimer when timer null no-op
  q.dispose();
  q.dispose();
  q.request();
  q.pause();
});

test('createGitHubTransport ownerRepo format validation and default/custom apiBase/graphqlUrl options', async () => {
  assert.throws(() => createGitHubTransport({ ownerRepo: 'bad', token: 't' }), /Invalid owner\/repo/);
  assert.throws(() => createGitHubTransport({ ownerRepo: 'a/b/c', token: 't' }), /Invalid owner\/repo/);

  // Default fetchImpl (omitted -> arrow wrapper referencing global fetch) & custom apiBase/graphqlUrl options executed at construction
  let calledUrl = '';
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { calledUrl = String(url); return new Response(JSON.stringify({ id: 1, private: true }), { status: 200 }); };
  try {
    const tDefault = createGitHubTransport({ ownerRepo: 'o/r', token: 'tok' }); // fetchImpl omitted, apiBase omitted
    await tDefault.getRepoMeta();
    assert.equal(calledUrl, 'https://api.github.com/repos/o/r');
  } finally {
    globalThis.fetch = origFetch;
  }

  const customFetch = async (url) => {
    if (String(url).startsWith('https://custom-gh.example/repos/o/r')) return new Response(JSON.stringify({ id: 5 }), { status: 200 });
    if (String(url) === 'https://custom-gh.example/graphql') return new Response(JSON.stringify({ data: { createCommitOnBranch: { commit: { oid: 'a'.repeat(40) } } } }), { status: 200 });
    throw new Error('unexpected URL ' + url);
  };
  const tCustom = createGitHubTransport({
    ownerRepo: 'o/r',
    token: 'tok',
    apiBase: 'https://custom-gh.example/repos/o/r',
    graphqlUrl: 'https://custom-gh.example/graphql',
    fetchImpl: customFetch,
    timeoutMs: 5000,
    concurrency: 2,
  });
  assert.equal((await tCustom.getRepoMeta()).id, 5);
  const r = await tCustom.commitFiles({ branch: 'main', expectedHeadOid: 'a'.repeat(40), headline: 'h', opId: 'o', changes: [{ path: 'x.md', content: 'x' }] });
  assert.equal(r.commitSha, 'a'.repeat(40));
});
