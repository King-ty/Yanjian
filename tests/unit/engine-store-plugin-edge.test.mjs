import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

import { SyncEngine } from '../../lib/sync/engine.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import {
  SyncError,
  HeadMovedError,
  AmbiguousCommitError,
} from '../../lib/sync/errors.ts';
import { LockBusyError, createNavigatorLock } from '../../lib/platform/locks.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createActions } from '../../lib/usecases.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { createObsidianStore } from '../../obsidian-plugin/src/github-store.ts';
import { formatRecord, indexText, viewOf, stateText } from '../../lib/domain/records.ts';
import { createBrowserCredentialStore } from '../../lib/platform/browser-credentials.ts';
import { createWebPlatform, getPlatform, setPlatformForTests } from '../../lib/platform/index.ts';
import { watchWebAppUpdates } from '../../lib/platform/web-updates.ts';

const mkRec = (id, over = {}) => ({
  id, kind: 'note', title: 'T ' + id, topic: 't', url: 'https://example.com/' + id,
  starred: false, updatedAt: '2026-12-24T10:00:00.000Z', links: [], body: 'body', ...over,
});

function seedFiles() {
  const r1 = mkRec('R1');
  const desk = { version: 1, entries: [r1], dismissed: [] };
  return {
    'records/note/R1.md': formatRecord(r1),
    'data/desk.json': indexText(viewOf(desk)),
    'data/state.json': stateText(desk),
    'data/aliases.json': '{}\n',
    'interests.md': '# Interests\n',
  };
}

function makeEngine(fake, overrides = {}) {
  const store = overrides.store || createMemoryLocalStore();
  const realT = createGitHubTransport({ ownerRepo: fake.ownerRepo, token: 'tok', fetchImpl: fake.fetch });
  const transport = { ...realT };
  if (overrides.transportPatch) Object.assign(transport, overrides.transportPatch(transport, realT));
  const engine = new SyncEngine({
    store,
    getTransport: overrides.getTransport || (() => transport),
    lock: overrides.lock || { run: (fn) => fn() },
    branch: overrides.branch ?? 'main',
    ...(overrides.expectedRepoId !== undefined ? { expectedRepoId: overrides.expectedRepoId } : {}),
    now: overrides.now || (() => 1767000000000),
    sleep: overrides.sleep || (async () => {}),
    deviceId: 'eng-edge',
    ...(overrides.onAfterCommit ? { onAfterCommit: overrides.onAfterCommit } : {}),
  });
  return { engine, store, transport, realT };
}

test('SyncEngine lock busy mapping, inflight promise dedup and branch function form', async () => {
  const fake = createFakeGitHub({ initialFiles: seedFiles() });
  // LockBusyError -> SyncError kind busy
  const lockBusy = { run: async () => { throw new LockBusyError(); } };
  const e1 = makeEngine(fake, { lock: lockBusy });
  await assert.rejects(e1.engine.sync(), (e) => e instanceof SyncError && e.kind === 'busy' && e.message === '另一个标签页正在同步');

  // Non LockBusy error rethrown unchanged
  const lockOther = { run: async () => { throw new Error('custom lock failure'); } };
  const e2 = makeEngine(fake, { lock: lockOther });
  await assert.rejects(e2.engine.sync(), (e) => e.message === 'custom lock failure' && !(e instanceof SyncError));

  // inflight dedup: two concurrent sync() calls return identical promise object
  const e3 = makeEngine(fake, { branch: () => 'main' }); // branch function form
  const p1 = e3.engine.sync();
  const p2 = e3.engine.sync();
  assert.equal(p1, p2, 'concurrent sync() returns the exact same inflight promise');
  await p1;
  const p3 = e3.engine.sync();
  assert.notEqual(p3, p1, 'after completion inflight cleared and new promise created');
  await p3;

  // getTransport null -> unauthorized 401
  const e4 = makeEngine(fake, { getTransport: () => null });
  await assert.rejects(e4.engine.sync(), (e) => e.kind === 'unauthorized' && e.status === 401);
});

