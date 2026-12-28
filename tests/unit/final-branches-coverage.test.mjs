import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

import { paginateCandidates, toCandidateItems, QueryError } from '../../lib/domain/candidates.ts';
import { readIndex, validDesk, formatRecord, recordPath } from '../../lib/domain/records.ts';
import { emptyWorkspace, canonical } from '../../lib/domain/workspace.ts';
import { canonicalKeyFor } from '../../lib/domain/dedup.ts';
import { mergeWorkspaces, pinConflictsForPush } from '../../lib/sync/merge.ts';
import { assembleRemoteState, computeOutgoingChanges, serializeDerivedDeskText } from '../../lib/sync/remote-state.ts';
import { AutoSyncQueue } from '../../lib/sync/auto-sync.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { SyncError } from '../../lib/sync/errors.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createLocalStorageJournal } from '../../lib/platform/unsynced-journal.ts';
import { createActions } from '../../lib/usecases.ts';
import { createAppFacade } from '../../lib/app/app-facade.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
const createFakeKV = () => {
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
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort().map((name) => ({ name }));
      return { keys, list_complete: true };
    },
    putJson(key, obj) { store.set(key, JSON.stringify(obj)); },
  };
};
import { handleGateway } from '../../gateway/worker.ts';
import { handleAgentWriteRoutes } from '../../gateway/routes/agent-write.ts';
import { handleAgentReadRoutes } from '../../gateway/routes/agent-read.ts';
import { createAllInboxFeedLoader } from '../../gateway/repo-io.ts';
import { makeSend } from '../../gateway/http.ts';
import { createObsidianStore } from '../../obsidian-plugin/src/github-store.ts';
import { agentTokenHash } from '../../scripts/agt-token.mjs';
import { randomBytes } from 'node:crypto';

const cid1 = 'AUTO-2026-12-25-daily-0123456789abcdef';
const cid2 = 'AUTO-2026-12-25-daily-1111111111111111';

const item = (over = {}) => ({
  category: '论文', topic: 'RL', title: 'Paper T', url: 'https://example.com/p', body: 'Body', ...over,
});

const rec = (id, over = {}) => ({
  id, kind: 'note', title: 'Title ' + id, topic: 'T', url: 'https://example.com/' + id,
  starred: false, updatedAt: '2026-12-25T10:00:00.000Z', links: [], body: 'body ' + id, ...over,
});

test('candidates: feedbackByKey dismissal, cursor decode failures, invalid options, maxScan early return and skip items', async () => {
  const it = item({ url: 'https://example.com/shared', title: 'Shared' });
  const report = { date: '2026-12-25', task: 'daily', items: [it] };
  const keyInfo = canonicalKeyFor(it);
  const fbItem = {
    id: cid2, url: it.url, title: it.title, topic: 'RL', category: '论文', task: 'daily',
    key: keyInfo.key, reason: '太旧', at: '2026-12-24T00:00:00.000Z',
  };
  const out = toCandidateItems(report, [{ ...it, id: cid1 }], {
    accepted: new Set(), dismissed: new Set(),
    recordKeys: new Map(),
    feedbackById: new Map(),
    feedbackByKey: new Map([[keyInfo.key, fbItem]]),
  });
  assert.equal(out[0].status, 'dismissed');
  assert.equal(out[0].reason, '太旧');

  const cur = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  // decodeCursor invalid o (>8 or non-integer) and invalid JSON inside base64 -> catch null -> QueryError.
  for (const badCur of [
    cur({ p: 'inbox/2026-12-25-daily.json', o: 9 }),
    cur({ p: 'inbox/2026-12-25-daily.json', o: -1 }),
    cur({ p: 'inbox/2026-12-25-daily.json', o: 1.5 }),
    Buffer.from('{not json', 'utf8').toString('base64url'),
  ]) {
    await assert.rejects(paginateCandidates([], async () => ({ items: [] }), { cursor: badCur }), (e) => e instanceof QueryError && /cursor/.test(e.message));
  }

  for (const opts of [
    { limit: 0 }, { limit: 51 },
    { q: 'x'.repeat(81) },
    { source: 'BAD_SOURCE' },
    { maxScan: 0 }, { maxScan: 999 },
  ]) {
    await assert.rejects(paginateCandidates([], async () => ({ items: [] }), opts), QueryError);
  }

  // maxScan early return + skipped loader results (lines 308-315 and 325-327).
  const files = ['inbox/2026-12-25-daily.json', 'inbox/2026-12-24-daily.json', 'inbox/2026-12-23-daily.json', 'inbox/2026-12-22-daily.json', 'inbox/2026-12-21-daily.json']
    .map((path) => ({ path }));
  const loadItems = async (f) => {
    if (f.path.includes('2026-12-25')) return { skip: true };
    if (f.path.includes('2026-12-24')) return null; // !res || res.skip -> skipped branch
    if (f.path.includes('2026-12-23')) return { items: [item({ title: 'from ' + f.path })] };
    return { items: [] };
  };
  const page1 = await paginateCandidates(files, loadItems, { limit: 50, maxScan: 4 });
  assert.equal(page1.scanned, 4);
  assert.ok(page1.skipped >= 2, 'skip results counted');
  assert.ok(typeof page1.nextCursor === 'string' && page1.nextCursor.length > 0, 'maxScan budget returns nextCursor');
  assert.equal(page1.items.length, 1);

  // Invalid cursor `p` not matching reportPath fails decodeCursor.
  await assert.rejects(paginateCandidates([], loadItems, { cursor: cur({ p: 'bad/path', o: 0 }) }), QueryError);
});

