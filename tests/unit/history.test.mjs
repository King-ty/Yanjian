import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { expiredBackups, historyLimitBytes } from '../../lib/platform/history.ts';
import {
  backupAfterEdits,
  saveIfChanged,
  createBackupActions,
} from '../../lib/app/backup-actions.ts';
import { openBackup } from '../../lib/domain/backup.ts';
test('current and historical backup exports propagate asynchronous storage errors', async (t) => {
  const store = createMemoryLocalStore();
  await store.open();
  t.after(() => store.close());
  const session = { store, key: '' };
  const actions = createBackupActions({
    active: () => session,
    connection: () => ({ ownerRepo: '', branch: 'main' }),
    platform: { now: Date.now, downloadFile: async () => { throw new Error('disk full'); } },
  });
  await actions.createLocalSnapshot();
  const [row] = await actions.listLocalSnapshots();
  await assert.rejects(actions.exportLocalBackup(), /disk full/);
  await assert.rejects(actions.exportLocalBackup(row.id), /disk full/);
  assert.equal((await actions.listLocalSnapshots())[0].id, row.id);
});

const row = (id) => ({
  id,
  title: 'Data ' + id,
  body: '资料内容',
  topic: 'Topic',
  url: '',
  starred: true,
  links: [],
  kind: 'paper',
  updatedAt: '2026-12-27T11:00:00.000Z',
});
test('retention keeps recent checkpoints plus one per older day and week, with a byte cap and a protected newest item', () => {
  assert.deepEqual(expiredBackups([], 'missing'), []);
  const noon = Date.UTC(2026, 11, 27, 12);
  const backups = Array.from({ length: 600 }, (_, i) => ({
    id: String(i),
    at: noon - i * 3_600_000,
    bytes: 100,
  }));
  const expired = new Set(expiredBackups(backups, '0'));
  assert.ok(expired.size >= 570);
  for (let i = 0; i < 12; i++) assert.ok(!expired.has(String(i)));
  assert.ok(expired.has('15'));
  assert.ok(!expired.has('24') || !expired.has('13'));
  assert.ok(backups.some((b, i) => i > 400 && !expired.has(b.id)));
  const full = backups.slice(0, 4).map((b) => ({ ...b, bytes: historyLimitBytes + 1 }));
  assert.deepEqual(expiredBackups(full, '3').sort(), ['0', '1', '2']);
});
for (const [name, make] of [
  ['memory', () => createMemoryLocalStore()],
  ['indexed', () => createIndexedDbStore({ factory: new IDBFactory() })],
])
  test(
    name +
      ' manual, protective and periodic snapshots preserve original conflicts, status, contents and sizes',
    async (t) => {
      const store = make();
      await store.open();
      t.after(() => store.close());
      const saved = [];
      const session = { store, key: '', credentials: {} };
      const actions = createBackupActions({
        active: () => session,
        connection: () => ({ ownerRepo: '', branch: 'main' }),
        platform: {
          downloadFile: (name, s) => saved.push(JSON.parse(s)),
          now: () => Date.now(),
        },
      });
      const conflicts = [
        {
          id: 'preferences:interests',
          entityId: 'interests',
          collection: 'preferences',
          base: null,
          remote: 'remote',
          local: 'offline',
        },
      ];
      await store.transact((tx) => {
        tx.putRecord(row('FIRST'));
        tx.setConflicts(conflicts);
      });
      const pending = store.getSnapshot().meta.pendingEdits;
      await actions.createLocalSnapshot();
      const [info] = await actions.listLocalSnapshots();
      assert.equal(info.records, 1);
      assert.equal(info.reports, 0);
      assert.ok(info.bytes > 100);
      assert.equal(info.pending, pending);
      assert.equal(store.getSnapshot().meta.pendingEdits, pending);
      assert.equal(await saveIfChanged(store, info.at + 1900000), false);
      await store.transact((tx) => tx.putRecord(row('TWO')));
      assert.equal(await saveIfChanged(store, info.at + 100), false);
      assert.equal(await saveIfChanged(store, info.at + 1900000), true);
      await store.transact((tx) => tx.deleteRecord('TWO'), {
        forceBackup: true,
        reason: 'delete',
      });
      assert.equal((await actions.listLocalSnapshots()).length, 3);
      await actions.exportLocalBackup(info.id);
      const opened = await openBackup(JSON.stringify(saved[0]));
      assert.deepEqual(opened.state.records, { FIRST: row('FIRST') });
      assert.deepEqual(opened.conflicts, conflicts);
      assert.equal(opened.pending, pending);
      assert.equal(opened.source, null);
      assert.equal(await store.readBackupRow('gone'), null);
      await assert.rejects(actions.exportLocalBackup('gone'), /快照/);
      assert.equal(saved.length, 1);
    },
  );

test('periodic history coalesces changes and does not outlive the workspace', async (t) => {
  const store = createMemoryLocalStore();
  const timers = [];
  t.mock.method(globalThis, 'setTimeout', (f, ms) => {
    timers.push({ f, ms });
    return timers.length;
  });
  const clear = t.mock.method(globalThis, 'clearTimeout', () => {});
  const history = backupAfterEdits(store, Date.now);
  assert.equal(timers.length, 0);
  await store.transact((tx) => tx.putRecord(row('A')));
  history.request();
  history.request();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 900000);
  timers[0].f();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await store.listBackups()).length, 1);
  history.request();
  history.stop();
  assert.equal(clear.mock.callCount(), 1);
  history.request();
  assert.equal(timers.length, 2);
  await store.transact((tx) => tx.putRecord(row('B')));
  assert.equal(await saveIfChanged(store, Date.now() + 2e6, () => false), false);
  const write = store.transact.bind(store);
  store.transact = async (fn, opts) => {
    await write((tx) => tx.putRecord(row('C')));
    return write(fn, opts);
  };
  await assert.rejects(saveIfChanged(store, Date.now() + 2e6), /资料已变化/);
});
test('a late history selection cannot be exported or listed in a different workspace', async () => {
  const store = createMemoryLocalStore();
  await store.transact(() => {}, { forceBackup: true });
  const [info] = await store.listBackups();
  let selected = { store, key: '' };
  const other = { store: createMemoryLocalStore(), key: '' };
  const actions = createBackupActions({
    active: () => selected,
    platform: { now: Date.now, downloadFile: () => assert.fail('retired export') },
    connection: () => null,
  });
  const exporting = actions.exportLocalBackup(info.id);
  const listing = actions.listLocalSnapshots();
  selected = other;
  await Promise.all([
    assert.rejects(exporting, /工作区已切换/),
    assert.rejects(listing, /工作区已切换/),
  ]);
});
