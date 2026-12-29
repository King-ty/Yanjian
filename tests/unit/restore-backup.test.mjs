import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppFacade } from '../../lib/app/app-facade.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { formatRecord } from '../../lib/domain/records.ts';

function memory() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}
const note = (id) => ({
  id,
  kind: 'note',
  title: id,
  url: '',
  topic: '',
  starred: false,
  updatedAt: '2026-12-24T09:00:00.000Z',
  links: [],
  body: 'Body ' + id,
});
const repository = (name, repoId, file) =>
  createFakeGitHub({
    ownerRepo: 'owner/' + name,
    repoId,
    initialFiles: { ['records/note/' + file + '.md']: formatRecord(note(file)) },
  });
const connect = (facade, repo, branch = 'main') =>
  facade.connectWithPat({
    ownerRepo: repo.ownerRepo,
    token: 'synthetic-' + repo.ownerRepo.split('/')[1],
    branch,
    remembered: true,
  });
function setup() {
  const A = repository('alpha', 123, 'NOTE_A');
  const B = repository('beta', 456, 'NOTE_B');
  const repos = [A, B];
  const storage = memory();
  const downloads = [];
  const platform = {
    kind: 'web',
    workspace: createMemoryLocalStore(),
    credentials: createCredentialStore({ local: storage, session: memory() }),
    async fetch(url, init) {
      if (url.startsWith('https://api.zotero.org/')) return new Response('[]');
      const vars = url.endsWith('/graphql') ? JSON.parse(init.body).variables : {};
      const target =
        vars.input?.branch?.repositoryNameWithOwner ?? vars.owner + '/' + vars.name;
      const repo = repos.find(
        (r) => url.includes('/repos/' + r.ownerRepo) || target === r.ownerRepo,
      );
      assert.ok(repo, 'unexpected request');
      return repo.fetch(url, init);
    },
    openExternal() {},
    downloadFile: (name, s) => downloads.push(JSON.parse(s)),
    syncLock: { run: (fn) => fn() },
    now: () => 1735200000000,
  };
  const facade = createAppFacade({ platform, storage });
  facade.setAutoSyncEnabled(false);
  return { A, B, facade, storage, repos, downloads, platform };
}
function ids(facade) {
  return facade
    .getState()
    .feed.records.map((r) => r.id)
    .sort();
}
import { workspaceArchive } from '../../lib/domain/backup.ts';
import { emptyWorkspace } from '../../lib/domain/workspace.ts';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { makeReports } from '../../scripts/benchmark-triage.mjs';
const fixture = async (state, source = null) =>
  JSON.stringify(
    await workspaceArchive({
      state,
      conflicts: [],
      exportedAt: note('X').updatedAt,
      source,
      pending: 2,
    }),
  );
