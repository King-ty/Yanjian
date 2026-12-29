import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { serializeDerivedDeskText } from '../../lib/sync/remote-state.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createActions } from '../../lib/usecases.ts';
import { emptyWorkspace, serializeWorkspaceFiles } from '../../lib/domain/workspace.ts';
import { openBackup, workspaceArchive } from '../../lib/domain/backup.ts';
import {
  openLibraryIndex,
  partPath,
  PART_BYTES,
} from '../../lib/domain/library-index.ts';
import { projectFeed } from '../../lib/domain/projection.ts';
import { verifyArchive } from '../../lib/domain/backup-archive.ts';

const idx = 'data/desk.json',
  day = '2026-12-25';
const path = 'inbox/2026/12/25/daily.json';
const report = {
  date: day,
  task: 'daily',
  items: [
    {
      title: 'Synthetic',
      category: '研究',
      body: 'Body',
      url: 'https://example.org/pending',
      topic: 'Topics',
    },
  ],
};
const initialState = (count = 1150) => {
  const state = emptyWorkspace();
  for (let i = 0; i < count; i++) {
    const id = 'p' + i;
    state.records[id] = {
      id,
      kind: 'paper',
      title: '資料 ' + i,
      url: 'https://example.com/' + i,
      body: '正文'.repeat(320) + 'end',
      topic: '主题',
      updatedAt: day + 'T00:00:00.000Z',
      starred: false,
      links: [],
    };
  }
  return state;
};
const device = (repo, state) => {
  const store = createMemoryLocalStore({ state });
  const transport = createGitHubTransport({
    ownerRepo: repo.ownerRepo,
    token: 'synthetic',
    fetchImpl: repo.fetch,
  });
  const engine = () =>
    new SyncEngine({
      store,
      getTransport: () => transport,
      lock: { run: (f) => f() },
      sleep: async () => {},
    });
  return {
    store,
    actions: createActions({ store, deviceId: 'local' }),
    sync: () => engine().sync(),
    transport,
  };
};
const readIndex = async (files) =>
  openLibraryIndex(files[idx], async (p) => files[p] ?? null);

test('an empty commit needs no tree lookup or base tree, even on the first sharded upload', async () => {
  for (const count of [0, 1150]) {
    const repo = createFakeGitHub();
    const before = repo.head();
    const empty = repo.commits.get(before).tree;
    assert.equal(empty, '4b825dc642cb6eb9a060e54bf8d69288fbee4904');
    repo.hooks.onRequest = ({ method, url, init }) => {
      if (method === 'GET' && url.includes('/git/trees/'))
        return new Response('{}', { status: 404 });
      if (method === 'POST' && url.endsWith('/git/trees'))
        assert.notEqual(JSON.parse(init.body).base_tree, empty);
    };
    const d = device(repo, initialState(count));
    await d.sync();
    assert.deepEqual(repo.commits.get(repo.head()).parents, [before]);
    assert.equal(repo.requestLog.filter((r) => r.url.includes('/git/trees/')).length, 0);
    const files = repo.filesAtHead();
    if (count) assert.equal(JSON.parse(files[idx]).count, count);
    else assert.equal(Object.keys(files).length, 7);
  }
});

test('an unreadable nonempty tree does not authorize initialization', async () => {
  const repo = createFakeGitHub({ initialFiles: { 'README.md': 'keep me' } });
  const before = repo.head();
  repo.hooks.onRequest = ({ url }) =>
    url.includes('/git/trees/') ? new Response('{}', { status: 404 }) : null;
  await assert.rejects(device(repo, emptyWorkspace()).sync(), (e) => e.status === 404);
  assert.equal(repo.head(), before);
  assert.ok(repo.requestLog.every((r) => r.method === 'GET'));
});