test('SyncEngine checkRepoOnce safety branches and cache skip', async () => {
  const fake = createFakeGitHub({ initialFiles: seedFiles() });
  const realMeta = { id: 123456, private: true, full_name: fake.ownerRepo, default_branch: 'main', archived: false };

  async function runCheck(meta, expectedRepoId, transportOwner) {
    const cache = { checked: false };
    let metaCalls = 0;
    const { engine, transport } = makeEngine(fake, { expectedRepoId });
    transport.getRepoMeta = async () => { metaCalls++; return { ...meta }; };
    if (transportOwner) Object.defineProperty(transport, 'ownerRepo', { value: transportOwner, configurable: true });
    await engine.checkRepoOnce(transport, cache);
    await engine.checkRepoOnce(transport, cache); // second call hits cache.checked return
    return metaCalls;
  }

  assert.equal(await runCheck({ ...realMeta, private: true, archived: false }, undefined, null), 1, 'checked once and cached on second call');

  await assert.rejects(runCheck({ ...realMeta, archived: true }, undefined, null), (e) => e.status === 403 && /未归档/.test(e.message));
  await assert.rejects(runCheck({ ...realMeta, private: false }, undefined, null), (e) => e.status === 403);
  await assert.rejects(runCheck({ ...realMeta, full_name: 'other/owner' }, undefined, null), (e) => e.status === 403 && /名称与连接配置不一致/.test(e.message));
  await assert.rejects(runCheck(realMeta, 999999, null), (e) => e.status === 403 && /数字 ID/.test(e.message));

  // Function expectedRepoId matching & case-insensitive full_name match passes; function mismatching rejects
  const matchCalls = await runCheck({ ...realMeta, full_name: fake.ownerRepo.toUpperCase() }, () => realMeta.id, null);
  assert.equal(matchCalls, 1);
  await assert.rejects(runCheck(realMeta, () => 77777, null), (e) => e.status === 403 && /数字 ID/.test(e.message));
  // Number expectedRepoId matching passes
  assert.equal(await runCheck(realMeta, realMeta.id, null), 1);
});

test('SyncEngine verifyUnverifiedOps found/missing & next.length unchanged branches', async () => {
  const fake = createFakeGitHub({ initialFiles: seedFiles() });
  // All ops missing -> remaining length === ops length -> updateMeta for unverifiedOps skipped (next.length === ops.length false branch)
  const storeA = createMemoryLocalStore({ meta: { dirtySince: null, unverifiedOps: ['op-m1', 'op-m2'], notBefore: 0, autoBlocked: null } });
  const tA = { findCommitByOpId: async () => null };
  const eA = makeEngine(fake, { store: storeA, branch: () => 'main' });
  // Call verifyUnverifiedOps directly with stub transport
  await eA.engine.verifyUnverifiedOps({ findCommitByOpId: tA.findCommitByOpId });
  assert.deepEqual(eA.store.getSnapshot().meta.unverifiedOps, ['op-m1', 'op-m2']);

  // Mixed found & missing -> next filters out found, updates meta
  const storeB = createMemoryLocalStore({ meta: { dirtySince: null, unverifiedOps: ['op-found', 'op-missing'], notBefore: 0, autoBlocked: null } });
  const eB = makeEngine(fake, { store: storeB });
  await eB.engine.verifyUnverifiedOps({ findCommitByOpId: async (_b, op) => (op === 'op-found' ? 'a'.repeat(40) : null) });
  assert.deepEqual(eB.store.getSnapshot().meta.unverifiedOps, ['op-missing']);
  void tA;
});