test('validDesk/readIndex version mismatch and non-array entries return false/throw', () => {
  assert.equal(validDesk({ version: 2, entries: [] }), false);
  assert.equal(validDesk({ version: 1, entries: 'nope' }), false);
  assert.throws(() => readIndex({ version: 2, entries: [] }));
});

test('mergeWorkspaces remote-delete vs local-edit, revival over older tombstone; pinConflictsForPush decisions deletion', () => {
  const b = rec('M1', { kind: 'note' });
  const base = { ...emptyWorkspace(), records: { M1: b } };

  // Local modified, remote deleted (deletedR) -> conflict with remote null, local kept.
  const localEdited = { ...emptyWorkspace(), records: { M1: { ...b, title: 'Local edit' } } };
  const remoteDeleted = { ...emptyWorkspace(), tombstones: { M1: { id: 'M1', kind: 'note', deletedAt: '2026-12-26T10:00:00.000Z', deviceId: 'd' } } };
  const r1 = mergeWorkspaces(base, localEdited, remoteDeleted);
  assert.equal(r1.conflicts.length, 1);
  assert.equal(r1.conflicts[0].remote, null);
  assert.equal(r1.state.records.M1.title, 'Local edit');
  assert.equal(r1.state.tombstones.M1, undefined);

  // Revival branch: b present, both l and r present (neither deleted), remote tombstone older than merged.updatedAt.
  const lNew = { ...emptyWorkspace(), records: { M1: { ...b, title: 'Newer body', updatedAt: '2026-12-26T12:00:00.000Z' } } };
  const rSame = { ...emptyWorkspace(), records: { M1: b }, tombstones: { M1: { id: 'M1', kind: 'note', deletedAt: '2026-12-25T23:00:00.000Z', deviceId: 'd2' } } };
  const r2 = mergeWorkspaces(base, lNew, rSame);
  assert.ok(r2.state.records.M1);
  assert.equal(r2.state.records.M1.title, 'Newer body');
  assert.equal(r2.state.tombstones.M1, undefined, 'newer update revives record and clears older tombstone');

  // pinConflictsForPush for decisions conflict when remote decision removed -> delete next.decisions.
  const dec = { status: 'dismissed', reason: '', at: '2026-12-25T00:00:00.000Z', deviceId: 'd' };
  const merged = { ...emptyWorkspace(), decisions: { D_DEC: dec } };
  const remote = emptyWorkspace();
  const pinned = pinConflictsForPush(merged, remote, [{ id: 'decisions:D_DEC', collection: 'decisions', entityId: 'D_DEC', base: dec, local: dec, remote: null }]);
  assert.equal('D_DEC' in pinned.decisions, false);
});

