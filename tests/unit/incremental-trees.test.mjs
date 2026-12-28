import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { formatRecord } from '../../lib/domain/records.ts';
import { makeReports } from '../../scripts/benchmark-triage.mjs';

const rec = (id, kind = 'paper') => ({
  id,
  kind,
  title: 'Study ' + id,
  topic: 'Test',
  url: 'https://example.com/' + id,
  body: 'research ' + id,
  links: [],
  starred: false,
  updatedAt: '2026-10-01T00:00:00.000Z',
});
const files = () => ({
  'records/paper/R1.md': formatRecord(rec('R1')),
  'records/note/R2.md': formatRecord(rec('R2', 'note')),
  ...Object.fromEntries(
    Object.entries(makeReports(8)).map(([p, r]) => [p, JSON.stringify(r)]),
  ),
});
async function setup(
  t,
  fake = createFakeGitHub({ initialFiles: files() }),
  factory = new IDBFactory(),
  expectedRepoId = 123456,
) {
  const store = createIndexedDbStore({ factory });
  await store.open();
  t.after(() => store.close());
  const transport = createGitHubTransport({
    ownerRepo: fake.ownerRepo,
    token: 'synthetic',
    fetchImpl: fake.fetch,
  });
  const engine = new SyncEngine({
    store,
    getTransport: () => transport,
    expectedRepoId,
    sleep: async () => {},
    lock: { run: (fn) => fn() },
  });
  return { fake, store, transport, engine, factory };
}
const trees = (fake) =>
  fake.requestLog
    .filter((x) => x.url.includes('/git/trees/'))
    .map((x) => x.url.split('/').at(-1));
const bodies = (fake) => fake.requestLog.filter((x) => x.url.includes('/contents/'));
const clear = (fake) => {
  fake.requestLog.length = 0;
};
test('same verified head has one request, no blobs and no local revision, even after a cold reopen', async (t) => {
  const { engine, store, fake, factory } = await setup(t);
  await engine.sync();
  for (const device of [{ engine, store }, await setup(t, fake, factory)]) {
    const version = device.store.getSnapshot().revision;
    clear(fake);
    let emitted = 0;
    device.store.subscribe(() => emitted++);
    assert.equal((await device.engine.sync()).status, 'noop');
    assert.equal(fake.requestLog.length, 1);
    assert.match(fake.requestLog[0].url, /git\/ref\/heads\/main$/);
    assert.equal(bodies(fake).length, 0);
    assert.equal(device.store.getSnapshot().revision, version);
    assert.equal(emitted, 0);
  }
});
test('only changed directories are enumerated and deleted or renamed paths match a full read', async (t) => {
  const { fake, transport, engine, store } = await setup(t);
  await engine.sync();
  const oldHead = fake.head();
  const changed = {
    'records/paper/R1.md': null,
    'records/paper/R3.md': formatRecord(rec('R3')),
  };
  const next = await fake.externalCommit(changed);
  const dirs = {};
  const old = await transport.listTrackedPaths(oldHead, { directories: dirs });
  const fresh = await transport.listTrackedPaths(next);
  clear(fake);
  const saved = {};
  const incremental = await transport.listTrackedPaths(next, {
    directories: saved,
    previous: { directories: dirs, files: Object.fromEntries(old) },
  });
  assert.deepEqual(incremental, fresh);
  assert.equal(incremental.has('records/paper/R1.md'), false);
  assert.equal(incremental.has('records/paper/R3.md'), true);
  assert.equal(trees(fake).length, 3);
  assert.equal(saved['records/note'], dirs['records/note']);
  clear(fake);
  await engine.sync();
  assert.ok(!trees(fake).includes(dirs['records/note']));
  assert.ok(!trees(fake).includes(dirs.inbox));
  assert.equal(store.getSnapshot().base.state.records.R3.title, 'Study R3');
  const other = await setup(t, fake);
  await other.engine.sync();
  assert.deepEqual(
    other.store.getSnapshot().base.state,
    store.getSnapshot().base.state,
  );
});
test('broken cached maps must be rebuilt from the pinned head, never accepted as a no-op', async (t) => {
  const { fake, store, engine } = await setup(t);
  await engine.sync();
  for (const damage of [
    (b) => delete b.fileShas['records/paper/R1.md'],
    (b) => delete b.state.records.R1,
    (b) => (b.cache.directories.inbox = 'x'),
  ]) {
    const old = structuredClone(store.getSnapshot().base);
    damage(old);
    await store.transact((tx) => tx.setBase(old), { remote: true });
    clear(fake);
    await engine.sync();
    assert.ok(trees(fake).length > 0);
    assert.ok(bodies(fake).some((x) => x.url.includes('R1.md')));
    assert.ok(store.getSnapshot().base.fileShas['records/paper/R1.md']);
    assert.ok(store.getSnapshot().base.state.records.R1);
  }
});
test('a local edit while awaiting the head is included, and a concurrent remote write is merged after CAS retry', async (t) => {
  const { fake, engine, store, transport } = await setup(t);
  await engine.sync();
  const head = transport.getBranchHead;
  transport.getBranchHead = async (name) => {
    transport.getBranchHead = head;
    await store.transact((tx) => tx.putRecord(rec('LOCAL')));
    return head(name);
  };
  fake.hooks.beforeCommitMutation = () =>
    fake.externalCommit({ 'records/paper/OTHER.md': formatRecord(rec('OTHER')) });
  const result = await engine.sync();
  assert.equal(result.status, 'synced');
  assert.ok(fake.readFileAtHead('records/paper/LOCAL.md'));
  assert.ok(fake.readFileAtHead('records/paper/OTHER.md'));
  assert.ok(store.getSnapshot().state.records.OTHER);
  assert.equal(store.getSnapshot().meta.dirtySince, null);
});
test('scope mismatch and private checks run before mixing new data with an old cache', async (t) => {
  const { fake, engine, factory, store } = await setup(t);
  await engine.sync();
  const other = await setup(t, fake, factory, 456);
  await assert.rejects(other.engine.sync(), /数字 ID/);
  const replacement = createFakeGitHub({ initialFiles: files(), privateRepo: false });
  const device = await setup(t, replacement, factory);
  await replacement.externalCommit({
    'records/paper/PRIVATE.md': formatRecord(rec('PRIVATE')),
  });
  await assert.rejects(device.engine.sync(), /私有/);
  assert.equal(bodies(replacement).length, 0);
  assert.equal(store.getSnapshot().state.records.PRIVATE, undefined);
});

