import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createCredentialStore, normalizePastedToken } from '../../lib/platform/credentials.ts';
import { createNavigatorLock, LockBusyError } from '../../lib/platform/locks.ts';
import { createWorkspaceEvents } from '../../lib/platform/events.ts';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

test('IndexedDB local store persists per-entity transactions atomically and across reopen', async (t) => {
  const factory = new IDBFactory();
  const dbName = 'test-db-' + crypto.randomUUID();
  const store = createIndexedDbStore({ factory, dbName });
  await store.open();

  await store.transact((tx) => {
    tx.putDecision('AUTO-2026-12-25-daily-0123456789abcdef', {
      status: 'dismissed',
      reason: '太浅',
      at: '2026-12-25T10:00:00.000Z',
      deviceId: 'd1',
    });
  });

  assert.equal(Object.keys(store.getSnapshot().state.decisions).length, 1);
  assert.equal(store.getSnapshot().meta.dirtySince !== null, true);

  // Mutator throwing midway must roll back both memory cache and disk.
  await assert.rejects(
    store.transact((tx) => {
      tx.putDecision('AUTO-2026-12-25-daily-ffffffffffffffff', {
        status: 'dismissed',
        reason: 'x',
        at: '2026-12-25T11:00:00.000Z',
        deviceId: 'd1',
      });
      throw new Error('boom');
    }),
    /boom/,
  );
  assert.equal(Object.keys(store.getSnapshot().state.decisions).length, 1);

  // Force backup before next change.
  await store.transact(
    (tx) => {
      tx.deleteDecision('AUTO-2026-12-25-daily-0123456789abcdef');
    },
    { forceBackup: true, reason: 'unit-test' },
  );
  assert.equal(Object.keys(store.getSnapshot().state.decisions).length, 0);
  const backups = await store.listBackups();
  assert.equal(backups.length, 1);
  const restored = await store.readBackup(backups[0].id);
  assert.equal(Object.keys(restored.decisions).length, 1);

  // Reopen a brand-new store instance against the same IndexedDB factory.
  const store2 = createIndexedDbStore({ factory, dbName });
  await store2.open();
  assert.deepEqual(store2.getSnapshot().state.decisions, store.getSnapshot().state.decisions);
  assert.equal(store2.getSnapshot().revision, store.getSnapshot().revision);
  store.close();
  store2.close();
});

test('credentials never persist unremembered tokens to localStorage and guard against stale generation', () => {
  const local = memoryStorage();
  const session = memoryStorage();
  const store = createCredentialStore({ local, session });

  const saved1 = store.save('github', { token: 'ghp_secret_one', remembered: true });
  assert.ok(local.getItem('yanjian.cred.v1.github').includes('ghp_secret_one'));
  assert.equal(store.isCurrent('github', saved1.generation), true);

  const saved2 = store.save('github', { token: 'ghp_secret_session', remembered: false });
  // Old remembered token must be gone from localStorage, new token must NOT be in localStorage.
  assert.equal(local.dump()['yanjian.cred.v1.github'].includes('ghp_secret_session'), false);
  assert.equal(local.getItem('yanjian.cred.v1.github').includes('ghp_secret_one'), false);
  assert.equal(store.read('github').token, 'ghp_secret_session');

  // Simulate full page reload in same tab session: new store instance over same Storage objects.
  const reloaded = createCredentialStore({ local, session });
  assert.equal(reloaded.read('github').token, 'ghp_secret_session');

  // Clear invalidates old generation even though token field is removed.
  store.clear('github');
  assert.equal(store.read('github').token, '');
  assert.equal(store.isCurrent('github', saved2.generation), false);

  assert.throws(() => normalizePastedToken('ghp_bad\ntoken'), /空格|换行/);
  assert.equal(normalizePastedToken('  token=ghp_ok_123  '), 'ghp_ok_123');
});

test('navigator lock and workspace events enforce exclusivity and cross-window notification', async () => {
  let held = false;
  const fakeLocks = {
    async request(_name, _opts, cb) {
      if (held) return cb(null);
      held = true;
      try {
        return await cb({});
      } finally {
        held = false;
      }
    },
  };
  const lock = createNavigatorLock('test-lock', fakeLocks);
  let inside = false;
  const first = lock.run(async () => {
    assert.equal(inside, false);
    inside = true;
    await assert.rejects(lock.run(async () => {}), (e) => e instanceof LockBusyError);
    inside = false;
  });
  await first;

  const messages = [];
  class FakeChannel {
    constructor() {
      FakeChannel.instances.push(this);
      this.listeners = [];
    }
    postMessage(data) {
      messages.push(data);
      for (const inst of FakeChannel.instances) {
        if (inst !== this) for (const fn of inst.listeners) fn({ data });
      }
    }
    addEventListener(_t, fn) { this.listeners.push(fn); }
    removeEventListener() {}
    close() {}
  }
  FakeChannel.instances = [];

  const chA = createWorkspaceEvents('test', { Channel: FakeChannel, windowId: 'wA' });
  const chB = createWorkspaceEvents('test', { Channel: FakeChannel, windowId: 'wB' });
  let bNotified = 0;
  chB.subscribe(() => bNotified++);
  chA.announce();
  assert.equal(bNotified, 1, 'other tab is notified');
  chB.close();
  chA.close();
  void messages;
});