test('assembleRemoteState skips malformed remote record/report; computeOutgoingChanges pushes mismatched derived desk.json', async () => {
  const base = { headOid: '', state: emptyWorkspace(), fileShas: {}, fileTexts: {} };
  const shas = new Map([
    ['records/note/N_BAD.md', 's1'],
    ['inbox/2026-12-25-daily.json', 's2'],
    ['inbox/2026-12-24-daily.json', 's3'],
  ]);
  const texts = new Map([
    ['records/note/N_BAD.md', '---\nbroken frontmatter'],
    ['inbox/2026-12-25-daily.json', '{broken json'],
    ['inbox/2026-12-24-daily.json', '{"date":"2026-12-24","task":"weekly","items":[]}'], // schema mismatch task
  ]);
  const asm = await assembleRemoteState(base, shas, texts);
  assert.deepEqual(Object.keys(asm.state.records), []);
  assert.deepEqual(Object.keys(asm.state.reports), []);

  const rRemote = rec('R1', { title: 'Remote title' });
  const remoteState = { ...emptyWorkspace(), records: { R1: rRemote } };
  const desiredState = emptyWorkspace(); // records removed -> derived desk differs
  const desiredFiles = new Map([
    ['data/desk.json', serializeDerivedDeskText(desiredState.records)],
    ['data/state.json', '{"version":1}'],
  ]);
  const remotePathShas = new Map([['data/desk.json', 'h1'], ['data/state.json', 'h2']]);
  const remoteTexts = new Map([['data/state.json', '{"version":1}'], ['data/desk.json', serializeDerivedDeskText(remoteState.records)]]);
  const changes = await computeOutgoingChanges(desiredState, remoteState, remotePathShas, remoteTexts, desiredFiles, false);
  assert.ok(changes.some((c) => c.path === 'data/desk.json'), 'desk.json pushed when derived content differs even with unchanged state.json');
});

test('AutoSyncQueue isBlockingError kinds/statuses and run returning false branch', async () => {
  const phases = [];
  // ambiguous kind (line 27) -> retry, not blocked.
  const qAmb = new AutoSyncQueue(async () => { throw { kind: 'ambiguous', message: 'amb' }; }, () => true, (s) => phases.push(s.phase));
  assert.equal(await qAmb.flushNow(), false);
  assert.ok(phases.includes('retry') && !phases.includes('blocked'));

  // Generic error without status/kind (lines 31-32) and status 408 (line 36) -> not blocking.
  for (const err of [{ message: 'plain' }, { status: 408, message: 'timeout' }, { status: 429, message: 'limit' }]) {
    const ps = [];
    const q = new AutoSyncQueue(async () => { throw err; }, () => true, (s) => ps.push(s.phase));
    assert.equal(await q.flushNow(), false);
    assert.ok(ps.includes('retry') && !ps.includes('blocked'));
  }

  // Generic 4xx status (e.g. 404) without kind -> blocking.
  const ps404 = [];
  const q404 = new AutoSyncQueue(async () => { throw { status: 404, message: 'missing' }; }, () => true, (s) => ps404.push(s.phase));
  assert.equal(await q404.flushNow(), false);
  assert.ok(ps404.includes('blocked'));

  // run returning false (lines 219-222 else branch).
  const psFalse = [];
  const qFalse = new AutoSyncQueue(async () => false, () => true, (s) => psFalse.push(s.phase));
  assert.equal(await qFalse.flushNow(), false);
  assert.ok(psFalse.includes('retry'));
  qAmb.dispose(); q404.dispose(); qFalse.dispose();
});

test('memory-store close/reload and unsynced-journal empty write removal + applyWorkspace aliases/integrations diffs', async () => {
  const ms = createMemoryLocalStore();
  await ms.reload();
  let calls = 0;
  ms.subscribe(() => { calls++; });
  ms.close();
  await ms.transact((tx) => tx.setInterests('after close')); // emit after close reaches zero listeners
  assert.equal(calls, 0);

  // workspace-tx applyWorkspace updates changed aliases and integrations.
  await ms.transact((tx) => {
    tx.applyWorkspace({
      ...ms.getSnapshot().state,
      aliases: { 'hash-a': cid1 },
      integrations: { version: 1, zotero: { userId: '123', collectionKey: '', autoPush: true } },
    });
  });
  assert.equal(ms.getSnapshot().state.aliases['hash-a'], cid1);
  assert.equal(ms.getSnapshot().state.integrations.zotero?.autoPush, true);

  const m = new Map();
  const removed = [];
  const storage = {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => { removed.push(k); m.delete(k); },
  };
  const journal = createLocalStorageJournal(storage, 'j-key');
  journal.recordDelta({});
  assert.deepEqual(removed, ['j-key'], 'empty journal delta removes key instead of writing');

  // Non-string fields in persisted journal normalize to {} on read.
  storage.setItem('j-key', JSON.stringify({ version: 1, decisions: null, records: 'bad', tombstones: 5 }));
  assert.deepEqual(journal.read(), { version: 1, decisions: {}, records: {}, tombstones: {} });
});

