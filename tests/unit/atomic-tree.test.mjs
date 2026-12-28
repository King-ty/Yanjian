import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { gitBlobSha } from '../../lib/sync/git-sha.ts';
import { computeOutgoingChanges } from '../../lib/sync/remote-state.ts';
import { makeDataset } from '../../scripts/benchmark-data.mjs';
import { SyncEngine } from '../../lib/sync/engine.ts';
import {
  parseWorkspaceFromFiles,
  emptyWorkspace,
  serializeWorkspaceFiles,
} from '../../lib/domain/workspace.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { HeadMovedError, AmbiguousCommitError } from '../../lib/sync/errors.ts';

function setup(count, options = {}) {
  const prior = {
    'data/desk.json': 'old',
    'data/index/stale.json': 'prior part',
    'other/untracked.txt': 'keep',
  };
  const repo = createFakeGitHub({ initialFiles: prior });
  const original = repo.head();
  const queue = [];
  const changes = Array.from({ length: count }, (_, i) => ({
    path: 'data/index/' + i + '.json',
    content: 'part ' + i,
  }));
  changes[0] = { path: 'data/desk.json', content: 'new' };
  changes[1] = { path: 'data/index/stale.json', content: null };
  const send = async (url, init) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    if (method !== 'GET') queue.push({ method, url, body });
    const result = await repo.fetch(url, init);
    return options.after?.({ url, method, body, repo, result }) ?? result;
  };
  const transport = createGitHubTransport({
    ownerRepo: repo.ownerRepo,
    token: 'synthetic',
    fetchImpl: send,
  });
  const publish = (expectedHeadOid = original) =>
    transport.commitFiles({
      branch: 'main',
      headline: 'Atomic library update',
      opId: 'atomic-op',
      changes,
      expectedHeadOid,
    });
  function check() {
    const expected = { ...prior };
    for (const { path, content } of changes) {
      if (content === null) delete expected[path];
      else expected[path] = content;
    }
    assert.deepEqual(repo.filesAtHead(), expected);
    assert.equal(repo.commits.get(repo.head()).parents.length, 1);
  }
  return { repo, changes, original, prior, publish, check, queue, transport };
}

test('49, 50, 51 and 105 file updates publish one visible snapshot, including deletions', async () => {
  for (const count of [49, 50, 51, 105]) {
    const { repo, original, publish, check, queue, transport } = setup(count);
    const { commitSha } = await publish();
    assert.equal(repo.head(), commitSha);
    assert.deepEqual(repo.commits.get(commitSha).parents, [original]);
    assert.equal(repo.commitCount(), 2);
    check();
    assert.equal(await transport.findCommitByOpId('main', 'atomic-op'), commitSha);
    if (count <= 50) {
      assert.deepEqual(
        queue.map((q) => q.method),
        ['POST'],
      );
      assert.ok(queue[0].url.endsWith('/graphql'));
    } else {
      const trees = queue.filter((q) => q.url.endsWith('/git/trees'));
      assert.deepEqual(
        trees.map((q) => q.body.tree.length),
        count === 51 ? [50, 1] : [50, 50, 5],
      );
      assert.ok(trees.every((q) => !!q.body.base_tree));
      assert.equal(trees[0].body.tree[1].sha, null);
      assert.deepEqual(
        queue.filter((q) => q.method === 'PATCH').map((q) => q.body),
        [{ sha: commitSha, force: false }],
      );
    }
  }
});

test('interruption while staging keeps old files visible, then a fresh retry preserves a late report', async () => {
  const { repo, original, prior, publish, queue } = setup(51);
  let writes = 0;
  repo.hooks.onRequest = ({ method }) => {
    if (method !== 'GET' && ++writes === 2) throw new Error('offline');
  };
  await assert.rejects(publish());
  assert.equal(repo.head(), original);
  assert.deepEqual(repo.filesAtHead(), prior);
  assert.ok(!queue.some((q) => q.method === 'PATCH'));
  repo.hooks.onRequest = null;
  const incoming = 'inbox/2026/12/27/daily.json';
  await repo.externalCommit({ [incoming]: 'new report' });
  await assert.rejects(publish(), HeadMovedError);
  await publish(repo.head());
  assert.equal(repo.readFileAtHead(incoming), 'new report');
  assert.equal(repo.readFileAtHead('data/desk.json'), 'new');
});

