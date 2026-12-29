import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSyncSchedule,
  getSyncSchedule,
  saveSyncSchedule,
  scheduleActions,
  validInterval,
} from '../../lib/app/sync-schedule.ts';
import { NOTIFY_SETTINGS_KEY } from '../../lib/app/notification-coordinator.ts';
import { createSyncCoordinator } from '../../lib/app/sync-coordinator.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}
test('sync and reminders share times while switches stay independent', () => {
  const s = storage();
  const initial = {
    minutes: 10,
    checkRemote: false,
    daily: true,
    times: ['09:00', '20:00'],
  };
  assert.deepEqual(getSyncSchedule(s), initial);
  assert.deepEqual(getSyncSchedule({ getItem: () => '{' }), initial);
  assert.deepEqual(getSyncSchedule({ getItem: () => 'null' }), initial);
  for (const minutes of [0, -1, 0.5, '2', NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.equal(validInterval(minutes), false);
    assert.throws(() => saveSyncSchedule(s, { minutes }));
  }
  for (const patch of [
    { daily: 0 },
    { checkRemote: 1 },
    { times: [] },
    { times: ['24:00'] },
  ])
    assert.throws(() => saveSyncSchedule(s, patch));
  const existing = { watchEnabled: false, includeTitles: true, times: ['09:00'] };
  s.setItem(NOTIFY_SETTINGS_KEY, JSON.stringify(existing));
  let changed = 0,
    refresh = 0;
  const api = scheduleActions(
    s,
    () => changed++,
    () => refresh++,
  );
  api.setSyncSchedule({ minutes: 3, daily: false, checkRemote: true });
  assert.deepEqual(JSON.parse(s.getItem(NOTIFY_SETTINGS_KEY)), existing);
  api.setSyncSchedule({ times: ['12:00', '07:01', '07:01'] });
  assert.deepEqual(api.getSyncSchedule(), {
    minutes: 3,
    daily: false,
    checkRemote: true,
    times: ['07:01', '12:00'],
  });
  assert.deepEqual(JSON.parse(s.getItem(NOTIFY_SETTINGS_KEY)), {
    ...existing,
    times: ['07:01', '12:00'],
  });
  assert.equal(changed, 2);
  assert.equal(refresh, 2);
});

function timer(options = {}) {
  let n = 0,
    time = new Date(2026, 1, 1, 8, 50).getTime(),
    dirty = false;
  let next = null;
  const clock = {
    now: () => time,
    setTimeout(fn, ms) {
      assert.ok(ms > 0 && ms <= 60000);
      next = { fn, ms };
      return next;
    },
    clearTimeout(id) {
      assert.equal(id, next);
      next = null;
    },
  };
  const opts = { ...getSyncSchedule(storage()), ...options };
  const schedule = createSyncSchedule({
    settings: () => opts,
    dirty: () => dirty,
    clock,
    trigger: () => n++,
  });
  schedule.reset();
  return {
    schedule,
    opts,
    next: () => next,
    makeDirty: () => (dirty = true),
    total: () => n,
    skip(min) {
      time += min * 60000;
      next?.fn();
      return n;
    },
  };
}
test('foreground interval skips clean stores, pauses in background and ignores stale callbacks', () => {
  const t = timer({ daily: false });
  assert.equal(t.skip(10), 0);
  t.makeDirty();
  assert.equal(t.skip(9), 0);
  assert.equal(t.skip(1), 1);
  const stale = t.next();
  t.schedule.cancel();
  assert.equal(t.skip(120), 1);
  stale.fn();
  assert.equal(t.next(), null);
  t.opts.minutes = 3;
  t.schedule.reset();
  t.schedule.reset();
  assert.equal(t.skip(2), 1);
  assert.equal(t.skip(1), 2);
  const u = timer({ minutes: 2, checkRemote: true });
  assert.equal(u.skip(2), 1);
});
test('scheduled times run on clean stores and merge missed slots and simultaneous ticks', () => {
  const t = timer();
  t.makeDirty();
  assert.equal(t.skip(10), 1);
  assert.equal(t.skip(1), 1);
  const u = timer({ minutes: 2500 });
  assert.equal(u.skip(12 * 60), 1);
  assert.equal(u.skip(1), 1);
  assert.equal(u.skip(12 * 60 + 9), 2);
});
test('time zone changes recompute local slots and only catch up a crossed time', (t) => {
  const saved = process.env.TZ;
  t.after(() => {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  });
  process.env.TZ = 'Etc/UTC';
  const u = timer({ minutes: 240 });
  process.env.TZ = 'Asia/Shanghai';
  assert.equal(u.skip(1), 1);
  assert.equal(u.skip(1), 1);
  process.env.TZ = 'Etc/UTC';
  assert.equal(u.skip(1), 1);
  assert.equal(u.skip(7), 2);
});
test('hidden startup, repeated hide and disabled mode cannot poll', async (t) => {
  let fg,
    hide,
    allowed = true,
    transportCalls = 0;
  const store = createMemoryLocalStore();
  await store.open();
  const sync = createSyncCoordinator({
    store,
    storage: storage(),
    getTransport() {
      transportCalls++;
      return null;
    },
    getBranch: () => 'main',
    canAutoSync: () => allowed,
    now: Date.now,
    onChange() {},
    lock: { run: (fn) => fn() },
    lifecycle: {
      isForeground: () => false,
      onForeground: (fn) => {
        fg = fn;
        return () => {};
      },
      onHidden: (fn) => {
        hide = fn;
        return () => {};
      },
    },
  });
  t.after(() => sync.stop());
  await sync.start(true);
  hide();
  hide();
  assert.equal(transportCalls, 0);
  fg();
  hide();
  allowed = false;
  sync.setAutoSyncEnabled(false);
  fg();
  hide();
  assert.equal(transportCalls, 0);
});

test('explicit pause blocks startup and queued requests, persists per workspace, and protects in-flight receipts', async (t) => {
  const store = createMemoryLocalStore();
  await store.open();
  const disk = storage();
  let fg,
    hide,
    gates = 0,
    check;
  const make = (workspace, storage = disk) => {
    const sync = createSyncCoordinator({
      workspace,
      storage,
      store,
      getTransport(beforeRequest) {
        check = beforeRequest;
        beforeRequest();
        gates++;
        return null;
      },
      getBranch: () => 'main',
      canAutoSync: () => true,
      now: Date.now,
      onChange() {},
      lock: { run: (fn) => fn() },
      lifecycle: {
        onForeground: (fn) => {
          fg = fn;
          return () => {};
        },
        onHidden: (fn) => {
          hide = fn;
          return () => {};
        },
      },
    });
    t.after(() => sync.stop());
    return sync;
  };
  const a = make('one');
  await a.start(false);
  await a.syncNow();
  assert.equal(gates, 1);
  a.setPaused(true);
  assert.throws(check, /暂停/);
  assert.equal(a.timing().next, null);
  a.stop();
  const b = make('one');
  assert.equal(b.timing().paused, true);
  await b.start(true);
  fg();
  hide();
  fg();
  await b.syncNow();
  assert.equal(gates, 1);
  assert.equal(make('two').timing().paused, false);
  b.setPaused(false);
  assert.ok(b.timing().next);
  await b.syncNow();
  assert.equal(gates, 2);
  assert.equal(make('one').timing().paused, false);
  const unavailable = make('noop', {
    getItem() {
      throw Error();
    },
    setItem() {
      throw Error();
    },
  });
  unavailable.setPaused(true);
  assert.equal(unavailable.timing().paused, true);
});