test('large library publishes bounded parts in one commit, reuses unchanged parts and never fetches them for review', async () => {
  const repo = createFakeGitHub({
    initialFiles: {
      [path]: JSON.stringify(report),
      'data/index/unrelated.json': 'unmanaged',
    },
  });
  const d = device(repo, initialState());
  const before = repo.head();
  await d.sync();
  assert.deepEqual(repo.commits.get(repo.head()).parents, [before]);
  const original = repo.filesAtHead();
  const m = JSON.parse(original[idx]);
  assert.equal(m.version, 2);
  assert.equal(m.count, 1150);
  for (const [p, t] of Object.entries(original)) {
    if (p.startsWith('data/index/') || p === idx)
      assert.ok(Buffer.byteLength(t) <= PART_BYTES);
  }
  const search = await readIndex(original);
  assert.equal((await search.search({ query: '正文' })).total, 1150);
  assert.equal((await search.lookup('p42')).entry.title, '資料 42');
  assert.ok(
    !Object.keys(d.store.getSnapshot().base.fileShas).some((p) =>
      p.startsWith('data/index/'),
    ),
  );
  repo.requestLog.length = 0;
  assert.equal((await d.sync()).pushedFiles, 0);
  assert.equal(repo.requestLog.length, 1);
  const fresh = device(repo, emptyWorkspace());
  assert.equal((await fresh.sync()).pushedFiles, 0);
  assert.equal(Object.keys(fresh.store.getSnapshot().state.records).length, 1150);
  const item = (await projectFeed(fresh.store.getSnapshot().state)).items[0];
  await fresh.actions.dismiss(item.id, '暂不需要');
  assert.equal((await fresh.sync()).pushedFiles, 2);
  assert.equal(repo.readFileAtHead(idx), original[idx]);
  assert.ok(
    !repo.requestLog.some(
      (r) =>
        r.url.includes('/contents/data/index/') ||
        r.url.includes('/contents/data/desk.json'),
    ),
  );
  repo.requestLog.length = 0;
  const sent = [];
  repo.hooks.onRequest = ({ url, init }) => {
    const payload = init.body && JSON.parse(init.body);
    if (url.endsWith('/git/trees') && payload)
      sent.push(...payload.tree.map((row) => row.path));
    if (url.endsWith('/graphql'))
      sent.push(
        ...payload.variables.input.fileChanges.additions.map((row) => row.path),
      );
  };
  await fresh.actions.restore(item.id);
  await fresh.actions.accept(item);
  await fresh.sync();
  const updated = repo.filesAtHead(),
    m2 = JSON.parse(updated[idx]);
  assert.equal(m2.count, 1151);
  assert.equal(updated['data/index/unrelated.json'], 'unmanaged');
  let shared = 0,
    replaced = 0;
  for (const p of Object.keys(original).filter((p) =>
    /^data\/index\/[a-f0-9]{64}\.json$/.test(p),
  )) {
    if (p in updated) {
      assert.equal(updated[p], original[p]);
      assert.ok(!sent.includes(p));
      shared++;
    } else replaced++;
  }
  assert.ok(shared > 0 && replaced > 0);
  assert.equal(
    (await (await readIndex(updated)).search({ query: 'Synthetic' })).total,
    1,
  );
});

test('a failed second tree leaves the prior library readable and retry merges a new report', async () => {
  const small = initialState(1);
  const files = Object.fromEntries(await serializeWorkspaceFiles(small));
  const repo = createFakeGitHub({ initialFiles: files });
  const d = device(repo, initialState(680));
  let n = 0;
  repo.hooks.onRequest = ({ url, method }) => {
    if (method === 'POST' && url.endsWith('/git/trees') && ++n === 2)
      throw Error('offline');
  };
  await assert.rejects(d.sync());
  assert.deepEqual(repo.filesAtHead(), files);
  assert.equal((await (await readIndex(files)).search({})).total, 1);
  repo.hooks.onRequest = null;
  await repo.externalCommit({ [path]: JSON.stringify(report) });
  await d.sync();
  assert.equal((await (await readIndex(repo.filesAtHead())).search({})).total, 680);
  assert.equal(JSON.parse(repo.readFileAtHead(idx)).version, 2);
  assert.equal(repo.readFileAtHead(path), JSON.stringify(report));
});

test('portable archive for a large workspace contains checked parts and restores the complete text', async () => {
  const state = initialState(650);
  const archive = await workspaceArchive({
    state,
    conflicts: [],
    exportedAt: '2026-12-25T00:00:00.000Z',
    pending: 0,
    source: null,
  });
  const files = await verifyArchive(archive);
  assert.equal(JSON.parse(files.get(idx)).version, 2);
  const restored = await openBackup(JSON.stringify(archive));
  assert.deepEqual(restored.state, state);
});