test('IndexedDB store base fallback from partial kv base row, subscribe/unsubscribe, abort inner catch', async () => {
  const factory = new IDBFactory();
  const dbName = 'cov-db-' + crypto.randomUUID();
  const s1 = createIndexedDbStore({ factory, dbName });
  await s1.open();
  await s1.transact((tx) => tx.setInterests('persisted before seed'));
  s1.close();

  // Write partial `base` value directly into kv store (missing state/fileShas/fileTexts).
  const db = await new Promise((resolve, reject) => {
    const req = factory.open(dbName, 1);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put({ headOid: '' }, 'base');
    tx.oncomplete = resolve;
    tx.onerror = reject;
  });
  db.close();

  let listenerCalled = 0;
  const s2 = createIndexedDbStore({ factory, dbName });
  await s2.open();
  assert.equal(s2.getSnapshot().base.loaded,false);
  await s2.ensureBase();
  assert.equal(s2.getSnapshot().base.headOid, '', 'partial base row fallback applied');
  assert.deepEqual(s2.getSnapshot().base.fileShas,{});
  const unsub = s2.subscribe(() => { listenerCalled++; });
  await s2.transact((tx) => tx.setInterests('trigger subscriber'));
  assert.ok(listenerCalled >= 1);
  unsub();

  // Fail during IndexedDB put (after idbTx created) while also making idbTx.abort() throw -> covers inner catch.
  const dbTmp = await new Promise((resolve, reject) => {
    const req = factory.open('tmp-abort-proto', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('x');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const sampleTx = dbTmp.transaction('x', 'readwrite');
  const txProto = Object.getPrototypeOf(sampleTx);
  const storeProto = Object.getPrototypeOf(sampleTx.objectStore('x'));
  const origAbort = txProto.abort;
  const origPut = storeProto.put;
  txProto.abort = function abortThrows() { throw new Error('InvalidStateError simulated'); };
  storeProto.put = function putThrows() { throw new Error('idb put failure at write time'); };
  try {
    await assert.rejects(
      s2.transact((tx) => { tx.setInterests('will fail at idb put'); }),
      /idb put failure at write time/,
    );
  } finally {
    txProto.abort = origAbort;
    storeProto.put = origPut;
  }
  // Queue is not poisoned by the failed transaction.
  await s2.transact((tx) => tx.setInterests('after failure recovers'));
  assert.equal(s2.getSnapshot().state.interests, 'after failure recovers');
  dbTmp.close();
  s2.close();
});

test('usecases resolveConflict preferences remote choice sets interests', async () => {
  const store = createMemoryLocalStore();
  const actions = createActions({ store, deviceId: 'dev' });
  await store.transact((tx) => {
    tx.setConflicts([
      { id: 'pref-1', collection: 'preferences', entityId: 'interests', base: 'base', local: 'local interests', remote: 'remote interests' },
    ]);
  });
  await actions.resolveConflict('pref-1', 'remote');
  assert.equal(store.getSnapshot().state.interests, 'remote interests');
});

test('app-facade ensureTransport null branch and persistStorage rejection caught', async () => {
  const files = { 'interests.md': '# I\n' };
  const fake = createFakeGitHub({ ownerRepo: 'me/data', repoId: 1, initialFiles: files, privateRepo: true });
  const mem = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  const platform = {
    kind: 'web',
    workspace: createMemoryLocalStore(),
    credentials: createCredentialStore({ local: mem(), session: mem() }),
    fetch: (input, init) => fake.fetch(input, init),
    openExternal: () => {},
    downloadFile: () => {},
    syncLock: { run: (fn) => fn() },
    now: () => Date.now(),
  };
  let persistAttempts = 0;
  const facade = createAppFacade({
    platform,
    storage: mem(),
    sessionStorage: mem(),
    oauthBaseUrl: '/Yanjian/',
    oauthOrigin: 'https://king-ty.github.io',
    persistStorage: async () => { persistAttempts++; throw new Error('persist denied'); },
  });
  await facade.start();
  assert.equal(persistAttempts, 1);
  // Call syncNow while unconnected -> ensureTransport clears cached transport and returns null (lines 101-104).
  await facade.syncNow();
  assert.equal(facade.getState().syncing, false);
  void canonical;
});

test('gateway agent-write non-409 SyncError rethrow (lines 50-51) and QueryError in agent-read (73-74)', async () => {
  const kv = createFakeKV();
  const token = randomBytes(32).toString('base64url');
  kv.putJson('agt:' + agentTokenHash(token), { agent: 'kimi', createdAt: Date.now(), expiresAt: 0 });
  const env = {
    GITHUB_VAULT_TOKEN: 'vault-tok', OWNER_ID: '11111', DATA_REPO: 'owner/data', DATA_BRANCH: 'main',
    ALLOWED_ORIGINS: 'https://king-ty.github.io', AGT_KV: kv,
  };
  const fake = createFakeGitHub({
    ownerRepo: 'owner/data',
    initialFiles: { 'inbox/2026-12-25-daily.json': JSON.stringify({ date: '2026-12-25', task: 'daily', items: [item()] }) },
  });
  const fetchImpl = (input, init) => fake.fetch(input, init);

  // agent-read QueryError via task failing TASK_RE inside paginateCandidates (passes route length precheck).
  const rTask = await handleGateway(
    new Request('https://gw.example/api/agent/v1/inbox?task=not_valid_task', { headers: { Authorization: 'Bearer ' + token } }),
    env,
    fetchImpl,
  );
  assert.equal(rTask.status, 400);
  assert.deepEqual(await rTask.json(), { error: 'Invalid task' });

  // Direct handler call: force createImmutableInboxFile to throw non-409 SyncError -> rethrow at line 50.
  const { send, fail } = makeSend(null);
  const ctx = {
    request: new Request('https://gw.example/api/agent/v1/submissions', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ date: '2026-12-25', task: 'agent-kimi', items: [item()] }),
    }),
    url: new URL('https://gw.example/api/agent/v1/submissions'),
    env,
    fetchImpl,
    allowOrigin: null,
    allowOrigins: ['https://king-ty.github.io'],
    send,
    fail,
  };
  const boom = new SyncError('retry', 'upstream unavailable', { status: 503 });
  await assert.rejects(
    handleAgentWriteRoutes(ctx, { branch: 'main', transport: { ownerRepo: 'o/data', getRepoMeta: async () => ({ full_name:'o/data', private:true, id:1 }), createImmutableInboxFile: async () => { throw boom; } }, readTextAt: async () => null, loadDayItems: async () => ({ reportPaths: [], loadItems: async () => ({ items: [] }) }) }, 'kimi'),
    (e) => e === boom,
  );
});