test('preview is read-only and stale restore cannot discard edits or follow a workspace switch', async (t) => {
  const { A, B, facade, downloads } = setup();
  t.after(await facade.start());
  await connect(facade, A);
  await facade.exportLocalBackup();
  const file = JSON.stringify(downloads.at(-1));
  const before = await facade.listLocalSnapshots();
  const p = await facade.previewRestore({ file }, 'replace');
  assert.equal(p.diff.records.changed, 0);
  assert.deepEqual(await facade.listLocalSnapshots(), before);
  await facade.actions.saveRecord(note('ADDED'));
  await assert.rejects(facade.confirmRestore(p.id), /变化/);
  assert.deepEqual(ids(facade), ['ADDED', 'NOTE_A']);
  const next = await facade.previewRestore({ file }, 'merge');
  await connect(facade, B);
  await assert.rejects(facade.confirmRestore(next.id), /切换|变化/);
  await assert.rejects(facade.previewRestore({ file }, 'replace'), /归属/);
  assert.deepEqual(ids(facade), ['NOTE_B']);
  assert.equal(B.readFileAtHead('records/note/ADDED.md'), null);
});
test('replace snapshots first, disconnects, stays offline, cancels queued work and protects remote additions or edits on reconnect', async (t) => {
  const { A, facade } = setup();
  t.after(await facade.start());
  await connect(facade, A);
  await facade.createLocalSnapshot();
  const [point] = await facade.listLocalSnapshots();
  await facade.actions.saveRecord(note('EXTRA'));
  await facade.saveZoteroCredentials({
    userId: '123',
    apiKey: 'synthetic_key_example123',
    remembered: true,
  });
  const p = await facade.previewRestore({ snapshot: point.id }, 'replace');
  assert.equal(p.diff.records.onlyHere, 1);
  const before = A.requestLog.length;
  await facade.confirmRestore(p.id);
  assert.equal(A.requestLog.length, before);
  assert.equal(facade.getState().githubConnected, false);
  assert.equal(facade.getState().autoSyncEnabled, false);
  assert.equal(facade.getState().zoteroMode, 'manual');
  assert.equal(facade.getState().credentialStatus.zotero, false);
  assert.deepEqual(ids(facade), ['NOTE_A']);
  assert.ok(facade.getState().pendingEdits > 0);
  const latest = (await facade.listLocalSnapshots()).find(
    (b) => b.reason === 'pre-restore',
  );
  assert.equal(latest.records, 2);
  await assert.rejects(facade.confirmRestore(p.id), /变化/);
  await A.externalCommit({
    'records/note/NEW.md': formatRecord(note('NEW')),
    'records/note/NOTE_A.md': formatRecord({ ...note('NOTE_A'), body: 'Newer remote' }),
  });
  await connect(facade, A);
  assert.deepEqual(ids(facade), ['NEW', 'NOTE_A']);
  assert.equal(facade.getState().conflictsCount, 1);
  assert.match(A.readFileAtHead('records/note/NOTE_A.md'), /Newer remote/);
  assert.match(A.readFileAtHead('records/note/NEW.md'), /Body NEW/);
  assert.equal(A.readFileAtHead('records/note/EXTRA.md'), null);
});
test('partial archives merge only and preview identifies content conflicts, damaged reports and unknown input', async (t) => {
  const { facade, platform } = setup();
  t.after(await facade.start());
  await facade.actions.saveRecord(note('HERE'));
  await facade.actions.saveRecord(note('BOTH'));
  const reports = makeReports(2);
  const state = {
    ...emptyWorkspace(),
    records: { THERE: note('THERE'), BOTH: { ...note('BOTH'), body: 'different' } },
    reports,
  };
  const file = JSON.stringify({
    state,
    conflicts: [],
    exportedAt: note('X').updatedAt,
  });
  await assert.rejects(facade.previewRestore({ file: '{' }, 'replace'));
  await assert.rejects(facade.previewRestore({ file }, 'replace'), /合并/);
  const p = await facade.previewRestore({ file }, 'merge');
  assert.equal(p.conflicts, 1);
  assert.equal(p.partial, true);
  await facade.confirmRestore(p.id);
  assert.deepEqual(ids(facade), ['BOTH', 'HERE', 'THERE']);
  assert.equal(facade.getState().conflictsCount, 1);
  const changed = JSON.parse(file);
  Object.values(changed.state.reports)[0].items[0].body = 'divergent';
  await assert.rejects(
    facade.previewRestore({ file: JSON.stringify(changed) }, 'merge'),
    /报告/,
  );
  const next = await facade.previewRestore(
    { file: await fixture(emptyWorkspace()) },
    'replace',
  );
  await facade.confirmRestore(next.id);
  assert.deepEqual(ids(facade), []);
  assert.deepEqual(platform.workspace.getSnapshot().state.reports, {});
  assert.equal(platform.workspace.getSnapshot().undo.length, 0);
});
test('an IndexedDB error while saving the protection copy aborts the entire replacement, retry starts with a fresh preview', async (t) => {
  const x = setup();
  const platform = {
    ...x.platform,
    workspace: createIndexedDbStore({ factory: new IDBFactory() }),
  };
  const facade = createAppFacade({ platform, storage: x.storage });
  t.after(await facade.start());
  await facade.actions.saveRecord(note('KEEP'));
  const file = await fixture({
    ...emptyWorkspace(),
    records: { IMPORTED: note('IMPORTED') },
  });
  const p = await facade.previewRestore({ file }, 'replace');
  const put = IDBObjectStore.prototype.put;
  const mock = t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    if (this.name === 'backups') throw Error('quota');
    return put.apply(this, args);
  });
  await assert.rejects(facade.confirmRestore(p.id), /quota/);
  mock.mock.restore();
  await platform.workspace.reload();
  assert.deepEqual(Object.keys(platform.workspace.getSnapshot().state.records), [
    'KEEP',
  ]);
  assert.deepEqual(await facade.listLocalSnapshots(), []);
  await facade.confirmRestore((await facade.previewRestore({ file }, 'replace')).id);
  assert.deepEqual(ids(facade), ['IMPORTED']);
  await platform.workspace.reload();
  assert.deepEqual(Object.keys(platform.workspace.getSnapshot().state.records), [
    'IMPORTED',
  ]);
});