test('dirty edits, unresolved conflicts and ambiguous commits bypass the clean return', async (t) => {
  const { fake, store, engine } = await setup(t);
  await engine.sync();
  await store.transact((tx) => tx.putRecord(rec('ADDED')));
  clear(fake);
  assert.ok((await engine.sync()).pushedFiles > 0);
  assert.equal(trees(fake).length, 0);
  assert.ok(fake.readFileAtHead('records/paper/ADDED.md'));
  await store.transact(
    (tx) =>
      tx.setConflicts([
        {
          collection: 'records',
          id: 'records:R1',
          entityId: 'R1',
          local: rec('R1'),
          base: null,
          remote: rec('R1'),
        },
      ]),
    { remote: true },
  );
  clear(fake);
  assert.equal((await engine.sync()).conflictCount, 1);
  assert.ok(fake.requestLog.length > 1);
  await store.transact(
    (tx) => {
      tx.setConflicts([]);
      tx.updateMeta({ unverifiedOps: ['lost'] });
    },
    { remote: true },
  );
  clear(fake);
  await engine.sync();
  assert.ok(fake.requestLog.some((x) => x.url.includes('/commits?')));
  assert.equal(store.getSnapshot().meta.unverifiedOps.length, 0);
});
test('a truncated directory cannot replace the prior snapshot or mark it current', async (t) => {
  const { fake, store, engine } = await setup(t);
  await engine.sync();
  const last = store.getSnapshot();
  await fake.externalCommit({ 'records/paper/NEW.md': formatRecord(rec('NEW')) });
  fake.hooks.onRequest = ({ url }) =>
    url.includes('/git/trees/')
      ? new Response(JSON.stringify({ tree: [], truncated: true }))
      : null;
  await assert.rejects(engine.sync(), /Tree read/);
  assert.equal(store.getSnapshot(), last);
  fake.hooks.onRequest = undefined;
  await engine.sync();
  assert.equal(store.getSnapshot().state.records.NEW.title, 'Study NEW');
});