test('SyncEngine onAfterCommit swallow, AmbiguousCommitError unverifiedOps tracking (add & already present), HeadMoved retry & exhaustion', async () => {
  // onAfterCommit throws -> swallowed, sync succeeds
  {
    const fake = createFakeGitHub({ initialFiles: seedFiles() });
    const { engine, store } = makeEngine(fake, { onAfterCommit: async () => { throw new Error('external callback failed'); } });
    await createActions({ store }).saveRecord(mkRec('LOCAL1', { title: 'New local record' }));
    const out = await engine.sync();
    assert.equal(out.status, 'synced');
    assert.ok(fake.filesAtHead()['records/note/LOCAL1.md'], 'commit landed despite onAfterCommit throw');
  }

  // AmbiguousCommitError: first adds to unverifiedOps; second with same opId already present skips duplicate add
  {
    const fake = createFakeGitHub({ initialFiles: seedFiles() });
    const { engine, store, transport } = makeEngine(fake, { now: () => 1000000 });
    await createActions({ store }).saveRecord(mkRec('AMB1'));
    const fixedOpId = 'constant-ambig-op';
    transport.commitFiles = async () => { throw new AmbiguousCommitError(fixedOpId, 'h1'); };
    await assert.rejects(engine.sync({ maxAttempts: 3 }), (e) => e instanceof SyncError && e.kind === 'retry' && e.retryAt === 1000000 + 8000 && /待核实/.test(e.message));
    assert.deepEqual(store.getSnapshot().meta.unverifiedOps, [fixedOpId]);

    // Keep commitFiles throwing same opId AmbiguousCommitError on 2nd run -> prevOps.includes(err.opId) true branch
    await assert.rejects(engine.sync({ maxAttempts: 3 }), (e) => e.kind === 'retry');
    assert.deepEqual(store.getSnapshot().meta.unverifiedOps.filter((x) => x === fixedOpId), [fixedOpId], 'no duplicate opId appended');
  }

  // HeadMovedError retry once then success, and persistent HeadMovedError exhausting maxAttempts
  {
    const fake = createFakeGitHub({ initialFiles: seedFiles() });
    let failOnce = true;
    const { engine, store, realT, transport } = makeEngine(fake);
    await createActions({ store }).saveRecord(mkRec('HM1'));
    transport.commitFiles = async (opts) => {
      if (failOnce) { failOnce = false; throw new HeadMovedError(); }
      return realT.commitFiles(opts);
    };
    const out = await engine.sync({ maxAttempts: 4 });
    assert.equal(out.status, 'synced');
    assert.ok(fake.readFileAtHead('records/note/HM1.md'));

    // Persistent HeadMovedError with maxAttempts 2 -> final '远端分支更新频繁' retry error
    const fake2 = createFakeGitHub({ initialFiles: seedFiles() });
    const e2 = makeEngine(fake2);
    await createActions({ store: e2.store }).saveRecord(mkRec('HM2'));
    e2.transport.commitFiles = async () => { throw new HeadMovedError(); };
    await assert.rejects(e2.engine.sync({ maxAttempts: 2 }), (e) => e instanceof SyncError && e.kind === 'retry' && e.message === '远端分支更新频繁，请稍后重试');
  }
});

test('locks memory fallback when globalThis.navigator.locks missing and manager undefined', async () => {
  const lock = createNavigatorLock('default-mgr-test-' + crypto.randomUUID(), undefined);
  assert.equal(await lock.run(async () => 'ok'), 'ok');
  void createWebPlatform; void getPlatform; void setPlatformForTests;
});