test('branch moves during publication never get overwritten, and lost responses carry the single operation id', async () => {
  const { repo, publish, original } = setup(51);
  repo.hooks.beforeCommitMutation = () =>
    repo.externalCommit({ 'inbox/2026-12-25-daily.json': 'new delivery' });
  await assert.rejects(publish(), HeadMovedError);
  assert.notEqual(repo.head(), original);
  assert.equal(repo.readFileAtHead('data/desk.json'), 'old');
  assert.equal(repo.readFileAtHead('inbox/2026-12-25-daily.json'), 'new delivery');

  const lost = setup(51, {
    after: ({ method }) => {
      if (method === 'PATCH') throw new Error('lost response');
    },
  });
  await assert.rejects(
    lost.publish(),
    (e) =>
      e instanceof AmbiguousCommitError &&
      e.opId === 'atomic-op' &&
      e.expectedHeadOid === lost.original,
  );
  assert.equal(
    await lost.transport.findCommitByOpId('main', 'atomic-op'),
    lost.repo.head(),
  );
  lost.check();
});

test('serialized byte budget selects tree staging even for fewer than 50 files', async () => {
  const { changes, publish, check, queue } = setup(7);
  for (const c of changes.slice(2)) c.content = '文'.repeat(250000);
  await publish();
  check();
  const trees = queue.filter((q) => q.url.endsWith('/git/trees'));
  assert.ok(trees.length >= 2);
  assert.ok(
    trees.every((q) => Buffer.byteLength(JSON.stringify(q.body)) <= 3 * 1024 * 1024),
  );
});

test('invalid objects, stale heads and rejected writes cannot publish incomplete trees', async () => {
  const bad = () => new Response('not JSON', { status: 201 });
  for (const [match, answer] of [
    [/commits\/\w+$/, () => Response.json({ sha: 'bad' })],
    [/trees$/, bad],
    [/trees$/, () => Response.json({ sha: 'invalid' })],
    [/commits$/, () => Response.json({ sha: '1'.repeat(40), parents: [] })],
    [
      /refs\/heads\/main$/,
      () => Response.json({ message: 'protected' }, { status: 422 }),
    ],
  ]) {
    const { repo, publish, original } = setup(51);
    repo.hooks.onRequest = ({ url }) => (match.test(url) ? answer() : null);
    await assert.rejects(publish(), (e) => e.kind === 'retry' || e.status === 422);
    assert.equal(repo.head(), original);
  }
  const concurrent = setup(51, {
    after: async ({ url, method, repo, result }) => {
      if (method === 'POST' && url.endsWith('/git/commits'))
        await repo.externalCommit({ 'safe.txt': 'later' });
      return result;
    },
  });
  await assert.rejects(concurrent.publish(), HeadMovedError);
  assert.ok(!concurrent.queue.some((q) => q.method === 'PATCH'));
  const badResponse = setup(51, {
    after: ({ method }) =>
      method === 'PATCH' ? Response.json({ object: {} }) : undefined,
  });
  await assert.rejects(badResponse.publish(), AmbiguousCommitError);
  badResponse.check();
});

test('a single large UTF-8 file uses a verified blob and keeps the transport read bound', async () => {
  const t = setup(3);
  t.changes[2].content = '文'.repeat(1100000);
  await t.publish();
  assert.equal(t.queue.filter((q) => q.url.endsWith('/git/blobs')).length, 1);
  t.check();
  const invalid = setup(3);
  invalid.changes[2].content = 'X'.repeat(5 * 1024 * 1024 + 1);
  await assert.rejects(invalid.publish(), (e) => e.status === 413);
  assert.equal(invalid.repo.head(), invalid.original);
});

