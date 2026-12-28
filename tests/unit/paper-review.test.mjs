import test from 'node:test';
import assert from 'node:assert/strict';
import { createActions } from '../../lib/usecases.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import {
  emptyWorkspace,
  serializeWorkspaceFiles,
  parseWorkspaceFromFiles,
} from '../../lib/domain/workspace.ts';
import { candidateId } from '../../lib/domain/reports.ts';
import { projectFeed } from '../../lib/domain/projection.ts';
import { createReviewContext } from '../../lib/domain/review.ts';

async function sample(
  urls = [
    'https://doi.org/10.3456/ABC',
    'https://dx.doi.org/10.3456/abc',
    'https://doi.org/10.3456/abc?ref=xyz',
  ],
) {
  const state = emptyWorkspace();
  const ids = [];
  let i = 0;
  for (const source of ['amber', 'blue', 'cyan', 'debate', 'plain', 'another']) {
    const date = ['2025-12-28', '2026-01-21', '2026-02-08'][Math.min(i, 2)];
    const task = 'agent-' + source;
    const item = {
      title: 'Equal titles',
      topic: 'Research',
      category: '论文',
      url: urls[i] ?? (i === 3 ? urls[0] : ''),
      body: source + ' reason',
      ...(i === 3 ? { about: 'Q1' } : {}),
    };
    const r = { date, task, items: [item] };
    state.reports['inbox/' + date + '-' + task + '.json'] = r;
    const id = await candidateId(r, item);
    if (i === 1) state.aliases[id] = id.replace(/-[a-f0-9]{16}$/, '-1');
    ids.push(state.aliases[id] || id);
    i++;
  }
  const store = createMemoryLocalStore({ state });
  const actions = createActions({ store });
  const current = () => store.getSnapshot().state;
  const feed = () => projectFeed(current());
  return { store, actions, feed, current, ids };
}

test('three agents spanning a year and an alias are reviewed in one atomic edit without title or about leakage', async () => {
  const { store, actions, feed, current, ids } = await sample();
  const group = (await feed()).items.find((i) => i.folded);
  assert.deepEqual(
    group.folded.map((i) => i.body),
    ['cyan reason', 'blue reason', 'amber reason'],
  );
  assert.equal((await feed()).counts.total, 4);
  const changes = [];
  store.subscribe((s) => changes.push(Object.keys(s.state.decisions).length));
  await actions.dismiss(ids[1], '待核查');
  assert.deepEqual(changes, [3]);
  assert.equal(store.getSnapshot().meta.pendingEdits, 1);
  assert.deepEqual(Object.keys(current().decisions).sort(), ids.slice(0, 3));
  const dismissed = await feed();
  assert.deepEqual(dismissed.counts, {
    pending: 3,
    dismissed: 1,
    accepted: 0,
    total: 4,
  });
  assert.equal(dismissed.items.find((i) => i.folded).reason, '待核查');
  await actions.setReason(ids[0], '更新理由');
  assert.deepEqual(
    Object.values(current().decisions).map((d) => d.reason),
    Array(3).fill('更新理由'),
  );
  await actions.dismiss(ids[3], '另外审');
  await actions.restore(ids[2]);
  assert.deepEqual(Object.keys(current().decisions), [ids[3]]);
  assert.equal((await feed()).items.find((i) => i.folded).status, 'pending');
  await actions.dismiss(ids[2], '无新意');
  const recordId = await actions.accept(group);
  assert.equal(recordId, ids[2]);
  assert.deepEqual(Object.keys(current().decisions), [ids[3]]);
  const final = await feed();
  assert.equal(final.counts.accepted, 1);
  assert.equal(final.items.find((i) => i.folded).folded.length, 3);
  assert.equal(final.items.find((i) => i.about).reason, '另外审');
  assert.deepEqual(changes, [3, 3, 4, 1, 4, 1]);
});
test('restoring any inherited URL clears every old month and stays restored after serialization and Agent reads', async () => {
  const { actions, feed, current, ids, store } = await sample([
    'https://example.org/p?a=1',
    'https://www.example.org/p/?utm_campaign=x&a=1',
    'https://example.org/p?a=1#b',
  ]);
  await store.transact((tx) => {
    for (const id of ids.slice(0, 2))
      tx.putDecision(id, {
        status: 'dismissed',
        at: '2026-01-22T00:00:00.000Z',
        reason: '历史',
        deviceId: 'device',
      });
  });
  const inherited = (await feed()).items.find((i) => i.id === ids[2]);
  assert.equal(inherited.status, 'dismissed');
  await actions.restore(inherited.id);
  const files = await serializeWorkspaceFiles(current());
  for (const [p, r] of Object.entries(current().reports))
    files.set(p, JSON.stringify(r));
  const { state, warnings } = parseWorkspaceFromFiles(files);
  assert.deepEqual(warnings, []);
  assert.equal((await projectFeed(state)).counts.pending, 4);
  const review = createReviewContext(files, async (p) => files.get(p) ?? null);
  for (const [p, r] of Object.entries(state.reports))
    assert.equal((await review.candidates(p, r))[0].status, 'pending');
});
test('a report added before obtaining the write lock is included in the review', async () => {
  const { store, current, ids } = await sample();
  const reports = Object.entries(current().reports);
  const extra = reports[0];
  delete current().reports[extra[0]];
  const transact = store.transact;
  let first = true;
  store.transact = async (...args) => {
    if (first) {
      first = false;
      await transact((tx) => tx.addReport(...extra), { remote: true });
    }
    return transact(...args);
  };
  await createActions({ store }).dismiss(ids[1]);
  assert.deepEqual(Object.keys(current().decisions).sort(), ids.slice(0, 3));
});

