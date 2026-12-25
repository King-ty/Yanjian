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
  id, kind: 'note', title: 'Note ' + id, topic: 'T', url: 'https://example.com/' + id,
  starred: false, updatedAt: '2026-12-25T10:00:00.000Z', links: [], body: 'body',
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
    tx.putDecision(cid, { status: 'dismissed', reason: '太浅', at: '2026-12-25T10:05:00.000Z', deviceId: 'mobile' });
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
  const s3 = createIndexedDbStore({ factory: wipedFactory, dbName: 'wiped-db', journal });
  await s3.open();
  assert.equal(s3.getSnapshot().state.decisions[cid]?.reason, '太浅', 'unsynced decision recovered');
  assert.equal(s3.getSnapshot().state.records.R1?.title, 'Note R1', 'unsynced record recovered');
  assert.ok(s3.getSnapshot().meta.dirtySince !== null, 'recovered edits marked unsynced so they upload next sync');
  s3.close();

  // Clean sync state clears journal.
  const journal2 = createLocalStorageJournal(storage);
  const s4 = createIndexedDbStore({ factory: wipedFactory, dbName: 'wiped-db', journal: journal2 });
  await s4.open();
  await s4.transact((tx) => {
    tx.updateMeta({ dirtySince: null });
  });
  assert.equal(journal.read(), null, 'journal cleared once dirtySince cleared');
  s4.close();
});
