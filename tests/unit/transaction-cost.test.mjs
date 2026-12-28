import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { emptyWorkspace } from '../../lib/domain/workspace.ts';
import { transactions } from '../../scripts/benchmark-transactions.mjs';
import { makeReports } from '../../scripts/benchmark-triage.mjs';

const record = (id) => ({
  id,
  title: 'Title ' + id,
  kind: 'paper',
  topic: 'Test',
  url: '',
  links: [],
  starred: false,
  updatedAt: '2026-12-27T00:00:00.000Z',
  body: 'body',
});
const base = (headOid) => ({
  headOid,
  state: { ...emptyWorkspace(), records: { R1: record('R1') } },
  fileTexts: { 'interests.md': 'base' },
  fileShas: { a: 'id' },
});
test('add, delete and replace copy only touched maps once and preserve the previous snapshot', async () => {
  const sample = await transactions(500);
  assert.equal(sample.copies, 1);
  assert.equal(sample.batchCopies, 1);
  const store = createMemoryLocalStore();
  const old = store.getSnapshot();
  await store.transact((tx) => {
    const refs = {};
    for (let i = 0; i < 40; i++) {
      const id = 'R' + i;
      tx.putRecord(record(id));
      tx.putDecision(id, {
        status: 'dismissed',
        at: '2026-12-27T00:00:00.000Z',
        reason: 'x',
        deviceId: 'test',
      });
      tx.putTombstone({
        id,
        kind: 'paper',
        deletedAt: record(id).updatedAt,
        deviceId: 'test',
      });
      tx.addReport(...Object.entries(makeReports(320))[i]);
      for (const key of ['records', 'decisions', 'tombstones', 'reports']) {
        refs[key] ??= tx.state[key];
        assert.equal(tx.state[key] === refs[key], true);
      }
      if (i % 2) {
        tx.deleteRecord(id);
        tx.deleteTombstone(id);
        tx.deleteDecision(id);
      }
    }
  });
  assert.deepEqual(old.state, emptyWorkspace());
  const next = store.getSnapshot();
  assert.equal(Object.keys(next.state.records).length, 20);
  await assert.rejects(
    store.transact((tx) => {
      tx.deleteRecord('R0');
      tx.deleteRecord('R2');
      throw Error('cancel');
    }),
    /cancel/,
  );
  assert.equal(store.getSnapshot() === next, true);
});
test('cold cache distinguishes first use, loads the base once, guards disabled reads, and never rewrites it on local edits', async (t) => {
  const factory = new IDBFactory();
  const open = async () => {
    const store = createIndexedDbStore({ factory });
    await store.open();
    return store;
  };
  const first = await open();
  assert.equal(first.getSnapshot().base.headOid, '');
  assert.notEqual(first.getSnapshot().base.loaded, false);
  await first.transact((tx) => tx.setBase(base('one')), { remote: true });
  first.close();
  const accesses = [];
  for (const method of ['get', 'getAll', 'put']) {
    const original = IDBObjectStore.prototype[method];
    t.mock.method(IDBObjectStore.prototype, method, function (...args) {
      if (this.name === 'kv' && (method === 'getAll' || args.at(-1) === 'base'))
        accesses.push(method);
      return original.apply(this, args);
    });
  }
  const store = await open();
  const lazy = store.getSnapshot().base;
  assert.equal(lazy.headOid, 'one');
  assert.equal(lazy.loaded, false);
  assert.throws(() => lazy.state, /ensureBase/);
  assert.throws(() => lazy.fileTexts, /ensureBase/);
  assert.throws(() => lazy.fileShas, /ensureBase/);
  await store.transact((tx) => tx.putRecord(record('R2')));
  await store.reload();
  assert.deepEqual(accesses, []);
  await Promise.all([store.ensureBase(), store.ensureBase()]);
  assert.deepEqual(accesses, ['get']);
  assert.deepEqual(store.getSnapshot().base, base('one'));
  await store.transact((tx) => tx.putRecord(record('R3')));
  await store.ensureBase();
  assert.deepEqual(accesses, ['get']);
  assert.equal(store.getSnapshot().state.records.R3.title, 'Title R3');
  store.close();
});
test('cold reload pairs the current base with the current revision after a second tab writes', async () => {
  const factory = new IDBFactory();
  const a = createIndexedDbStore({ factory }),
    b = createIndexedDbStore({ factory });
  await a.open();
  await a.transact((tx) => tx.setBase(base('one')), { remote: true });
  await b.open();
  await a.transact(
    (tx) => {
      tx.putRecord(record('FROM_A'));
      tx.setBase(base('two'));
    },
    { remote: true },
  );
  await b.ensureBase();
  assert.deepEqual(b.getSnapshot().base, base('two'));
  assert.ok(b.getSnapshot().state.records.FROM_A);
  await assert.rejects(
    b.transact((tx) => {
      tx.putRecord(record('bad'));
      tx.setInterests(() => {});
    }),
    /clone|function|could not/i,
  );
  await b.reload();
  await b.ensureBase();
  assert.equal(b.getSnapshot().state.records.bad, undefined);
  assert.deepEqual(b.getSnapshot().base, base('two'));
  a.close();
  b.close();
});

