import test from 'node:test';
import assert from 'node:assert/strict';
import { createActions } from '../../lib/usecases.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { IDBFactory } from 'fake-indexeddb';

const entry = {
  id: 'Paper42', kind: 'paper', title: 'Annotated title', topic: 'My project',
  url: 'https://doi.org/10.3456/ABC', starred: true,
  updatedAt: '2026-04-19T00:00:00.000Z', links: ['Q1'], body: 'My annotation\n\n- preserved',
};
const proposal = {
  id: 'Paper42', category: '论文', title: 'Incoming title', topic: 'Other',
  url: 'https://dx.doi.org/10.3456/abc', body: 'Agent recommendation',
  recordId: 'Paper42', date: '2026-09-18', source: 'amber', task: 'agent-amber',
};
const now = () => new Date('2026-11-01T00:00:00.000Z');
async function seed(store) {
  await store.transact((tx) => {
    tx.putRecord({ ...entry, id: 'Q1', kind: 'question', links: [], url: '' });
    tx.putRecord(entry);
  });
}

test('repeat accept never rewrites personal fields, even via stale form or repeated click', async () => {
  const store = createMemoryLocalStore();
  await seed(store);
  const creates = [], edits = [];
  const a = createActions({ store, now, onCreated: (r) => creates.push(r.id), onLocalEdit: () => edits.push(true) });
  const before = store.getSnapshot();
  for (const id of ['Paper42', 'Paper42', 'AnotherAgent']) {
    assert.equal(await a.accept({ ...proposal, id }), entry.id);
    assert.deepEqual(store.getSnapshot().state.records.Paper42, entry);
  }
  assert.equal(await a.accept(proposal, { kind: 'idea', body: '', starred: false }), entry.id);
  assert.deepEqual(store.getSnapshot(), before);
  assert.deepEqual(edits, []);
  const reply = { ...proposal, id: 'Opinion', about: 'Q1' };
  await Promise.all([a.accept(reply), a.accept(reply)]);
  assert.deepEqual(creates, ['Opinion']);
  assert.deepEqual(edits, [true]);
  assert.deepEqual(store.getSnapshot().state.records.Opinion.links, ['Q1']);
});

test('repeat protection rechecks the active store inside a serialized transaction', async () => {
  const factory = new IDBFactory();
  const a = createIndexedDbStore({ factory }), b = createIndexedDbStore({ factory });
  await a.open();
  await b.open();
  try {
    await seed(a);
    assert.equal(await createActions({ store: b, now }).accept(proposal), entry.id);
    assert.deepEqual(b.getSnapshot().state.records.Paper42, entry);
    await a.reload();
    assert.deepEqual(a.getSnapshot().state.records.Paper42, entry);
  } finally { a.close(); b.close(); }
});

test('manual perspective checks identity, preserves current text, attributes source and deduplicates identical appends', async () => {
  const store = createMemoryLocalStore();
  await seed(store);
  const a = createActions({ store, now });
  const item = { ...proposal, id: 'NewAgent' };
  await a.accept(item);
  assert.equal(await a.appendPerspective(item, '  A new angle  '), true);
  const written = store.getSnapshot();
  const result = written.state.records.Paper42;
  assert.deepEqual({ ...result, body: entry.body, updatedAt: entry.updatedAt }, entry);
  assert.equal(result.updatedAt, now().toISOString());
  assert.ok(result.body.startsWith(entry.body + '\n\n'));
  assert.match(result.body, /amber.*2026-09-18\n+A new angle$/);
  assert.equal(await a.appendPerspective(item, 'A new angle'), false);
  assert.equal(store.getSnapshot(), written);
  await assert.rejects(a.appendPerspective(item, ' '), /内容/);
  await assert.rejects(a.appendPerspective(item, 'x'.repeat(30000)), /长度/);
  await assert.rejects(a.appendPerspective({ ...item, about: 'Q1' }, 'X'), /记录/);
  await assert.rejects(a.appendPerspective({ ...item, recordId: 'Q1' }, 'X'), /记录/);
  assert.equal(store.getSnapshot(), written);
  await store.transact(tx => tx.deleteRecord(entry.id));
  await assert.rejects(a.appendPerspective(proposal, 'X'), /记录/);
  assert.equal(store.getSnapshot().state.records.Paper42, undefined);
});