test('IndexedDB store journal recovery (null/non-null values for decisions/records/tombstones + interests), events reload & close lifecycle, non-cloneable abort', async () => {
  const factory = new IDBFactory();
  const dbName = 'edge-recovery-' + crypto.randomUUID();

  const decOld = { status: 'dismissed', reason: 'old', at: '2026-12-20T00:00:00.000Z', deviceId: 'd' };
  const decNew = { status: 'dismissed', reason: 'from-journal', at: '2026-12-25T00:00:00.000Z', deviceId: 'j' };

  // Seed baseline IDB data without journal
  const s1 = createIndexedDbStore({ factory, dbName });
  await s1.open();
  await s1.transact((tx) => {
    tx.putDecision('D_KEEP', decOld);
    tx.putDecision('D_DELETE_BY_JOURNAL', decOld);
    tx.putRecord(mkRec('R_DELETE_BY_JOURNAL'));
    tx.putRecord(mkRec('R_UPDATE_BY_JOURNAL', { body: 'old body' }));
    tx.putTombstone({ id: 'T_DELETE_BY_JOURNAL', kind: 'note', deletedAt: '2026-12-20T00:00:00.000Z', deviceId: 'd' });
    tx.setInterests('old interests');
  });
  s1.close();

  const journalData = {
    version: 1,
    decisions: { D_DELETE_BY_JOURNAL: null, D_FROM_JOURNAL: decNew, D_KEEP: decOld },
    records: {
      R_DELETE_BY_JOURNAL: null,
      R_UPDATE_BY_JOURNAL: mkRec('R_UPDATE_BY_JOURNAL', { body: 'journal body' }),
      R_FROM_JOURNAL: mkRec('R_FROM_JOURNAL'),
    },
    tombstones: {
      T_DELETE_BY_JOURNAL: null,
      T_FROM_JOURNAL: { id: 'T_FROM_JOURNAL', kind: 'idea', deletedAt: '2026-12-25T01:00:00.000Z', deviceId: 'j' },
    },
    interests: 'recovered from journal interests',
  };
  const journalCalls = { recordDelta: 0, clear: 0 };
  const journal = {
    read: () => journalData,
    recordDelta: () => { journalCalls.recordDelta++; },
    clear: () => { journalCalls.clear++; },
  };

  let externalListener = null;
  let unsubCalled = 0;
  let announced = 0;
  const events = {
    announce: () => { announced++; },
    subscribe: (fn) => {
      externalListener = fn;
      return () => { unsubCalled++; };
    },
  };

  const s2 = createIndexedDbStore({ factory, dbName, journal, events });
  await s2.open();
  const st = s2.getSnapshot().state;
  assert.equal(st.decisions.D_DELETE_BY_JOURNAL, undefined, 'journal null decision deletes from recovered state');
  assert.equal(st.decisions.D_FROM_JOURNAL.reason, 'from-journal');
  assert.equal(st.decisions.D_KEEP.reason, 'old', 'D_KEEP already matching in journal and IDB is kept unchanged');
  assert.equal(st.records.R_DELETE_BY_JOURNAL, undefined);
  assert.equal(st.records.R_UPDATE_BY_JOURNAL.body, 'journal body');
  assert.equal(st.records.R_FROM_JOURNAL.title, 'T R_FROM_JOURNAL');
  assert.equal(st.tombstones.T_DELETE_BY_JOURNAL, undefined);
  assert.equal(st.tombstones.T_FROM_JOURNAL.kind, 'idea');
  assert.equal(st.interests, 'recovered from journal interests');

  // External events subscription reload path: write via a separate store connection then fire captured listener
  const sWriter = createIndexedDbStore({ factory, dbName });
  await sWriter.open();
  await sWriter.transact((tx) => tx.putRecord(mkRec('EXTERNAL_WRITE')));
  assert.equal(s2.getSnapshot().state.records.EXTERNAL_WRITE, undefined, 'not loaded until event reload');
  const reloaded = Promise.withResolvers();
  const unsubscribe = s2.subscribe(() => reloaded.resolve());
  try {
    externalListener();
    await reloaded.promise;
  } finally {
    unsubscribe();
  }
  assert.ok(s2.getSnapshot().state.records.EXTERNAL_WRITE, 'event subscription triggers reload updating snapshot');

  // events listener when reload rejects -> catch swallows without unhandled rejection
  const failed = Promise.withResolvers();
  s2.reload = async () => { failed.resolve(); throw new Error('simulated reload failure'); };
  assert.doesNotThrow(() => externalListener());
  await failed.promise;

  // transact mutator throws -> no state change; non-cloneable IDB value -> aborts transaction, snapshot unchanged, store still usable after
  const revBefore = s2.getSnapshot().revision;
  await assert.rejects(s2.transact(() => { throw new Error('mutator throws'); }), /mutator throws/);
  assert.equal(s2.getSnapshot().revision, revBefore);

  await assert.rejects(s2.transact((tx) => { tx.setInterests(() => 'not-cloneable'); }), /could not be cloned|DataCloneError|clone/i);
  assert.equal(s2.getSnapshot().state.interests, 'recovered from journal interests', 'failed IDB write does not update in-memory snapshot');
  // Subsequent valid write succeeds (transaction abort did not poison store)
  await s2.transact((tx) => tx.setInterests('after abort recovery ok'));
  assert.equal(s2.getSnapshot().state.interests, 'after abort recovery ok');
  assert.ok(announced > 0);

  // Backup pruning >30 and non-fatal pruning catch branch
  let clock = 1000;
  const sPrune = createIndexedDbStore({ factory, dbName: 'prune-' + crypto.randomUUID(), now: () => ++clock });
  await sPrune.open();
  for (let i = 0; i < 32; i++) {
    await sPrune.transact((tx) => tx.setInterests('v' + i), { forceBackup: true, reason: 'b' + i });
  }
  const backups = await sPrune.listBackups();
  assert.ok(backups.length <= 30, 'old backups pruned to 30');
  assert.ok(await sPrune.readBackup('missing-id') === null, 'readBackup missing id returns null');

  sPrune.listBackups = async () => { throw new Error('prune list failure'); };
  await assert.doesNotReject(sPrune.transact((tx) => tx.setInterests('non-fatal prune'), { forceBackup: true }));
  sPrune.close();

  // close unsubscribes events and is idempotent; reopen after close works via transact auto-open
  s2.close();
  s2.close();
  assert.equal(unsubCalled, 1, 'close unsubscribes events exactly once');
  sWriter.close();
});