test('createAllInboxFeedLoader: reject corrupt desk.json, broken report JSON skip, null text skip, invalid schema & ids skip, cache reuse', async () => {
  const brokenReportPath = 'inbox/2026-12-24-daily.json';
  const validPath = 'inbox/2026-12-23-daily.json';
  const tracked = new Map([
    [brokenReportPath, 's1'],
    [validPath, 's2'],
    ['inbox/2026-12-22-daily.json', 's3'], // schema invalid
  ]);
  const transport = {
    getBranchHead: async () => 'HEAD1',
    listTrackedPaths: async () => tracked,
  };
  const goodReport = { date: '2026-12-23', task: 'daily', items: [item()] };
  const readTextAt = async (p) => {
    if (p === 'data/desk.json') return '{broken desk json'; // catch at lines 213-214
    if (p === 'data/state.json') return '{"version":1,"dismissed":["' + cid1 + '"]}';
    if (p === 'data/feedback.json') return null;
    if (p === 'data/aliases.json') return '{}';
    if (p === brokenReportPath) return '{broken report json'; // catch at lines 237-238
    if (p === validPath) return JSON.stringify(goodReport);
    if (p === 'inbox/2026-12-22-daily.json') return '{"not":"a report"}';
    return null;
  };
  const loader = createAllInboxFeedLoader(transport, 'main', readTextAt);
  await assert.rejects(loader(),/index/);
  const feed = await createAllInboxFeedLoader(transport,'main',p=>p==='data/desk.json'?'{"version":1,"entries":[]}':readTextAt(p))();
  assert.deepEqual(feed.reportPaths.length, 3);

  const itemsBroken = await feed.loadItems({ path: brokenReportPath });
  assert.equal(itemsBroken.skip, true);
  const itemsSchema = await feed.loadItems({ path: 'inbox/2026-12-22-daily.json' });
  assert.equal(itemsSchema.skip, true);
  const itemsOk1 = await feed.loadItems({ path: validPath });
  const itemsOk2 = await feed.loadItems({ path: validPath }); // cached branch
  assert.equal(itemsOk1.items.length, 1);
  assert.ok(itemsOk2.items.length === 1);
});

