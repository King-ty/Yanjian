import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import {
  createBenchFacade,
  makeReports,
  profile,
} from '../../scripts/benchmark-triage.mjs';
import { projectFeed } from '../../lib/domain/projection.ts';
import { candidateId } from '../../lib/domain/reports.ts';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { emptyWorkspace } from '../../lib/domain/workspace.ts';

test('800 candidates compute once on startup and once-only refreshes reuse all candidate IDs', async () => {
  const result = await profile(800);
  assert.equal(result.coldDigests, 800);
  assert.deepEqual(
    result.operations.map((op) => [op.refreshes, op.hashes]),
    [
      [1, 0],
      [1, 0],
      [1, 0],
    ],
  );
});
test('candidate identity cache detects every tuple edit including about, shares pending results and retries failures', async (t) => {
  const report = Object.values(makeReports(1))[0],
    item = report.items[0];
  const d = crypto.subtle.digest;
  let calls = 0;
  t.mock.method(crypto.subtle, 'digest', async function (...args) {
    calls++;
    if (calls === 1) throw Error('transient');
    return d.apply(this, args);
  });
  await assert.rejects(candidateId(report, item), /transient/);
  const [first, second] = await Promise.all([
    candidateId(report, item),
    candidateId(report, item),
  ]);
  assert.equal(first, second);
  assert.equal(calls, 2);
  let prev = first;
  for (const [target, key, value] of [
    [item, 'about', 'A1'],
    [item, 'title', 'Other'],
    [item, 'topic', 'New'],
    [item, 'body', 'Replaced'],
    [item, 'url', 'https://example.com/new'],
    [item, 'category', '研究'],
    [report, 'task', 'daily'],
    [report, 'date', '2026-12-24'],
  ]) {
    target[key] = value;
    const changed = await candidateId(report, item);
    assert.notEqual(changed, prev);
    assert.equal(
      changed,
      await candidateId({ ...report }, { ...item }),
      'fresh computation agrees',
    );
    prev = changed;
  }
});
async function waitFor(facade, expected) {
  for (let n = 0; n < 200; n++) {
    if (expected(facade.getState().feed)) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail('feed did not update');
}

test('new reports, alias changes and cross-tab reloads agree with a full projection', async (t) => {
  const factory = new IDBFactory();
  const a = createIndexedDbStore({ factory }),
    b = createIndexedDbStore({ factory });
  await a.open();
  await b.open();
  const facade = createBenchFacade(a);
  t.after(await facade.start());
  t.after(() => b.close());
  const paths = Object.entries(makeReports(16));
  await b.transact((tx) => tx.addReport(...paths[0]));
  await a.reload();
  await waitFor(facade, (feed) => feed.items.length === 8);
  const previous = facade.getState().feed;
  await a.transact((tx) => tx.updateMeta({ notBefore: 99 }));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(
    facade.getState().feed === previous,
    true,
    'metadata-only changes reuse the feed',
  );
  const original = previous.items[0].id,
    alias = original.replace(/-[a-f0-9]{16}$/, '-1');
  await b.transact((tx) => {
    tx.addReport(...paths[1]);
    tx.setAliases({ [original]: alias });
  });
  await a.reload();
  await waitFor(
    facade,
    (feed) => feed.items.length === 16 && feed.items.some((i) => i.id === alias),
  );
  await facade.actions.dismiss(alias, 'reason');
  await waitFor(facade, (feed) => feed.counts.dismissed === 1);
  assert.deepEqual(
    facade.getState().feed,
    await projectFeed(structuredClone(a.getSnapshot().state)),
  );
  await b.reload();
  await b.transact((tx) => tx.setAliases({}));
  await a.reload();
  await waitFor(facade, (feed) => feed.items.some((i) => i.id === original));
  assert.deepEqual(
    facade.getState().feed,
    await projectFeed(structuredClone(a.getSnapshot().state)),
  );
});
test('adding one report computes only the new tuple IDs and uses one business refresh', async (t) => {
  const paths = Object.entries(makeReports(11));
  const store = createMemoryLocalStore({
    state: { ...emptyWorkspace(), reports: Object.fromEntries(paths.slice(0, 1)) },
  });
  const facade = createBenchFacade(store);
  t.after(await facade.start());
  const digest = crypto.subtle.digest;
  let count = 0;
  t.mock.method(crypto.subtle, 'digest', function (...args) {
    count++;
    return digest.apply(this, args);
  });
  await store.transact((tx) => tx.addReport(...paths[1]));
  await waitFor(facade, (feed) => feed.items.length === 11);
  assert.equal(count, 3);
});

test('superseded, failed and reset feed projections cannot publish stale items', async (t) => {
  const { createFeedRefresh } = await import('../../lib/app/feed-refresh.ts');
  const first = { ...emptyWorkspace(), reports: makeReports(1) };
  const latest = emptyWorkspace();
  const calls = [];
  const refresh = createFeedRefresh((f) => calls.push(f.items.length));
  const a = refresh.refresh(first);
  assert.equal(a === refresh.refresh(first), true);
  const b = refresh.refresh(latest);
  await Promise.all([a, b]);
  assert.deepEqual(calls, [0]);
  const c = refresh.refresh(first);
  refresh.reset();
  await c;
  assert.deepEqual(calls, [0]);
  const fail = { ...first, reports: makeReports(2) };
  t.mock.method(crypto.subtle, 'digest', async function () {
    throw Error('temporary error');
  });
  await assert.rejects(refresh.refresh(fail), /temporary error/);
  crypto.subtle.digest.mock.restore();
  await refresh.refresh(fail);
  assert.deepEqual(calls, [0, 2]);
});

test('an isolated projection error preserves the previous feed and is cleared on retry', async (t) => {
  const store = createMemoryLocalStore();
  const facade = createBenchFacade(store);
  t.after(await facade.start());
  t.mock.method(crypto.subtle, 'digest', async () => {
    throw Error('temporary error');
  });
  await store.transact((tx) => tx.addReport(...Object.entries(makeReports(1))[0]));
  await waitFor(facade, () => !!facade.getState().lastError);
  assert.equal(facade.getState().feed.items.length, 0);
  crypto.subtle.digest.mock.restore();
  await store.transact((tx) => tx.updateMeta({ notBefore: 1 }));
  await waitFor(facade, (feed) => feed.items.length === 1);
  assert.equal(facade.getState().lastError, null);
});