test('engine restarts after interrupted staging, merges a late report and recovers a lost response once', async () => {
  const files = Object.fromEntries(await serializeWorkspaceFiles(emptyWorkspace()));
  const repo = createFakeGitHub({ initialFiles: files });
  const start = repo.head();
  const state = emptyWorkspace();
  for (let i = 0; i < 51; i++) {
    const id = 'R' + i;
    state.records[id] = {
      id,
      title: 'Sample ' + i,
      body: 'Text',
      kind: 'note',
      topic: '',
      url: '',
      links: [],
      updatedAt: '2026-12-25T00:00:00.000Z',
      starred: false,
    };
  }
  const store = createMemoryLocalStore({ state });
  let drop = false;
  const transport = createGitHubTransport({
    ownerRepo: repo.ownerRepo,
    token: 'test',
    fetchImpl: async (url, init) => {
      const result = await repo.fetch(url, init);
      if (drop && init.method === 'PATCH') {
        drop = false;
        throw new Error('lost response');
      }
      return result;
    },
  });
  const restart = () =>
    new SyncEngine({
      store,
      getTransport: () => transport,
      lock: { run: (fn) => fn() },
      sleep: async () => {},
    });
  let n = 0;
  repo.hooks.onRequest = ({ url, method }) => {
    if (method === 'POST' && url.endsWith('/git/trees') && ++n === 2)
      throw new Error('interrupt');
  };
  await assert.rejects(restart().sync(), (e) => e.kind === 'retry');
  assert.equal(repo.head(), start);
  assert.deepEqual(repo.filesAtHead(), files);
  assert.equal(Object.keys(store.getSnapshot().state.records).length, 51);
  repo.hooks.onRequest = null;
  const incoming = 'inbox/2026/12/27/daily.json';
  const text = JSON.stringify({ date: '2026-12-27', task: 'daily', items: [] });
  repo.hooks.beforeCommitMutation = () => repo.externalCommit({ [incoming]: text });
  let attempts = 0;
  repo.hooks.onRequest = ({ method }) => {
    if (method === 'PATCH') drop = ++attempts === 2;
  };
  await assert.rejects(restart().sync(), (e) => e.kind === 'retry');
  assert.equal(attempts, 2);
  assert.equal(store.getSnapshot().meta.unverifiedOps.length, 1);
  assert.equal(repo.readFileAtHead(incoming), text);
  assert.equal(
    Object.keys(repo.filesAtHead()).filter((k) => k.startsWith('records/')).length,
    51,
  );
  const commit = repo.head();
  assert.equal((await restart().sync()).pushedFiles, 0);
  assert.equal(store.getSnapshot().meta.unverifiedOps.length, 0);
  assert.equal(repo.head(), commit);
  assert.deepEqual(store.getSnapshot().state.reports[incoming], JSON.parse(text));
});

test('metadata-only pulls keep a verified oversized legacy view but repair an inconsistent pair', async () => {
  const files = await makeDataset(1200, 0);
  const { state } = parseWorkspaceFromFiles(files);
  const next = await serializeWorkspaceFiles(state);
  const desk = 'data/desk.json',
    meta = 'data/state.json';
  const sha = await gitBlobSha(files[desk]);
  const paths = new Map(
    Object.keys(files).map((p) => [p, p === desk ? sha : 'existing']),
  );
  const f = JSON.parse(files[meta]);
  async function pair(input, oldSha = sha) {
    const changes = await computeOutgoingChanges(
      state,
      state,
      new Map(paths).set(desk, oldSha),
      new Map(Object.entries(files)).set(meta, JSON.stringify(input)),
      next,
    );
    return changes
      .map((c) => c.path)
      .filter((p) => p === desk || p === meta)
      .sort();
  }
  assert.deepEqual(await pair(f), []);
  assert.deepEqual(await pair(f, 'damaged'), [desk, meta]);
  assert.deepEqual(await pair({ ...f, order: f.order.slice(1) }), [desk, meta]);
  assert.deepEqual(await pair({ ...f, dismissed: ['sample'] }), [desk, meta]);
});