test('Obsidian store request bridge uses default content-type header when requestFn omits headers (line 109)', async () => {
  const requestFn = async ({ url }) => {
    if (url.includes('/repos/owner/vault') && !url.includes('/git/')) {
      return { status: 200, text: JSON.stringify({ full_name: 'owner/vault', private: true, archived: false, id: 77 }) };
    }
    if (url.includes('/git/ref/heads/main')) {
      return { status: 200, text: JSON.stringify({ object: { sha: 'a'.repeat(40) } }) };
    }
    return { status: 404, text: '{}' };
  };
  const store = createObsidianStore(
    { ownerRepo: 'owner/vault', branch: 'main', token: 'vault-token-123' },
    requestFn,
  );
  const res = await store.verifyConnection();
  assert.equal(res.fullName, 'owner/vault');
});

test('agent-read non-QueryError in inbox loader rethrows via catch (lines 73-74)', async () => {
  const { send, fail } = makeSend(null);
  const ctx = {
    request: new Request('https://gw.example/api/agent/v1/inbox'),
    url: new URL('https://gw.example/api/agent/v1/inbox'),
    env: {},
    fetchImpl: globalThis.fetch,
    allowOrigin: null,
    allowOrigins: [],
    send,
    fail,
  };
  const deps = {
    branch: 'main',
    transport: { getBranchHead: async () => 'SHA_HEAD' },
    readTextAt: async () => null,
    loadDayItems: async () => { throw new Error('unexpected day loader crash'); },
    loadAllItems: async () => { throw new Error('unexpected all loader crash'); },
  };
  await assert.rejects(handleAgentReadRoutes(ctx, deps), /unexpected day loader crash/);
});

test('SyncEngine missingCachedSmall backfill (>20 files onProgress) and default sleep and non-retry commit error rethrow', async () => {
  const files = { 'interests.md': '# cached interests\n' };
  for (let i = 0; i < 24; i++) {
    const year = 2024 + Math.floor(i / 12);
    const month = String((i % 12) + 1).padStart(2, '0');
    files['data/decisions/' + year + '-' + month + '.json'] = JSON.stringify({ version: 1, items: {} });
  }
  const fake = createFakeGitHub({ ownerRepo: 'me/data', repoId: 10, initialFiles: files, privateRepo: true });
  const transport = createGitHubTransport({ ownerRepo: 'me/data', token: 'tok', fetchImpl: (a, b) => fake.fetch(a, b) });
  const store = createMemoryLocalStore();
  await store.open();

  // Seed base with matching fileShas for all remote small paths, but empty fileTexts so missingCachedSmall fills them all.
  const remoteHead = await transport.getBranchHead('main');
  const remoteShas = await transport.listTrackedPaths(remoteHead);
  const fileShas = Object.fromEntries(remoteShas);
  await store.transact((tx) => {
    tx.setBase({ headOid: 'previous-different-head', state: emptyWorkspace(), fileShas, fileTexts: {} });
  });

  const progress = [];
  const engine = new SyncEngine({
    store,
    getTransport: () => transport,
    lock: { run: (fn) => fn() },
    onProgress: (p) => progress.push(p),
  });
  assert.equal(typeof engine.sleep, 'function');
  await engine.sleep(1); // default setTimeout-based sleep wrapper

  const out = await engine.sync();
  assert.ok(out.status === 'synced' || out.status === 'noop');
  assert.equal(store.getSnapshot().base.fileTexts['interests.md'], '# cached interests\n');
  assert.ok(progress.some((p) => p.phase === 'downloading' && p.done === 20), 'second batch downloading progress reported');

  // Dirty a record so engine has outgoing changes -> commitFiles throws plain Error (not HeadMoved/Ambiguous) -> line 369 throw err.
  await store.transact((tx) => {
    tx.putRecord(rec('DIRTY1', { kind: 'note' }));
  });
  const origCommit = transport.commitFiles;
  transport.commitFiles = async () => { throw new Error('fatal non-retry commit transport crash'); };
  try {
    await assert.rejects(engine.sync({ maxAttempts: 1 }), /fatal non-retry commit transport crash/);
  } finally {
    transport.commitFiles = origCommit;
  }
});
