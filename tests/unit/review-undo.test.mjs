import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { emptyWorkspace } from '../../lib/domain/workspace.ts';
import { createActions } from '../../lib/usecases.ts';
import { projectFeed } from '../../lib/domain/projection.ts';
import { makeReports } from '../../scripts/benchmark-triage.mjs';

const state = () => ({ ...emptyWorkspace(), reports: makeReports(14) });
const latest = (store) => store.getSnapshot().undo?.at(-1);
const undo = (store, actions) => actions.undoReview(latest(store)?.key);

test('11 interleaved decisions, accepts and appends survive reopen and unwind only the latest ten, scoped to one workspace', async () => {
  const factory = new IDBFactory();
  const open = async (dbName) => {
    const s = createIndexedDbStore({ factory, dbName });
    await s.open();
    return s;
  };
  const start = await open('A');
  await start.transact((tx) => tx.applyWorkspace(state()), { remote: true });
  const rows = (await projectFeed(start.getSnapshot().state)).items;
  const a = createActions({ store: start });
  const track = [];
  function remember() {
    track.push(structuredClone(start.getSnapshot().state));
  }
  await a.dismiss(rows[0].id, 'keep');
  remember();
  for (let i = 1; i <= 9; i += 3) {
    await a.accept(rows[i]);
    remember();
    const item = (await projectFeed(start.getSnapshot().state)).items.find(
      (x) => x.id === rows[i].id,
    );
    await a.appendPerspective(item, 'A new comment ' + i);
    remember();
    await a.dismiss(rows[i + 1].id, 'defer');
    remember();
  }
  await a.dismiss(rows[10].id, 'last');
  remember();
  assert.equal(start.getSnapshot().undo.length, 10);
  start.close();
  const b = await open('B');
  assert.equal(latest(b), undefined);
  b.close();
  for (let i = 9; i >= 0; i--) {
    const s = await open('A');
    const actions = createActions({ store: s });
    await undo(s, actions);
    const snap = s.getSnapshot();
    assert.equal(snap.undo.length, i);
    assert.deepEqual(snap.state.decisions, track[i].decisions);
    assert.deepEqual(snap.state.records, track[i].records);
    assert.equal(snap.meta.pendingEdits, 21 - i);
    s.close();
  }
  const end = await open('A');
  assert.equal(end.getSnapshot().state.decisions[rows[0].id].reason, 'keep');
  assert.equal(end.getSnapshot().undo.length, 0);
  end.close();
});

test('group restore, existing record reuse, later edits and stale undo requests protect content', async () => {
  const s = state();
  const report = Object.values(s.reports)[0];
  report.items[1].url = report.items[0].url;
  const store = createMemoryLocalStore({ state: s });
  const a = createActions({ store });
  const cards = async () => (await projectFeed(store.getSnapshot().state)).items;
  const group = (await cards()).find((x) => x.folded);
  await a.dismiss(group.id, 'first');
  assert.equal(Object.keys(store.getSnapshot().state.decisions).length, 2);
  const prev = latest(store);
  await a.restore(group.id);
  await assert.rejects(a.undoReview(prev.key), /变化|更新/);
  await undo(store, a);
  assert.equal(Object.keys(store.getSnapshot().state.decisions).length, 2);
  await a.accept(group);
  await undo(store, a);
  assert.equal(Object.keys(store.getSnapshot().state.decisions).length, 2);
  assert.equal(Object.keys(store.getSnapshot().state.records).length, 0);
  await undo(store, a);
  assert.equal(Object.keys(store.getSnapshot().state.decisions).length, 0);
  const existing = {
    id: 'R1',
    kind: 'paper',
    title: 'Original',
    body: 'Keep this',
    url: group.url,
    topic: 'T',
    starred: true,
    links: [],
    updatedAt: '2026-01-02T03:04:05.000Z',
  };
  await a.saveRecord(existing);
  await a.accept(group);
  assert.equal(store.getSnapshot().undo.length, 0);
  const accepted = (await cards()).find((it) => it.folded);
  await a.appendPerspective(accepted, 'extra');
  const step = latest(store);
  await a.toggleStar('R1');
  const newer = structuredClone(store.getSnapshot().state.records.R1);
  await assert.rejects(undo(store, a), /修改|变化/);
  assert.deepEqual(store.getSnapshot().state.records.R1, newer);
  assert.equal(latest(store).key, step.key);
  const count = store.getSnapshot().meta.pendingEdits;
  await a.skipUndo(step.key);
  assert.equal(store.getSnapshot().meta.pendingEdits, count);
  assert.equal(store.getSnapshot().undo.length, 0);
});

test('a changed reason, new link, deleted record or failed write cannot silently consume a step', async () => {
  const store = createMemoryLocalStore({ state: state() });
  const a = createActions({ store });
  const [paper, other] = (await projectFeed(store.getSnapshot().state)).items;
  await a.dismiss(other.id, 'first');
  await store.transact(
    (tx) =>
      tx.putDecision(other.id, { ...tx.state.decisions[other.id], reason: 'newer' }),
    { remote: true },
  );
  await assert.rejects(undo(store, a), /修改/);
  assert.equal(store.getSnapshot().state.decisions[other.id].reason, 'newer');
  await a.skipUndo(latest(store).key);
  await a.accept(paper, { kind: 'question' });
  await a.accept(other, { links: [paper.id] });
  await a.skipUndo(latest(store).key);
  await assert.rejects(undo(store, a), /修改/);
  assert.deepEqual(store.getSnapshot().state.records[other.id].links, [paper.id]);
  await a.deleteRecord(paper.id);
  await assert.rejects(undo(store, a), /修改/);
  const fail = createActions({
    store: {
      ...store,
      transact: async () => {
        throw Error('disk full');
      },
    },
  });
  await assert.rejects(fail.skipUndo(latest(store).key), /disk full/);
  assert.equal(store.getSnapshot().undo.length, 1);
});

test('two tabs see the persisted stack under the write lock and cannot pop the next step twice', async () => {
  const factory = new IDBFactory();
  const left = createIndexedDbStore({ factory }),
    right = createIndexedDbStore({ factory });
  await left.open();
  await right.open();
  const a = createActions({ store: left }),
    b = createActions({ store: right });
  await a.dismiss('C1');
  await a.dismiss('C2');
  await right.reload();
  const key = latest(left).key;
  const results = await Promise.allSettled([a.undoReview(key), b.undoReview(key)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  await left.reload();
  assert.deepEqual(Object.keys(left.getSnapshot().state.decisions), ['C1']);
  assert.equal(left.getSnapshot().undo.length, 1);
  left.close();
  right.close();
});