test('IndexedDB database() failure paths: unavailable factory, open onerror clears dbPromise for retry, null req.error fallback, versionchange close', async () => {
  if (typeof globalThis.indexedDB === 'undefined') {
    const sNoIdb = createIndexedDbStore({ dbName: 'none' });
    await assert.rejects(sNoIdb.open(), /IndexedDB unavailable in this environment/);
    sNoIdb.close();
  }

  let attempts = 0;
  const fakeFactoryFail = {
    open() {
      attempts++;
      const req = { result: null, error: attempts === 1 ? new Error('first open fails') : null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => { if (req.onerror) req.onerror(); });
      return req;
    },
  };
  const sFail = createIndexedDbStore({ factory: fakeFactoryFail, dbName: 'fail-open' });
  await assert.rejects(sFail.open(), /first open fails/);
  await assert.rejects(sFail.open(), /IndexedDB open failed/, 'second open reaches onerror with null req.error fallback and retryable dbPromise');
  assert.equal(attempts, 2);
  sFail.close();

  // versionchange on open connection closes db; onclose resets dbPromise so reopen works.
  const factory = new IDBFactory();
  const vcDbName = 'vc-test-' + crypto.randomUUID();
  let dbHandle = null;
  const capturingFactory = {
    open(name, ver) {
      const req = factory.open(name, ver);
      Object.defineProperty(req, 'onsuccess', {
        configurable: true,
        get() { return this._ons; },
        set(fn) { this._ons = (ev) => { dbHandle = req.result; fn(ev); }; },
      });
      return req;
    },
  };
  const sVc = createIndexedDbStore({ factory: capturingFactory, dbName: vcDbName });
  await sVc.open();
  await sVc.transact((tx) => tx.setInterests('persist through onversionchange'));
  assert.ok(dbHandle && typeof dbHandle.onversionchange === 'function');
  dbHandle.onversionchange(new Event('versionchange'));
  if (typeof dbHandle.onclose === 'function') dbHandle.onclose(new Event('close'));
  sVc.close();

  const sReopen = createIndexedDbStore({ factory, dbName: vcDbName });
  await sReopen.open();
  assert.equal(sReopen.getSnapshot().state.interests, 'persist through onversionchange');
  sReopen.close();
});

