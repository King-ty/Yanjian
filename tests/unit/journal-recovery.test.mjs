import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createLocalStorageJournal } from '../../lib/platform/unsynced-journal.ts';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

const rec = (id) => ({
  id,
  kind: 'note',
  title: 'Note ' + id,
  topic: 'T',
  url: 'https://example.com/' + id,
  starred: false,
  updatedAt: '2026-12-25T10:00:00.000Z',
  links: [],
  body: 'body',
});

test('unsynced journal recovers local edits after simulated IndexedDB wipe, and clears after clean sync', async () => {
  const storage = memoryStorage();
  const journal = createLocalStorageJournal(storage);
  const factory1 = new IDBFactory();
  const dbName = 'journal-db-test';

  const s1 = createIndexedDbStore({ factory: factory1, dbName, journal });
  await s1.open();
  const cid = 'AUTO-2026-12-25-daily-0123456789abcdef';
  await s1.transact((tx) => {
    tx.putDecision(cid, {
      status: 'dismissed',
      reason: '太浅',
      at: '2026-12-25T10:05:00.000Z',
      deviceId: 'mobile',
    });
    tx.putRecord(rec('R1'));
  });
  assert.ok(journal.read(), 'journal populated while unsynced');

  // Normal reopen with intact IDB must NOT re-apply or bump revision.
  const s2 = createIndexedDbStore({ factory: factory1, dbName, journal });
  await s2.open();
  assert.equal(s2.getSnapshot().revision, s1.getSnapshot().revision);
  s1.close();
  s2.close();

  // Simulate Safari ITP clearing IndexedDB: brand-new empty IDBFactory, same localStorage journal.
  const wipedFactory = new IDBFactory();
  const s3 = createIndexedDbStore({
    factory: wipedFactory,
    dbName: 'wiped-db',
    journal,
  });
  await s3.open();
  assert.equal(
    s3.getSnapshot().state.decisions[cid]?.reason,
    '太浅',
    'unsynced decision recovered',
  );
  assert.equal(
    s3.getSnapshot().state.records.R1?.title,
    'Note R1',
    'unsynced record recovered',
  );
  assert.ok(
    s3.getSnapshot().meta.dirtySince !== null,
    'recovered edits marked unsynced so they upload next sync',
  );
  s3.close();

  // Clean sync state clears journal.
  const journal2 = createLocalStorageJournal(storage);
  const s4 = createIndexedDbStore({
    factory: wipedFactory,
    dbName: 'wiped-db',
    journal: journal2,
  });
  await s4.open();
  await s4.transact((tx) => {
    tx.updateMeta({ dirtySince: null });
  });
  assert.equal(journal.read(), null, 'journal cleared once dirtySince cleared');
  s4.close();
});

async function fixture() {
  const factory = new IDBFactory();
  const storage = memoryStorage();
  const key = 'test-journal';
  const journal = createLocalStorageJournal(storage, key);
  const open = async () => {
    const store = createIndexedDbStore({ factory, journal });
    await store.open();
    return store;
  };
  const original = await open();
  await original.transact((tx) => {
    tx.setInterests('before');
    tx.putRecord(rec('OLD'));
  });
  const saved = storage.getItem(key);
  return {
    original,
    open,
    journal,
    replay: (legacy = false) => {
      const stale = JSON.parse(saved);
      if (legacy) delete stale.revision;
      storage.setItem(key, JSON.stringify(stale));
    },
  };
}

for (const legacy of [false, true]) {
  test(
    'a delayed journal removal cannot undo a committed restore, legacy=' + legacy,
    async () => {
      const { original, open, journal, replay } = await fixture();
      await original.transact(
        (tx) => {
          tx.setInterests('restored');
          tx.deleteRecord('OLD');
          tx.updateMeta({ restored: 'offline', dirtySince: 100 });
        },
        { remote: true, forceBackup: true, reason: 'pre-restore' },
      );
      assert.equal(journal.read(), null);
      const revision = original.getSnapshot().revision;
      original.close();
      // A force-stop can persist IndexedDB before WebView flushes removeItem.
      replay(legacy);
      const fresh = await open();
      assert.equal(fresh.getSnapshot().state.interests, 'restored');
      assert.equal(fresh.getSnapshot().state.records.OLD, undefined);
      assert.equal(fresh.getSnapshot().revision, revision);
      assert.equal((await fresh.listBackups()).length, 1);
      await fresh.transact((tx) => tx.setInterests('later'));
      assert.equal(journal.read().interests, 'later');
      assert.deepEqual(journal.read().records, {});
      fresh.close();
      const again = await open();
      assert.equal(again.getSnapshot().state.interests, 'later');
      assert.equal(again.getSnapshot().revision, revision + 1);
      again.close();
    },
  );
}

test('older journal writes cannot undo newer committed edits or a clean sync', async () => {
  const { original, open, replay, journal } = await fixture();
  assert.equal(journal.read().revision, original.getSnapshot().revision);
  await original.transact((tx) => tx.setInterests('second'));
  let revision = original.getSnapshot().revision;
  original.close();
  replay();
  const dirty = await open();
  assert.equal(dirty.getSnapshot().state.interests, 'second');
  assert.equal(dirty.getSnapshot().revision, revision);
  await dirty.transact((tx) => tx.updateMeta({ dirtySince: null }), { remote: true });
  revision = dirty.getSnapshot().revision;
  dirty.close();
  replay();
  const clean = await open();
  assert.equal(clean.getSnapshot().state.interests, 'second');
  assert.equal(clean.getSnapshot().revision, revision);
  assert.equal(clean.getSnapshot().meta.dirtySince, null);
  clean.close();
});

test('lost clear after a clean sync does not leave a stale recovery copy', async () => {
  const { original, open, replay, journal } = await fixture();
  await original.transact((tx) => tx.updateMeta({ dirtySince: null }), {
    remote: true,
  });
  original.close();
  replay();
  const clean = await open();
  assert.equal(journal.read(), null);
  assert.equal(clean.getSnapshot().meta.dirtySince, null);
  clean.close();
});

test('a concurrent restore wins against a recovery that has not acquired its transaction', async () => {
  const factory = new IDBFactory();
  const writer = createIndexedDbStore({ factory });
  await writer.open();
  const storage = memoryStorage();
  const journal = createLocalStorageJournal(storage);
  journal.recordDelta({ interests: 'previous' }, 1);
  let writing;
  const reader = createIndexedDbStore({
    factory,
    journal: {
      ...journal,
      read: () => {
        const data = journal.read();
        writing = writer.transact(
          (tx) => {
            tx.setInterests('restored by another tab');
            tx.updateMeta({ restored: 'offline', dirtySince: 100 });
          },
          { remote: true, reason: 'pre-restore', forceBackup: true },
        );
        return data;
      },
    },
  });
  await reader.open();
  await writing;
  assert.equal(reader.getSnapshot().state.interests, 'restored by another tab');
  assert.equal(reader.getSnapshot().revision, writer.getSnapshot().revision);
  writer.close();
  reader.close();
});