test('a revision change inside the merge write lock keeps local bytes and creates an explicit conflict', async (t) => {
  const { fake, store, engine, transport } = await setup(t);
  await engine.sync();
  await fake.externalCommit({
    'records/paper/R1.md': formatRecord({ ...rec('R1'), body: 'REMOTE' }),
  });
  const read = transport.readFilesAt;
  transport.readFilesAt = async (...args) => {
    const result = await read(...args);
    await store.reload();
    return result;
  };
  const write = store.transact.bind(store);
  let once = true;
  store.transact = async (mutator, opts) => {
    if (once && opts?.reason === 'pre-merge-sync') {
      once = false;
      await write((tx) => {
        tx.putRecord({ ...rec('R1'), body: 'LOCAL' });
        tx.putRecord(rec('RACE'));
      });
    }
    return write(mutator, opts);
  };
  await engine.sync();
  assert.equal(once, false);
  assert.ok(fake.readFileAtHead('records/paper/RACE.md'));
  assert.ok(fake.readFileAtHead('records/paper/R1.md').includes('REMOTE'));
  const conflict = store.getSnapshot().conflicts.find((c) => c.entityId === 'R1');
  assert.equal(conflict.local.body, 'LOCAL');
  assert.equal(conflict.remote.body, 'REMOTE');
});
test('malformed immutable content cannot grant the one-request shortcut', async (t) => {
  const fake = createFakeGitHub({
    initialFiles: { ...files(), 'inbox/2026-12-25-agent-bad.json': 'not json' },
  });
  const { store, engine } = await setup(t, fake);
  await engine.sync();
  assert.equal(store.getSnapshot().base.cache, undefined);
  clear(fake);
  await engine.sync();
  assert.ok(trees(fake).length > 0);
});

test('a remote tombstone and a new path converge to the same snapshot as a new device', async (t) => {
  const { fake, store, engine } = await setup(t);
  await engine.sync();
  await fake.externalCommit({
    'records/note/R2.md': null,
    'data/tombstones.json': JSON.stringify({
      version: 1,
      items: [
        {
          id: 'R2',
          kind: 'note',
          deletedAt: '2026-12-26T12:00:00.000Z',
          deviceId: 'other',
        },
      ],
    }),
    'records/note/MOVED.md': formatRecord(rec('MOVED', 'note')),
  });
  await engine.sync();
  const fresh = await setup(t, fake);
  await fresh.engine.sync();
  assert.equal(store.getSnapshot().state.records.R2, undefined);
  assert.equal(fake.readFileAtHead('records/note/R2.md'), null);
  assert.deepEqual(store.getSnapshot().state, fresh.store.getSnapshot().state);
});

test('a changed record body still refreshes the desk even if the preview is identical', async (t) => {
  const { engine, store, fake } = await setup(t);
  await engine.sync();
  const original = store.getSnapshot().state.records.R1;
  await store.transact((tx) =>
    tx.putRecord({ ...original, body: original.body + ' additional text' }),
  );
  const result = await engine.sync();
  assert.ok(result.pushedFiles >= 2);
  assert.match(fake.readFileAtHead('records/paper/R1.md'), /additional text/);
  assert.equal(
    store.getSnapshot().base.state.records.R1.body,
    original.body + ' additional text',
  );
});

test('remote-only report deletion, directory move and validated replacement converge on warm, cold and fresh clients', async (t) => {
  const [path, report] = Object.entries(makeReports(2))[0];
  const other = 'inbox/2026/12/25/agent-source0.json';
  const initial = JSON.stringify(report);
  const fake = createFakeGitHub({ initialFiles: { [path]: initial } });
  const { engine, store, factory } = await setup(t, fake);
  await engine.sync();
  const replacement = structuredClone(report);
  replacement.items[0].title = 'Corrected title';
  const changed = JSON.stringify(replacement);
  const run = async (device, patch, expected) => {
    await fake.externalCommit(patch);
    clear(fake);
    await device.engine.sync();
    assert.deepEqual(device.store.getSnapshot().state.reports, expected);
    const clean = await setup(t, fake);
    await clean.engine.sync();
    assert.deepEqual(clean.store.getSnapshot().state.reports, expected);
    const fresh = await setup(t, fake, factory);
    await fresh.engine.sync();
    assert.deepEqual(fresh.store.getSnapshot().state.reports, expected);
    const inbox = Object.fromEntries(
      Object.entries(fake.filesAtHead()).filter(([name]) => name.startsWith('inbox/')),
    );
    assert.deepEqual(
      inbox,
      Object.fromEntries(
        Object.entries(expected).map(([name, r]) => [name, JSON.stringify(r)]),
      ),
    );
    clear(fake);
    const rev = fresh.store.getSnapshot().revision;
    assert.equal((await fresh.engine.sync()).status, 'noop');
    assert.equal(fresh.store.getSnapshot().revision, rev);
    assert.equal(fake.requestLog.length, 1);
    return fresh;
  };
  const moved = await run(
    { engine, store },
    { [path]: null, [other]: initial },
    { [other]: report },
  );
  const history = await store.listBackups();
  assert.ok(history.length > 0, 'protect an inbox-only workspace before removal');
  assert.deepEqual((await store.readBackup(history[0].id)).reports, { [path]: report });
  const newer = await run(moved, { [other]: changed }, { [other]: replacement });
  await run(newer, { [other]: null }, {});
  assert.equal(fake.readFileAtHead(other), null);
});