test('repeated report races stop without saving a partial decision', async () => {
  const { store, current, ids } = await sample();
  const transact = store.transact;
  store.transact = async (...args) => {
    await transact((tx) => tx.setAliases({ ...current().aliases }), { remote: true });
    return transact(...args);
  };
  await assert.rejects(createActions({ store }).dismiss(ids[0]), /收件箱已更新/);
  assert.deepEqual(current().decisions, {});
  assert.equal(store.getSnapshot().meta.dirtySince, null);
});

test('plugin and fresh workspace share one group on dismiss, restore and acceptance', async () => {
  const { createObsidianStore } =
    await import('../../obsidian-plugin/src/github-store.ts');
  const { createFakeGitHub } = await import('../helpers/fake-github.mjs');
  const { current } = await sample();
  const initialFiles = Object.fromEntries(
    Object.entries(current().reports).map(([p, r]) => [p, JSON.stringify(r)]),
  );
  initialFiles['data/aliases.json'] = JSON.stringify(current().aliases);
  const fake = createFakeGitHub({ initialFiles });
  const make = () =>
    createObsidianStore(
      { ownerRepo: fake.ownerRepo, branch: 'main', token: 'github_pat_plugin' },
      async ({ url, method, headers, body }) => {
        const res = await fake.fetch(url, { method, headers, body });
        return {
          status: res.status,
          text: await res.text(),
          headers: Object.fromEntries(res.headers.entries()),
        };
      },
    );
  const plugin = make();
  const card = async (store) => (await store.refresh()).items.find((it) => it.folded);
  const pending = await card(plugin);
  await plugin.triage('dismiss', pending, { reason: '已看过' });
  const second = make();
  const reviewed = await card(second);
  assert.equal(reviewed.status, 'dismissed');
  assert.equal(reviewed.folded.length, 3);
  await second.triage('restore', reviewed);
  const again = await card(plugin);
  assert.equal(again.status, 'pending');
  await plugin.triage('accept', again);
  const accepted = await card(second);
  assert.equal(accepted.status, 'accepted');
  assert.equal(accepted.folded.length, 3);
  assert.equal(
    Object.keys(fake.filesAtHead()).filter((p) => p.startsWith('records/paper/'))
      .length,
    1,
  );
});