import { mergeRestored } from '../../lib/sync/restore-merge.ts';
import { createRestoreActions } from '../../lib/app/restore-actions.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
test('review a live record against an explicit deletion in either direction, without inventing deletes', () => {
  const live = { ...emptyWorkspace(), records: { R: note('R'), S: note('S') } };
  const deleted = {
    ...emptyWorkspace(),
    tombstones: {
      R: {
        id: 'R',
        kind: 'note',
        deletedAt: '2026-12-27T12:00:00.000Z',
        deviceId: 'A',
      },
      T: {
        id: 'T',
        kind: 'note',
        deletedAt: '2026-12-27T12:00:00.000Z',
        deviceId: 'B',
      },
    },
  };
  for (const [a, b] of [
    [live, deleted],
    [deleted, live],
  ]) {
    const m = mergeRestored(a, b);
    assert.deepEqual(m.state.records, live.records);
    assert.deepEqual(m.state.tombstones, { T: deleted.tombstones.T });
    assert.equal(m.conflicts.length, 1);
    assert.equal(m.conflicts[0].local, a.records.R ?? null);
    assert.equal(m.conflicts[0].remote, b.records.R ?? null);
  }
});
test('do not restore during external activity, after cancellation, or if a revision changes inside the write lock', async () => {
  const store = createMemoryLocalStore();
  const active = { store, key: '' };
  let busy = () => false;
  const control = createRestoreActions({
    active: () => active,
    connection: () => ({ ownerRepo: '', branch: 'main' }),
    lock: { run: (fn) => fn() },
    busy: () => busy(),
    detach: () => assert.fail(),
    refresh: () => assert.fail(),
    platform: { now: () => 0 },
  });
  const data = { file: await fixture(emptyWorkspace()) };
  const slow = control.previewRestore(data);
  control.cancelRestore();
  await assert.rejects(slow, /变化/);
  for (const offset of [1, 2]) {
    let calls = 0;
    busy = () => ++calls === offset;
    const p = await control.previewRestore(data);
    await assert.rejects(control.confirmRestore(p.id), /正在同步/);
  }
  busy = () => false;
  const write = store.transact.bind(store);
  store.transact = async (...args) => {
    await write((tx) => tx.putRecord(note('MOMENT')));
    await write(...args);
  };
  await assert.rejects(
    control.confirmRestore((await control.previewRestore(data)).id),
    /变化/,
  );
  assert.ok(store.getSnapshot().state.records.MOMENT);
  assert.deepEqual(await store.listBackups(), []);
});
test('an already open client cannot publish an offline restore using a stale credential', async () => {
  const store = createMemoryLocalStore();
  await store.transact((tx) => tx.updateMeta({ restored: 'offline' }));
  const engine = new SyncEngine({
    store,
    getTransport: () => ({
      getBranchHead: () => assert.fail('exposed offline restore'),
    }),
    lock: { run: (fn) => fn() },
  });
  await assert.rejects(engine.sync(), /重新连接/);
});