test('preserve independent local reports, edits, decisions and undo data across remote removal', async (t) => {
  const { store, engine, fake } = await setup(t);
  await engine.sync();
  const [[path, r]] = Object.entries(store.getSnapshot().state.reports);
  const extra = { ...r, task: 'agent-extra' };
  const other = 'inbox/2026-12-25-agent-extra.json';
  const note = rec('USER', 'note');
  const id = 'AUTO-2026-12-25-agent-source0-1';
  const decision = {
    status: 'dismissed',
    reason: 'Local review',
    deviceId: 'device',
    at: '2026-12-25T05:30:00Z',
  };
  await store.transact((tx) => {
    tx.putRecord(note);
    tx.putDecision(id, decision);
    tx.addReport(other, extra);
    tx.setUndo([
      {
        key: 'local',
        kind: 'dismiss',
        label: 'Paper',
        decisions: [{ id, after: decision }],
      },
    ]);
  });
  await fake.externalCommit({ [path]: null });
  await engine.sync();
  const after = store.getSnapshot();
  assert.deepEqual(after.state.reports, { [other]: extra });
  assert.deepEqual(after.state.records.USER, note);
  assert.deepEqual(after.state.decisions[id], decision);
  assert.equal(after.undo[0].key, 'local');
  assert.equal(fake.readFileAtHead(other), null);
  assert.equal(fake.readFileAtHead(path), null);
});

test('malformed replacements cannot wipe a cached report or become the new trusted base', async (t) => {
  const { store, engine, fake } = await setup(t);
  await engine.sync();
  const [[path, report]] = Object.entries(store.getSnapshot().state.reports);
  const before = store.getSnapshot().base.headOid;
  await fake.externalCommit({ [path]: 'not-json' });
  const commits = fake.commitCount();
  await assert.rejects(engine.sync(), /同名报告/);
  assert.equal(fake.commitCount(), commits);
  assert.equal(store.getSnapshot().base.headOid, before);
  assert.deepEqual(store.getSnapshot().state.reports[path], report);
  await fake.externalCommit({ [path]: null });
  await engine.sync();
  assert.equal(store.getSnapshot().state.reports[path], undefined);
});

test('a local divergence is protected even if a remote file was removed or replaced', async (t) => {
  const { store, engine, fake } = await setup(t);
  await engine.sync();
  const [[path, report]] = Object.entries(store.getSnapshot().state.reports);
  const local = { ...report, items: report.items.slice(0, 1) };
  await store.transact((tx) => tx.restoreReports({ [path]: local }));
  await fake.externalCommit({
    [path]: JSON.stringify({ ...report, items: report.items.slice(0, 2) }),
  });
  await assert.rejects(engine.sync(), /同名报告/);
  assert.deepEqual(store.getSnapshot().state.reports[path], local);
  await fake.externalCommit({ [path]: null });
  await engine.sync();
  assert.deepEqual(store.getSnapshot().state.reports[path], local);
  assert.equal(fake.readFileAtHead(path), null);
});

test('the merge transaction rechecks protected report content after an edit from a second tab', async (t) => {
  const { store, engine, fake } = await setup(t);
  await engine.sync();
  const [[path, report]] = Object.entries(store.getSnapshot().state.reports);
  await fake.externalCommit({ [path]: null });
  const own = { ...report, items: report.items.slice(0, 1) };
  const write = store.transact.bind(store);
  let entered = false;
  store.transact = async (mutator, opts) => {
    if (!entered && opts?.reason === 'pre-merge-sync') {
      entered = true;
      await write((tx) => tx.restoreReports({ [path]: own }));
    }
    return write(mutator, opts);
  };
  await engine.sync();
  assert.ok(entered);
  assert.deepEqual(store.getSnapshot().state.reports[path], own);
  assert.equal(fake.readFileAtHead(path), null);
});

test('a brand new remote file conflicting with an untracked local report must stop before replacing either copy', async (t) => {
  const { store, engine, fake } = await setup(t);
  await engine.sync();
  const path = 'inbox/2026-12-25-agent-new.json';
  const local = { ...Object.values(makeReports(1))[0], task: 'agent-new' };
  await store.transact((tx) => tx.addReport(path, local));
  const remote = JSON.stringify({ ...local, items: [] });
  await fake.externalCommit({ [path]: remote });
  await assert.rejects(engine.sync(), /同名报告/);
  assert.deepEqual(store.getSnapshot().state.reports[path], local);
  assert.equal(fake.readFileAtHead(path), remote);
});