test('the first record over the UTF-8 boundary creates parts and a later shrink removes only owned ones', async () => {
  const state = initialState(0);
  const all = initialState(650).records;
  let boundary = '';
  for (const [id, e] of Object.entries(all)) {
    state.records[id] = e;
    if (
      Object.keys(state.records).length > 400 &&
      Buffer.byteLength(serializeDerivedDeskText(state.records)) > PART_BYTES
    ) {
      boundary = id;
      break;
    }
  }
  assert.ok(boundary);
  const unknown = 'data/index/' + 'f'.repeat(64) + '.json';
  const repo = createFakeGitHub({ initialFiles: { [unknown]: 'user-owned' } });
  const d = device(repo, state);
  await d.sync();
  assert.equal(JSON.parse(repo.readFileAtHead(idx)).version, 2);
  await d.actions.deleteRecord(boundary);
  await d.sync();
  assert.equal(JSON.parse(repo.readFileAtHead(idx)).version, 1);
  assert.deepEqual(
    Object.keys(repo.filesAtHead()).filter((p) => p.startsWith('data/index/')),
    [unknown],
  );
  assert.equal(repo.readFileAtHead(unknown), 'user-owned');
});

test('record changes repair missing and corrupt parts, and never trust a corrupt old header to remove files', async () => {
  const repo = createFakeGitHub();
  const d = device(repo, initialState(650));
  await d.sync();
  const m = JSON.parse(repo.readFileAtHead(idx));
  const a = partPath(m.terms[0].hash),
    b = partPath(m.sources[0].hash);
  await repo.externalCommit({ [a]: null, [b]: 'damaged' });
  await d.actions.toggleStar('p10');
  await d.sync();
  const rebuilt = await readIndex(repo.filesAtHead());
  assert.equal((await rebuilt.sources()).length, 650);
  assert.equal((await rebuilt.lookup('p10')).entry.starred, true);
  assert.equal((await rebuilt.search({ query: '正文' })).total, 650);
  const prev = JSON.parse(repo.readFileAtHead(idx));
  const old = partPath(prev.previews[0].hash);
  const preserved = repo.readFileAtHead(old);
  await repo.externalCommit({ [idx]: 'broken header' });
  await d.actions.toggleStar('p11');
  await d.sync();
  assert.equal(repo.readFileAtHead(old), preserved);
  assert.equal(JSON.parse(repo.readFileAtHead(idx)).version, 2);
  await d.actions.toggleStar('p12');
  const start = repo.head();
  repo.hooks.onRequest = ({ url }) =>
    url.includes('/contents/data/desk.json') ? new Response('wrong bytes') : null;
  await assert.rejects(d.sync(), (e) => e.kind === 'retry');
  assert.equal(repo.head(), start);
  repo.hooks.onRequest = null;
  await d.sync();
  await assert.rejects(d.transport.listIndexParts('invalid'));
});

test('offline rebuild upgrades an oversized v1 from Markdown, verifies and restores through CLI and app', async (t) => {
  const dir = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'yj-parts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const checkout = join(dir, 'checkout'),
    archive = join(dir, 'copy.json'),
    restored = join(dir, 'restored');
  const state = initialState(650);
  const files = await serializeWorkspaceFiles(state);
  assert.equal(JSON.parse(files.get(idx)).version, 1);
  for (const [p, text] of files) {
    const f = join(checkout, p);
    fs.mkdirSync(dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
  function cli(name, ...params) {
    const r = spawnSync(process.execPath, ['scripts/' + name + '.mjs', ...params], {
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
  }
  cli('library', 'verify', checkout);
  cli('library', 'rebuild', checkout);
  const header = fs.readFileSync(join(checkout, idx), 'utf8');
  assert.equal(JSON.parse(header).version, 2);
  cli('library', 'verify', checkout);
  cli('library', 'rebuild', checkout);
  assert.equal(fs.readFileSync(join(checkout, idx), 'utf8'), header);
  cli('backup', 'create', checkout, archive);
  cli('backup', 'verify', archive);
  cli('backup', 'restore', archive, restored);
  cli('library', 'verify', restored);
  assert.deepEqual((await openBackup(fs.readFileSync(archive, 'utf8'))).state, state);
});
