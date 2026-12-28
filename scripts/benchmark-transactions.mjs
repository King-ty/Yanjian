import { createMemoryLocalStore } from '../lib/platform/memory-store.ts';
import { createIndexedDbStore } from '../lib/platform/web-store.ts';

export async function transactions(count, device = 'memory') {
  const dbName = 'yj-tx-' + crypto.randomUUID();
  const make = () =>
    device === 'memory' ? createMemoryLocalStore() : createIndexedDbStore({ dbName });
  let store = make();
  const rss = () => globalThis.process?.memoryUsage?.().rss ?? null;
  const memBefore = rss();
  await store.open();
  const rows = Array.from({ length: count }, (_, i) => ({
    id: 'R' + i,
    kind: 'paper',
    title: 'Paper ' + i,
    topic: 'Topic',
    url: 'https://example.com/p/' + i,
    starred: false,
    updatedAt: '2026-10-01T01:02:03.000Z',
    links: [],
    body: '中文研究笔记'.repeat(24),
  }));
  const before = store.getSnapshot().state;
  let copies = 0;
  const t0 = performance.now();
  await store.transact(
    (tx) => {
      let prev = tx.state.records;
      for (const r of rows) {
        tx.putRecord(r);
        if (tx.state.records !== prev) copies++;
        prev = tx.state.records;
      }
    },
    { remote: true },
  );
  const addedMs = performance.now() - t0;
  if (Object.keys(before.records).length !== 0) throw Error('changed prior snapshot');
  const state = store.getSnapshot().state;
  await store.transact(
    (tx) => tx.setBase({ headOid: 'a'.repeat(40), state, fileShas: {}, fileTexts: {} }),
    { remote: true },
  );
  let coldMs = null,
    baseMs = null,
    baseReads = 0,
    baseReadsBeforeSync = 0,
    writes = 0,
    unrelated = 0;
  const undo = [];
  const observe = (name, cb) => {
    const p = IDBObjectStore.prototype;
    const original = p[name];
    p[name] = function (...args) {
      cb(this.name, args);
      return original.apply(this, args);
    };
    undo.push(() => {
      p[name] = original;
    });
  };
  try {
    if (device !== 'memory') {
      store.close();
      observe('getAll', (name) => {
        if (name === 'kv') baseReads++;
      });
      observe('get', (name, args) => {
        if (name === 'kv' && args[0] === 'base') baseReads++;
      });
      for (const method of ['put', 'delete'])
        observe(method, (name) => {
          if (name === 'records') writes++;
          else if (name !== 'meta') unrelated++;
        });
      const cold = performance.now();
      store = make();
      await store.open();
      coldMs = performance.now() - cold;
    }
    const snapshot = store.getSnapshot().state;
    const t1 = performance.now();
    let batchCopies = 0;
    const changes = Math.min(count, 200);
    await store.transact((tx) => {
      let prev = tx.state.records;
      for (let i = 0; i < changes; i++) {
        if (i % 2 === 0) tx.deleteRecord(rows[i].id);
        else tx.putRecord({ ...rows[i], starred: true });
        if (tx.state.records !== prev) batchCopies++;
        prev = tx.state.records;
      }
    });
    const batchMs = performance.now() - t1;
    const final = store.getSnapshot().state;
    if (
      Object.keys(final.records).length !== count - Math.ceil(changes / 2) ||
      snapshot.records.R1.starred ||
      !final.records.R1.starred ||
      final.records.R0
    )
      throw Error('unexpected transaction result');
    baseReadsBeforeSync = baseReads;
    if (device !== 'memory') {
      const t2 = performance.now();
      await store.ensureBase?.();
      baseMs = performance.now() - t2;
    }
    if (Object.keys(store.getSnapshot().base.state.records).length !== count)
      throw Error('incomplete base');
    return {
      device,
      count,
      copies,
      batchCopies,
      changes,
      writes,
      unrelated,
      addedMs,
      coldMs,
      batchMs,
      baseMs,
      baseReadsBeforeSync,
      baseReads,
      memBefore,
      memAfter: rss(),
    };
  } finally {
    for (const f of undo) f();
    store.close();
  }
}