test('web-updates guards when window defined but navigator missing or serviceWorker absent (all || operands)', () => {
  const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: undefined });
    const d1 = watchWebAppUpdates(() => {});
    assert.doesNotThrow(() => d1());

    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    const d2 = watchWebAppUpdates(() => {});
    assert.doesNotThrow(() => d2());
  } finally {
    if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
    else delete globalThis.window;
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete globalThis.navigator;
  }
  void createBrowserCredentialStore;
});

test('Obsidian github-store offline cache fallback, non-retry refresh rethrow, triage unchanged/retry/exhaustion/non-retry branches and config caching', async () => {
  const qItem = {
    id: 'Q_PLG1', kind: 'question', title: 'Plugin Q', topic: 'AI', url: 'https://example.com/pq',
    starred: false, updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'qb',
  };
  const report = {
    date: '2026-12-25', task: 'daily',
    items: [{ title: 'Plugin Paper', category: '论文', url: 'https://arxiv.org/abs/2602.11111', topic: 'AI', body: 'abs' }],
  };
  const files = {
    'records/question/Q_PLG1.md': formatRecord(qItem),
    'data/desk.json': indexText(viewOf({ version: 1, entries: [qItem], dismissed: [] })),
    'data/state.json': stateText({ version: 1, entries: [qItem], dismissed: [] }),
    'data/aliases.json': '{}\n',
    'interests.md': '# Interests\n',
    'inbox/2026-12-25-daily.json': JSON.stringify(report),
  };
  const fake = createFakeGitHub({ ownerRepo: 'o/plugin-edge', initialFiles: files });
  let mode = 'normal'; // normal | net-fail | http403 | archived-meta
  let requestCount = 0;
  let lastAuth = '';
  const bridge = async ({ url, method, headers, body }) => {
    requestCount++;
    lastAuth = headers.authorization || headers.Authorization || lastAuth;
    if (mode === 'net-fail') throw new Error('simulated offline');
    if (mode === 'http403' && !String(url).includes('/user')) {
      // allow transport non-rate-limit 403 only on specific calls via header marker? simpler: respond 403 on contents/tree
      if (String(url).includes('/git/ref/')) return { status: 403, text: JSON.stringify({ message: 'Forbidden no rate headers' }), headers: { 'content-type': 'application/json' } };
    }
    const res = await fake.fetch(url, { method, headers, body });
    const text = await res.text();
    if (mode === 'archived-meta' && new URL(url).pathname === '/repos/o/plugin-edge' && method === 'GET') {
      const meta = JSON.parse(text);
      return { status: 200, text: JSON.stringify({ ...meta, archived: true }), headers: { 'content-type': 'application/json' } };
    }
    const hdrs = {};
    res.headers.forEach((v, k) => { hdrs[k] = v; });
    return { status: res.status, text, headers: hdrs };
  };

  // Missing token / missing ownerRepo guard & updateConfig branch switch
  const sMissingToken = createObsidianStore({ ownerRepo: 'o/plugin-edge', branch: 'main', token: '  ' }, bridge);
  await assert.rejects(sMissingToken.verifyConnection(), /填写数据仓库 owner\/repo 和 GitHub Token/);
  const sMissingRepo = createObsidianStore({ ownerRepo: '  ', branch: 'main', token: 'tok' }, bridge);
  await assert.rejects(sMissingRepo.verifyConnection(), /填写数据仓库/);

  const s = createObsidianStore({ ownerRepo: 'o/plugin-edge', branch: '', token: 'tok-1' }, bridge);
  const cfgCopy = s.config; cfgCopy.token = 'mutated-copy';
  assert.equal(s.config.token, 'tok-1', 'config getter returns defensive copy');

  // branch '' defaults to main in verifyConnection
  mode = 'normal';
  assert.deepEqual(await s.verifyConnection(), { fullName: 'o/plugin-edge' });
  // updateConfig invalidates transport cache -> new token used in Authorization header
  s.updateConfig({ branch: 'main', token: 'tok-2' });
  await s.verifyConnection();
  assert.equal(lastAuth, 'Bearer tok-2');

  // archived meta branch in verifyConnection
  mode = 'archived-meta';
  await assert.rejects(s.verifyConnection(), /私有且未归档/);
  mode = 'normal';

  // Initial refresh succeeds and caches base.headOid
  const feed = await s.refresh();
  assert.equal(feed.items.length, 1);
  const item = feed.items[0];

  // Offline refresh with cached base falls back to local projectFeed (kind retry + base.headOid truthy)
  mode = 'net-fail';
  const cachedFeed = await s.refresh();
  assert.equal(cachedFeed.items.length, 1, 'offline refresh falls back to cached candidates');
  mode = 'normal';

  // Fresh store never synced: retry failure with empty base.headOid rethrows
  const sFresh = createObsidianStore({ ownerRepo: 'o/plugin-edge', branch: 'main', token: 'tok' }, bridge);
  mode = 'net-fail';
  await assert.rejects(sFresh.refresh(), (e) => e.kind === 'retry');
  mode = 'normal';

  // Non-retry error (403 without rate-limit headers) -> refresh rethrows kind blocked
  mode = 'http403';
  await assert.rejects(s.refresh(), (e) => e.kind === 'blocked');
  mode = 'normal';

  // triage restore on pending item with no decision -> no remote diff -> status 'unchanged' and commitSha falls back to remoteHead
  const beforeCommits = fake.commitCount();
  const resRestoreNone = await s.triage('restore', item);
  assert.equal(resRestoreNone.status, 'unchanged');
  assert.ok(resRestoreNone.commitSha && resRestoreNone.commitSha.length === 40);
  assert.equal(fake.commitCount(), beforeCommits, 'unchanged triage produced no commit');

  // triage transient retry failures (2 failed attempts at engine level, then succeeds on 3rd plugin attempt)
  let failNetCalls = 2;
  let flakyEnabled = false;
  const flakyBridge = async (args) => {
    if (flakyEnabled && failNetCalls > 0 && String(args.url).includes('/git/ref/')) {
      failNetCalls--;
      throw new Error('transient network drop');
    }
    return bridge(args);
  };
  const sFlaky = createObsidianStore({ ownerRepo: 'o/plugin-edge', branch: 'main', token: 'tok' }, flakyBridge);
  await sFlaky.refresh();
  const feed2 = await sFlaky.refresh();
  flakyEnabled = true;
  const c1 = feed2.items[0];
  const tRes = await sFlaky.triage('dismiss', c1, { reason: '稍后看' });
  assert.equal(tRes.status, 'committed');
  assert.equal(failNetCalls, 0, 'two retry errors consumed before 3rd attempt succeeded');

  // triage persistent retry failures exhaust 3 plugin attempts -> rejects lastError
  mode = 'net-fail';
  const sExhaust = createObsidianStore({ ownerRepo: 'o/plugin-edge', branch: 'main', token: 'tok' }, bridge);
  mode = 'normal';
  const original = (await sExhaust.refresh()).items[0];
  mode = 'net-fail';
  await assert.rejects(sExhaust.triage('dismiss', original, { reason: 'x' }), (e) => e instanceof Error);
  mode = 'normal';

  // triage non-retry error -> throws immediately on first attempt without 3 retries
  let refReqsDuring403 = 0, forbidden=false;
  const countBridge = async (args) => {
    if (!forbidden) return bridge(args);
    if (String(args.url).includes('/git/ref/')) refReqsDuring403++;
    if (String(args.url).includes('/git/ref/')) return { status: 403, text: '{"message":"Forbidden"}', headers: { 'content-type': 'application/json' } };
    return bridge(args);
  };
  const s403 = createObsidianStore({ ownerRepo: 'o/plugin-edge', branch: 'main', token: 'tok' }, countBridge);
  const localCard=(await s403.refresh()).items[0];
  forbidden=true;
  await assert.rejects(s403.triage('dismiss', localCard), (e) => e.kind === 'blocked');
  assert.equal(refReqsDuring403, 1, 'non-retry error did not retry 3 times');
  void requestCount;
});