test('an unreadable stored base never looks like a new workspace and a retry succeeds', async (t) => {
  const factory = new IDBFactory();
  const first = createIndexedDbStore({ factory });
  await first.open();
  await first.transact((tx) => tx.setBase(base('original')), { remote: true });
  first.close();
  const cold = createIndexedDbStore({ factory });
  await cold.open();
  const initial = cold.getSnapshot();
  const get = IDBObjectStore.prototype.get;
  const patch = t.mock.method(IDBObjectStore.prototype, 'get', function (...args) {
    if (this.name === 'kv' && args[0] === 'base') throw Error('base read failed');
    return get.apply(this, args);
  });
  await assert.rejects(cold.ensureBase(), /base read failed/);
  assert.equal(cold.getSnapshot(), initial);
  assert.equal(initial.base.loaded, false);
  patch.mock.restore();
  await cold.ensureBase();
  assert.deepEqual(cold.getSnapshot().base, base('original'));
  cold.close();
});
test('repeated writes commit final deltas only and a failed batch can be retried safely', async () => {
  const deltas = [];
  const factory = new IDBFactory();
  const store = createIndexedDbStore({
    factory,
    journal: { read: () => null, recordDelta: (d) => deltas.push(d) },
  });
  await store.open();
  const batch = (tx) => {
    tx.putRecord(record('A'));
    tx.putRecord({ ...record('A'), starred: true });
    tx.putRecord(record('B'));
    tx.deleteRecord('B');
    tx.putDecision('A', {
      status: 'dismissed',
      at: record('A').updatedAt,
      deviceId: 'test',
    });
    tx.deleteDecision('A');
  };
  await assert.rejects(
    store.transact((tx) => {
      batch(tx);
      tx.setInterests(() => {});
    }),
  );
  assert.deepEqual(deltas, []);
  await store.reload();
  assert.deepEqual(store.getSnapshot().state, emptyWorkspace());
  await store.transact(batch);
  assert.deepEqual(deltas, [
    {
      records: { A: { ...record('A'), starred: true }, B: null },
      decisions: { A: null },
    },
  ]);
  await store.reload();
  assert.deepEqual(store.getSnapshot().state.records, {
    A: { ...record('A'), starred: true },
  });
  assert.deepEqual(store.getSnapshot().state.decisions, {});
  const changed = { ...emptyWorkspace(), records: { A: record('A') } };
  await store.transact((tx) => {
    tx.putRecord(record('C'));
    tx.applyWorkspace(changed);
    tx.applyWorkspace(emptyWorkspace());
  });
  assert.deepEqual(store.getSnapshot().state.records, {});
  store.close();
});

test('a missing saved base cannot silently turn a recovering workspace into a first sync', async () => {
  const factory = new IDBFactory();
  const first = createIndexedDbStore({ factory });
  await first.open();
  await first.transact((tx) => tx.setBase(base('one')), { remote: true });
  first.close();
  const cold = createIndexedDbStore({ factory });
  await cold.open();
  const db = await new Promise((resolve, reject) => {
    const request = factory.open('yanjian-local-v1');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = db.transaction(['kv'], 'readwrite');
  tx.objectStore('kv').delete('base');
  await new Promise((resolve) => (tx.oncomplete = resolve));
  db.close();
  await assert.rejects(cold.ensureBase(), /base is missing/);
  await assert.rejects(cold.reload(), /base is missing/);
  assert.equal(cold.getSnapshot().base.loaded, false);
  cold.close();
});
