import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { AutoSyncQueue } from '../../lib/sync/auto-sync.ts';
import { SyncError } from '../../lib/sync/errors.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { formatRecord, indexText, viewOf, stateText } from '../../lib/domain/records.ts';

const passLock = { run: (fn) => fn() };
const noSleep = () => Promise.resolve();

function record(id, title) {
  return {
    id, kind: 'question', title, topic: 'Agents', url: `https://example.com/${id.toLowerCase()}`,
    starred: false, updatedAt: '2026-12-25T09:00:00.000Z', links: [], body: 'body ' + id,
  };
}

async function seedFake() {
  const q1 = record('Q1', 'Question One');
  const q2 = record('Q2', 'Question Two');
  const desk = { version: 1, entries: [q1, q2], dismissed: [] };
  return createFakeGitHub({
    ownerRepo: 'owner/research-desk',
    initialFiles: {
      'records/question/Q1.md': formatRecord(q1),
      'records/question/Q2.md': formatRecord(q2),
      'data/desk.json': indexText(viewOf(desk)),
      'data/state.json': stateText(desk),
      'data/aliases.json': '{}\n',
      'interests.md': '# interests\n',
    },
  });
}

test('SyncEngine pull does not overwrite local edit made during network download with pre-pull snapshot', async () => {
  const fake = await seedFake();
  const rawT = createGitHubTransport({ ownerRepo: fake.ownerRepo, token: 'tok' , fetchImpl: (u, i) => fake.fetch(u, i) });
  const store = createIndexedDbStore({ factory: new IDBFactory(), dbName: 'mid-pull-' + crypto.randomUUID() });
  await store.open();

  const initialEngine = new SyncEngine({ store, getTransport: () => rawT, lock: passLock, sleep: noSleep });
  await initialEngine.sync();
  assert.ok(store.getSnapshot().state.records.Q2, 'initial pull loaded Q2 locally');

  // Advance remote branch with an independent Q1 commit so next sync has remote downloads to fetch.
  const otherStore = createIndexedDbStore({ factory: new IDBFactory(), dbName: 'other-' + crypto.randomUUID() });
  await otherStore.open();
  const otherEngine = new SyncEngine({
    store: otherStore,
    getTransport: () => createGitHubTransport({ ownerRepo: fake.ownerRepo, token: 'tok', fetchImpl: (u, i) => fake.fetch(u, i) }),
    lock: passLock, sleep: noSleep,
  });
  await otherEngine.sync();
  const q1Remote = { ...otherStore.getSnapshot().state.records.Q1, title: 'Remote Q1 updated', updatedAt: new Date().toISOString() };
  await otherStore.transact((tx) => { tx.putRecord(q1Remote); });
  await otherEngine.sync();

  // Wrap transport.readFilesAt so a local Q2 edit lands WHILE pull downloads remote blobs.
  let injected = false;
  const wrappedT = {
    ...rawT,
    readFilesAt: async (ref, paths) => {
      if (!injected && paths.some((p) => p.startsWith('records/'))) {
        injected = true;
        const q2Now = store.getSnapshot().state.records.Q2;
        await store.transact((tx) => {
          tx.putRecord({ ...q2Now, title: 'Local Q2 edit during pull', updatedAt: new Date().toISOString() });
        });
      }
      return rawT.readFilesAt(ref, paths);
    },
  };
  const engine = new SyncEngine({ store, getTransport: () => wrappedT, lock: passLock, sleep: noSleep });
  const outcome = await engine.sync();
  assert.ok(injected, 'injected local edit during pull download');
  assert.equal(store.getSnapshot().state.records.Q2.title, 'Local Q2 edit during pull', 'mid-pull local edit must NOT be clobbered by stale merge');

  // Follow-up sync converges both edits on remote (idempotent no extra clobber).
  await engine.sync();
  assert.ok((fake.readFileAtHead('records/question/Q1.md') || '').includes('Remote Q1 updated'), 'remote Q1 update preserved');
  assert.ok((fake.readFileAtHead('records/question/Q2.md') || '').includes('Local Q2 edit during pull'), 'local Q2 edit pushed to remote');
});

test('IndexedDB store reload() and transact() serialized: final memory snapshot equals durable DB snapshot', async () => {
  const factory = new IDBFactory();
  const dbName = 'queue-serial-' + crypto.randomUUID();
  const store = createIndexedDbStore({ factory, dbName });
  await store.open();

  const ops = [];
  for (let i = 0; i < 40; i++) {
    const rid = 'R' + String(i).padStart(2, '0');
    ops.push(store.transact((tx) => { tx.putRecord(record(rid, 'Rec ' + i)); }));
    ops.push(store.reload());
    if (i % 3 === 0) ops.push(store.transact((tx) => { tx.deleteRecord('R00'); }));
  }
  await Promise.all(ops);
  await store.transact((tx) => { tx.putRecord(record('R00', 'Rec R00 final')); });

  const freshStore = createIndexedDbStore({ factory, dbName });
  await freshStore.open();
  await freshStore.reload();
  const memRecords = store.getSnapshot().state.records;
  const dbRecords = freshStore.getSnapshot().state.records;
  assert.deepEqual(Object.keys(memRecords).sort(), Object.keys(dbRecords).sort());
  assert.equal(memRecords.R00.title, 'Rec R00 final');
  assert.deepEqual(memRecords, dbRecords, 'memory snapshot matches durable IndexedDB state after interleaved reload/transact');
});

test('AutoSyncQueue treats kind:retry with HTTP 403 rate-limit as retryable, never permanent blocked', async (t) => {
  const phases = [];
  let runs = 0;
  const queue = new AutoSyncQueue(
    async () => {
      runs++;
      if (runs === 1) throw new SyncError('retry', 'GitHub API 限流，请稍后重试', { status: 403, retryAt: Date.now() + 20 });
      return true;
    },
    () => true,
    (s) => phases.push(s.phase),
    undefined,
    { debounceMs: 5, maxDelayMs: 40 },
  );
  t.after(() => queue.dispose());
  queue.request();
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline && !phases.includes('retry')) await new Promise(r=>setTimeout(r,10));
  await new Promise(r=>setTimeout(r,50));
  assert.equal(runs,1,'no automatic request at expiry');
  queue.request();
  while (Date.now() < deadline && !(runs >= 2 && phases.includes('idle'))) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(runs >= 2, 'retried after 403 rate limit');
  assert.ok(phases.includes('idle'), 'queue returned to idle');
  assert.ok(!phases.includes('blocked'), '403 rate-limit retry kind must NEVER mark queue permanently blocked');
});
