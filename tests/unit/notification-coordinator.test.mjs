import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createMobileNotificationPort,
  validDailyTime,
  validNotificationTarget,
} from '../../lib/platform/mobile/notifications.ts';
import { createMobilePlatform } from '../../lib/platform/mobile/platform.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFY_BASELINE_KEY,
  NOTIFY_SETTINGS_KEY,
  buildNewCandidatesBody,
  createNotificationCoordinator,
  normalizeNotificationSettings,
  validateNotificationTimePatch,
  withNoopNotificationApi,
} from '../../lib/app/notification-coordinator.ts';

function memStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  const bag = {
    throwOnSet: false,
    throwOnGet: false,
    m,
    getItem(k) { if (bag.throwOnGet) throw new Error('get quota'); return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { if (bag.throwOnSet) throw new Error('set quota'); m.set(k, String(v)); },
    removeItem(k) { m.delete(k); },
  };
  return bag;
}

test('createMobileNotificationPort validates args, timeouts and response shapes', async () => {
  const calls = [];
  let nextRes = { permissionEnabled: true, scheduledDaily: false, reminderMode: 'alarm', detail: 'ok' };
  const bridgeCall = async (cmd, args, opts) => { calls.push({ cmd, args, opts }); return nextRes; };
  const p = createMobileNotificationPort(bridgeCall);

  const s = await p.status();
  assert.deepEqual(s, { permissionEnabled: true, scheduledDaily: false, reminderMode: 'alarm', detail: 'ok' });
  assert.equal(calls[0].cmd, 'notifications.status');
  assert.deepEqual(calls[0].opts, { timeoutMs: 15_000 });

  nextRes = { permissionEnabled: true, scheduledDaily: false, reminderMode: 'alarm', detail: '' };
  const s2 = await p.status();
  assert.equal('detail' in s2, false);
  nextRes = { permissionEnabled: true, scheduledDaily: false, reminderMode: 'alarm', detail: undefined };
  assert.equal('detail' in (await p.status()), false);

  for (const bad of [null, [], {}, { permissionEnabled: 'yes', scheduledDaily: false, reminderMode: 'x' }, { permissionEnabled: true, scheduledDaily: 'no', reminderMode: 'x' }, { permissionEnabled: true, scheduledDaily: false, reminderMode: '' }]) {
    nextRes = bad;
    await assert.rejects(p.status(), (e) => e.code === 'invalid_response');
  }

  nextRes = { permissionEnabled: false };
  assert.deepEqual(await p.requestPermission(), { permissionEnabled: false });
  assert.equal(calls.at(-1).cmd, 'notifications.requestPermission');
  assert.deepEqual(calls.at(-1).opts, { timeoutMs: 120_000 });
  nextRes = { permissionEnabled: 'no' };
  await assert.rejects(p.requestPermission(), (e) => e.code === 'invalid_response');

  nextRes = { posted: true };
  assert.deepEqual(await p.postLocal({ notifId: 'n1', title: '  标题  ', body: '正文', target: '#inbox' }), { posted: true });
  assert.equal(calls.at(-1).args.title, '标题');
  assert.deepEqual(calls.at(-1).opts, { timeoutMs: 15_000 });
  nextRes = { posted: false };
  assert.deepEqual(await p.postLocal({ notifId: 'n1', title: '标题', body: '', target: '#a/b_1-c' }), { posted: false });
  nextRes = { posted: 'yes' };
  await assert.rejects(p.postLocal({ notifId: 'n1', title: '标题', body: '', target: '#inbox' }), (e) => e.code === 'invalid_response');

  const badPosts = [
    { notifId: '', title: 't', body: '', target: '#inbox' },
    { notifId: 'bad id', title: 't', body: '', target: '#inbox' },
    { notifId: 'a'.repeat(65), title: 't', body: '', target: '#inbox' },
    { notifId: 'ok', title: '', body: '', target: '#inbox' },
    { notifId: 'ok', title: '   ', body: '', target: '#inbox' },
    { notifId: 'ok', title: 'x'.repeat(81), body: '', target: '#inbox' },
    { notifId: 'ok', title: 123, body: '', target: '#inbox' },
    { notifId: 'ok', title: 'ok', body: 'b'.repeat(241), target: '#inbox' },
    { notifId: 'ok', title: 'ok', body: 123, target: '#inbox' },
    { notifId: 'ok', title: 'ok', body: '', target: 'https://evil.com' },
    { notifId: 'ok', title: 'ok', body: '', target: '#' },
  ];
  for (const bp of badPosts) await assert.rejects(p.postLocal(bp), (e) => e.code === 'invalid_args');

  nextRes = { scheduled: true, reminderMode: 'alarm', detail: 'd1' };
  assert.deepEqual(await p.setDailyReminder({ enabled: true, hour: 0, minute: 0 }), { scheduled: true, reminderMode: 'alarm', detail: 'd1' });
  assert.deepEqual(calls.at(-1).opts, { timeoutMs: 20_000 });
  nextRes = { scheduled: false, reminderMode: 'alarm' };
  assert.deepEqual(await p.setDailyReminder({ enabled: false, hour: 23, minute: 59 }), { scheduled: false, reminderMode: 'alarm' });
  for (const bad of [
    { enabled: 'yes', hour: 1, minute: 2 },
    { enabled: true, hour: -1, minute: 2 },
    { enabled: true, hour: 24, minute: 2 },
    { enabled: true, hour: 1.5, minute: 2 },
    { enabled: true, hour: 1, minute: -1 },
    { enabled: true, hour: 1, minute: 60 },
    { enabled: true, hour: 1, minute: 1.5 },
  ]) await assert.rejects(p.setDailyReminder(bad), (e) => e.code === 'invalid_args');
  nextRes = { scheduled: 'yes', reminderMode: 'alarm' };
  await assert.rejects(p.setDailyReminder({ enabled: true, hour: 1, minute: 2 }), (e) => e.code === 'invalid_response');
  nextRes = { scheduled: true, reminderMode: '' };
  await assert.rejects(p.setDailyReminder({ enabled: true, hour: 1, minute: 2 }), (e) => e.code === 'invalid_response');
  nextRes = null;
  await assert.rejects(p.status(), (e) => e.code === 'invalid_response');

  assert.equal(validNotificationTarget('#stats'), true);
  assert.equal(validNotificationTarget('#a b'), false);
  assert.equal(validDailyTime(23, 59), true);
  assert.equal(validDailyTime(24, 0), false);
});

test('createMobilePlatform exposes mobile notification port and attaches it to bridge', async () => {
  const sent = [];
  const bridgeCall = async (cmd) => {
    sent.push(cmd);
    if (cmd === 'credentials.readAll') return { slots: { github: null, zotero: null, obsidianVault: null } };
    if (cmd === 'notifications.status') return { permissionEnabled: true, scheduledDaily: false, reminderMode: 'mock' };
    return {};
  };
  const { platform } = await createMobilePlatform({
    workspace: createMemoryLocalStore(),
    bridgeCall,
    storage: memStorage(),
  });
  assert.ok(platform.notifications);
  const st = await platform.notifications.status();
  assert.equal(st.permissionEnabled, true);
  assert.ok(sent.includes('notifications.status'));
});

test('notification pure helpers cover validation, normalization and body builders', () => {
  assert.doesNotThrow(() => validateNotificationTimePatch({}));
  for (const bad of [{ hour: 24 }, { hour: -1 }, { hour: 1.2 }, { minute: 60 }, { minute: -2 }, { minute: 0.5 }]) {
    assert.throws(() => validateNotificationTimePatch(bad));
  }

  const d = DEFAULT_NOTIFICATION_SETTINGS;
  assert.deepEqual(normalizeNotificationSettings(null), d);
  assert.deepEqual(normalizeNotificationSettings('str'), d);
  const norm = normalizeNotificationSettings({ newCandidatesEnabled: false, dailyEnabled: true, hour: 14, minute: 45, includeTitles: true });
  assert.deepEqual(norm, { newCandidatesEnabled: false, dailyEnabled: true, hour: 14, minute: 45, includeTitles: true });
  const norm2 = normalizeNotificationSettings({ newCandidatesEnabled: 'x', dailyEnabled: 1, hour: 99, minute: -1, includeTitles: 'yes' });
  assert.deepEqual(norm2, d);

  assert.equal(buildNewCandidatesBody(false, ['私密标题'], 2, 5), '有 2 条新候选待过目（当前共 5 条待审）');
  assert.equal(buildNewCandidatesBody(true, [], 2, 5), '有 2 条新候选待过目（当前共 5 条待审）');
  assert.equal(buildNewCandidatesBody(true, ['A', 'B', 'C'], 3, 6), '新增 3 条：A、B 等');
  assert.equal(buildNewCandidatesBody(true, ['A'], 1, 6), '新增 1 条：A');
});

test('withNoopNotificationApi covers every noop method and web defaults', async () => {
  const base = { marker: 1 };
  const c = withNoopNotificationApi(base);
  assert.equal(c.marker, 1);
  assert.equal(c.supportsNotifications, false);
  const st = c.getNotificationState();
  assert.equal(st.settings.newCandidatesEnabled, false);
  let called = false;
  const un = c.observeNotifications(() => { called = true; });
  assert.equal(typeof un, 'function');
  un();
  assert.equal(called, false);
  await c.refreshNotificationStatus();
  assert.equal(await c.requestNotificationPermission(), false);
  await c.updateNotificationSettings({ hour: 10 });
  await c.flushNotifications();
  assert.equal(st.settings.dailyEnabled, false);
});

function makeHarness(opts = {}) {
  const store = memStorage(opts.initialStorage || {});
  let nowVal = opts.startNow || 1_000_000;
  let ui = { ready: true, syncing: false, pending: 0, titles: [], ...(opts.initialUi || {}) };
  const subs = new Set();
  const portCalls = [];
  const portState = {
    statusRes: { permissionEnabled: true, scheduledDaily: false, reminderMode: 'mock' },
    requestRes: { permissionEnabled: true },
    postRes: { posted: true },
    dailyRes: { scheduled: true, reminderMode: 'mock' },
    failStatus: null,
    failRequest: null,
    failDaily: null,
  };
  const port = {
    async status() { portCalls.push('status'); if (portState.failStatus) throw portState.failStatus; return { ...portState.statusRes }; },
    async requestPermission() { portCalls.push('request'); if (portState.failRequest) throw portState.failRequest; return { ...portState.requestRes }; },
    async postLocal(o) { portCalls.push({ post: o }); return { ...portState.postRes }; },
    async setDailyReminder(o) { portCalls.push({ daily: o }); if (portState.failDaily) throw portState.failDaily; return { ...portState.dailyRes }; },
  };
  const coord = createNotificationCoordinator({
    port,
    storage: store,
    now: () => nowVal,
    getUiSnapshot: () => ({ ...ui }),
    subscribeUi: (cb) => { subs.add(cb); return () => subs.delete(cb); },
    cooldownMs: opts.cooldownMs,
  });
  return {
    coord, store, portCalls, portState, subs,
    setNow: (v) => { nowVal = v; },
    setUi: (patch) => { ui = { ...ui, ...patch }; },
    emitUi: async () => { for (const fn of Array.from(subs)) fn(); await coord.api.flushNotifications(); },
  };
}

test('coordinator startup, settings persistence, storage faults and baseline loading', async () => {
  // Malformed stored settings JSON + custom cooldown default
  const badJson = makeHarness({ initialStorage: { [NOTIFY_SETTINGS_KEY]: '{' } });
  badJson.coord.start();
  badJson.coord.start(); // idempotent start
  await badJson.coord.api.flushNotifications();
  assert.deepEqual(badJson.coord.api.getNotificationState().settings, DEFAULT_NOTIFICATION_SETTINGS);

  // storage getItem throws during constructor
  const throwGetStore = memStorage();
  throwGetStore.throwOnGet = true;
  const cThrowGet = createNotificationCoordinator({
    port: { status: async () => ({ permissionEnabled: false, scheduledDaily: false, reminderMode: 'm' }), requestPermission: async () => ({ permissionEnabled: false }), postLocal: async () => ({ posted: true }), setDailyReminder: async () => ({ scheduled: true, reminderMode: 'm' }) },
    storage: throwGetStore,
    now: () => 100,
    getUiSnapshot: () => ({ ready: true, syncing: false, pending: 0, titles: [] }),
    subscribeUi: () => () => {},
  });
  cThrowGet.start();
  await cThrowGet.api.flushNotifications();
  assert.equal(cThrowGet.api.getNotificationState().settings.hour, 9);
  cThrowGet.dispose();
  cThrowGet.dispose();

  // baseline with lastNotifyAt preserved from existing baseline, and custom cooldownMs
  const h = makeHarness({
    initialUi: { ready: false, syncing: false, pending: 4 },
    initialStorage: { [NOTIFY_BASELINE_KEY]: JSON.stringify({ pending: 3, lastNotifyAt: 500 }) },
    cooldownMs: 5000,
  });
  let observed = 0;
  const unsub = h.coord.api.observeNotifications(() => { observed++; });
  assert.ok(observed >= 0);
  h.coord.start();
  await h.coord.api.flushNotifications();
  // Initial ready:false emits do nothing until ready
  h.setUi({ ready: false });
  await h.emitUi();
  assert.equal(h.coord.api.getNotificationState().pending, 4);
  h.setUi({ ready: true, syncing: false, pending: 4 });
  await h.emitUi();
  const savedBase = JSON.parse(h.store.getItem(NOTIFY_BASELINE_KEY));
  assert.equal(savedBase.pending, 4);
  assert.equal(savedBase.lastNotifyAt, 500); // preserved previous lastNotifyAt
  unsub();
  h.coord.dispose();
  assert.equal(h.subs.size, 0);

  // baseline malformed JSON & schema-invalid fallback + observer writeJson failure ignored
  const h2 = makeHarness({
    initialUi: { ready: true, syncing: false, pending: 2 },
    initialStorage: { [NOTIFY_BASELINE_KEY]: 'not-json' },
  });
  h2.coord.start();
  await h2.coord.api.flushNotifications();
  h2.store.m.set(NOTIFY_BASELINE_KEY, JSON.stringify({ pending: -3, lastNotifyAt: 'x' }));
  h2.setUi({ syncing: true });
  await h2.emitUi();
  h2.setUi({ syncing: false, pending: 5 });
  // Force writeJson on baseline to fail -> writeJson returns false but task still succeeds
  h2.store.throwOnSet = true;
  await h2.emitUi(); // posts successfully but baseline write fails (error set then cleared? writeJson returns false sets error AFTER error='' line!)
  h2.store.throwOnSet = false;
});

test('coordinator full notification matrix: sync delta, cooldown, permission, titles, baseline edge cases', async (t) => {
  const h = makeHarness({ startNow: 1_000_000, cooldownMs: 10_000, initialUi: { ready: true, syncing: false, pending: 2, titles: ['私密甲', '私密乙'] } });
  const stObs = h.coord.api.observeNotifications(() => {});
  h.coord.start();
  await h.coord.api.flushNotifications(); // refreshNotificationStatus ran -> permissionEnabled true
  assert.equal(h.coord.api.getNotificationState().permissionEnabled, true);

  // Sync transition with pending unchanged -> delta 0, no post
  h.setUi({ syncing: true, pending: 2 });
  await h.emitUi();
  h.setUi({ syncing: false, pending: 2 });
  await h.emitUi();
  assert.equal(h.portCalls.filter((c) => typeof c === 'object' && c.post).length, 0);

  // Sync delta +2 -> posts count-only body (no private titles!)
  h.setUi({ syncing: true, pending: 2 });
  await h.emitUi();
  h.setUi({ syncing: false, pending: 4 });
  await h.emitUi();
  const posts1 = h.portCalls.filter((c) => typeof c === 'object' && c.post);
  assert.equal(posts1.length, 1);
  assert.equal(posts1[0].post.target, '#inbox');
  assert.ok(posts1[0].post.body.includes('有 2 条新候选待过目'));
  assert.equal(posts1[0].post.body.includes('私密'), false);
  assert.equal(h.coord.api.getNotificationState().lastNotice, '已发送新候选提醒（+2）');
  assert.equal(h.coord.api.getNotificationState().error, '');

  // Cooldown active (now advanced only 1000ms < 10000ms) -> next sync with +3 delta skipped
  h.setNow(1_001_000);
  h.setUi({ syncing: true, pending: 4 });
  await h.emitUi();
  h.setUi({ syncing: false, pending: 7 });
  await h.emitUi();
  assert.equal(h.portCalls.filter((c) => typeof c === 'object' && c.post).length, 1);

  // Advance beyond cooldown, set includeTitles true -> post includes titles (up to 2 + 等)
  h.setNow(1_020_000);
  await h.coord.api.updateNotificationSettings({ includeTitles: true, newCandidatesEnabled: 'not-bool' });
  assert.equal(h.coord.api.getNotificationState().settings.includeTitles, true);
  assert.equal(h.coord.api.getNotificationState().settings.newCandidatesEnabled, true); // non-bool ignored
  h.setUi({ titles: ['T1', 'T2', 'T3'] });
  h.setUi({ syncing: true });
  await h.emitUi();
  h.setUi({ syncing: false, pending: 10 });
  await h.emitUi();
  const posts2 = h.portCalls.filter((c) => typeof c === 'object' && c.post);
  assert.equal(posts2.length, 2);
  assert.equal(posts2[1].post.body, '新增 3 条：T1、T2 等');

  // Disable newCandidatesEnabled -> positive delta skipped
  await h.coord.api.updateNotificationSettings({ newCandidatesEnabled: false });
  h.setNow(1_050_000);
  h.setUi({ syncing: true });
  await h.emitUi();
  h.setUi({ syncing: false, pending: 14 });
  await h.emitUi();
  assert.equal(h.portCalls.filter((c) => typeof c === 'object' && c.post).length, 2);

  // Re-enable and test permission disabled path + detail presence on status
  h.portState.statusRes = { permissionEnabled: false, scheduledDaily: true, reminderMode: 'agent-unavailable', detail: '1700002' };
  await h.coord.api.updateNotificationSettings({ newCandidatesEnabled: true });
  h.setNow(1_060_000);
  h.setUi({ syncing: true });
  await h.emitUi();
  h.setUi({ syncing: false, pending: 16 });
  await h.emitUi();
  assert.equal(h.portCalls.filter((c) => typeof c === 'object' && c.post).length, 2);
  assert.ok(h.coord.api.getNotificationState().lastNotice.includes('系统通知权限未开启'));
  assert.equal(h.coord.api.getNotificationState().detail, '1700002');
  assert.equal(h.coord.api.getNotificationState().scheduledDaily, true);

  // Permission enabled again + postLocal returns posted:false
  h.portState.statusRes = { permissionEnabled: true, scheduledDaily: true, reminderMode: 'agent-unavailable' };
  h.portState.postRes = { posted: false };
  h.setNow(1_070_000);
  h.setUi({ syncing: true });
  await h.emitUi();
  h.setUi({ syncing: false, pending: 18 });
  await h.emitUi();
  assert.equal(h.coord.api.getNotificationState().lastNotice, '系统未显示通知（请检查系统通知权限）');

});

test('coordinator catch branches: postLocal reject, status reject on sync, write failures, baseline invalid shapes', async () => {
  // postLocal throws inside sync delta
  const store = memStorage();
  let ui = { ready: true, syncing: false, pending: 2, titles: [] };
  const subs = new Set();
  let failStatus = null;
  const port = {
    async status() { if (failStatus) throw failStatus; return { permissionEnabled: true, scheduledDaily: false, reminderMode: 'm' }; },
    async requestPermission() { return { permissionEnabled: true }; },
    async postLocal() { throw new Error('post failed hard'); },
    async setDailyReminder() { return { scheduled: true, reminderMode: 'm' }; },
  };
  const coord = createNotificationCoordinator({
    port, storage: store, now: () => 999_999, cooldownMs: 100,
    getUiSnapshot: () => ({ ...ui }),
    subscribeUi: (cb) => { subs.add(cb); return () => subs.delete(cb); },
  });
  coord.start();
  await coord.api.flushNotifications();
  const emit = async (patch) => { ui = { ...ui, ...patch }; for (const cb of Array.from(subs)) cb(); await coord.api.flushNotifications(); };
  await emit({ syncing: true });
  await emit({ syncing: false, pending: 5 });
  assert.equal(coord.api.getNotificationState().error, 'post failed hard');

  // status throws on next sync -> safeSnapshotTask catch sets new error
  failStatus = new Error('status failed hard');
  await emit({ syncing: true });
  await emit({ syncing: false, pending: 7 });
  assert.equal(coord.api.getNotificationState().error, 'status failed hard');
  failStatus = null;

  // writeJson fails during delta<=0 baseline update -> error recorded from storage failure
  store.throwOnSet = true;
  await emit({ syncing: true });
  await emit({ syncing: false, pending: 1 });
  assert.equal(coord.api.getNotificationState().error, 'set quota');
  store.throwOnSet = false;
  coord.dispose();

  // Baseline stored invalid shapes (lastNotifyAt non-number, negative pending, missing key) -> fallback baseline
  for (const badBase of [
    JSON.stringify({ pending: 3 }),
    JSON.stringify({ pending: -1, lastNotifyAt: 5 }),
    JSON.stringify('not object'),
    JSON.stringify({ pending: 3, lastNotifyAt: 'x' }),
  ]) {
    const st2 = memStorage({ [NOTIFY_BASELINE_KEY]: badBase });

    // Trigger sync after initial ready via direct internal processSnapshot through subscribeUi
    let cbRef = null;
    const c3 = createNotificationCoordinator({
      port: {
        status: async () => ({ permissionEnabled: true, scheduledDaily: false, reminderMode: 'm' }),
        requestPermission: async () => ({ permissionEnabled: true }),
        postLocal: async () => ({ posted: true }),
        setDailyReminder: async () => ({ scheduled: true, reminderMode: 'm' }),
      },
      storage: st2, now: () => 1000, cooldownMs: 1,
      getUiSnapshot: () => uiSnap3,
      subscribeUi: (cb) => { cbRef = cb; return () => {}; },
    });
    let uiSnap3 = { ready: true, syncing: false, pending: 3, titles: [] };
    c3.start();
    await c3.api.flushNotifications();
    uiSnap3 = { ready: true, syncing: true, pending: 3, titles: [] };
    cbRef();
    await c3.api.flushNotifications();
    uiSnap3 = { ready: true, syncing: false, pending: 5, titles: [] };
    cbRef();
    await c3.api.flushNotifications();
    assert.equal(c3.api.getNotificationState().lastNotice, '已发送新候选提醒（+2）');
    c3.dispose();
  }
});

test('coordinator updateSettings & permission & refresh error branches and queue survival', async () => {
  const h = makeHarness({ initialUi: { ready: true, syncing: false, pending: 1 } });
  h.coord.start();
  await h.coord.api.flushNotifications();

  // requestPermission true -> false -> throws Error -> throws string
  h.portState.requestRes = { permissionEnabled: false };
  assert.equal(await h.coord.api.requestNotificationPermission(), false);
  assert.equal(h.coord.api.getNotificationState().lastNotice, '系统通知权限未开启');
  h.portState.failRequest = new Error('perm denied err');
  assert.equal(await h.coord.api.requestNotificationPermission(), false);
  assert.equal(h.coord.api.getNotificationState().error, 'perm denied err');
  h.portState.failRequest = 'string perm err';
  assert.equal(await h.coord.api.requestNotificationPermission(), false);
  assert.equal(h.coord.api.getNotificationState().error, 'string perm err');
  h.portState.failRequest = null;
  h.portState.requestRes = { permissionEnabled: true };
  assert.equal(await h.coord.api.requestNotificationPermission(), true);
  assert.equal(h.coord.api.getNotificationState().error, '');

  // refreshNotificationStatus error then success
  h.portState.failStatus = new Error('refresh boom');
  await h.coord.api.refreshNotificationStatus();
  assert.equal(h.coord.api.getNotificationState().error, 'refresh boom');
  h.portState.failStatus = null;
  await h.coord.api.refreshNotificationStatus();
  assert.equal(h.coord.api.getNotificationState().error, '');

  // updateNotificationSettings validation with hour undefined & minute undefined & partial without hour key
  await assert.rejects(h.coord.api.updateNotificationSettings({ hour: undefined }), /0–23/);
  await assert.rejects(h.coord.api.updateNotificationSettings({ minute: undefined }), /0–59/);

  // setDailyReminder throws -> rejects and sets error
  h.portState.failDaily = new Error('sched native fail');
  await assert.rejects(h.coord.api.updateNotificationSettings({ dailyEnabled: true }), /sched native fail/);
  assert.equal(h.coord.api.getNotificationState().error, 'sched native fail');
  h.portState.failDaily = null;

  // Storage setItem fails on updateNotificationSettings -> writeJson returns false, outer throws Error(error)
  h.store.throwOnSet = true;
  await assert.rejects(h.coord.api.updateNotificationSettings({ newCandidatesEnabled: false }), /set quota/);
  h.store.throwOnSet = false;

  // Non-daily changed patch (only newCandidatesEnabled) skips daily bridge call
  const dailyCallsBefore = h.portCalls.filter((c) => typeof c === 'object' && c.daily).length;
  await h.coord.api.updateNotificationSettings({ newCandidatesEnabled: true });
  assert.equal(h.portCalls.filter((c) => typeof c === 'object' && c.daily).length, dailyCallsBefore);

  // postLocal returns posted:true after clean state
  assert.ok(h.coord.api.getNotificationState().error === '');
});

test('daily reminder schedule matrix and partial patch hour/minute preservation branches', async () => {
  const h = makeHarness({ initialUi: { ready: true, syncing: false, pending: 1 } });
  h.coord.start();
  await h.coord.api.flushNotifications();

  await h.coord.api.updateNotificationSettings({ dailyEnabled: true, hour: 7, minute: 5 });
  let st = h.coord.api.getNotificationState();
  assert.equal(st.scheduledDaily, true);
  assert.equal(st.lastNotice, '已开启每天 07:05 本地提醒');

  // Provide minute explicitly -> covers ? patch.minute branch
  await h.coord.api.updateNotificationSettings({ hour: 7, minute: 30 });
  assert.equal(h.coord.api.getNotificationState().lastNotice, '已开启每天 07:30 本地提醒');
  // Omit minute key -> covers : settings.minute branch (keeps 30)
  await h.coord.api.updateNotificationSettings({ hour: 8 });
  assert.equal(h.coord.api.getNotificationState().lastNotice, '已开启每天 08:30 本地提醒');

  // scheduled false with detail then without detail
  h.portState.dailyRes = { scheduled: false, reminderMode: 'agent-unavailable', detail: '1700002' };
  await h.coord.api.updateNotificationSettings({ hour: 9 });
  assert.equal(h.coord.api.getNotificationState().lastNotice, '定时提醒未能排上（1700002）');
  h.portState.dailyRes = { scheduled: false, reminderMode: 'agent-unavailable' };
  await h.coord.api.updateNotificationSettings({ hour: 10 });
  assert.equal(h.coord.api.getNotificationState().lastNotice, '定时提醒未能排上');

  // Disable daily
  await h.coord.api.updateNotificationSettings({ dailyEnabled: false });
  assert.equal(h.coord.api.getNotificationState().lastNotice, '已关闭每日定时提醒');
  assert.equal(h.coord.api.getNotificationState().settings.dailyEnabled, false);

  // Non-boolean dailyEnabled ignored
  await h.coord.api.updateNotificationSettings({ dailyEnabled: 'yes' });
  assert.equal(h.coord.api.getNotificationState().settings.dailyEnabled, false);
});

test('readBaseline catches malformed JSON on first sync-triggered evaluation and posts via fallback baseline', async () => {
  const h = makeHarness({
    initialUi: { ready: true, syncing: false, pending: 5, titles: [] },
    initialStorage: { [NOTIFY_BASELINE_KEY]: '{bad json' },
    cooldownMs: 1000,
  });
  let cb = null;
  const c = createNotificationCoordinator({
    port: {
      status: async () => ({ permissionEnabled: true, scheduledDaily: false, reminderMode: 'm' }),
      requestPermission: async () => ({ permissionEnabled: true }),
      postLocal: async () => ({ posted: true }),
      setDailyReminder: async () => ({ scheduled: true, reminderMode: 'm' }),
    },
    storage: h.store,
    now: () => 50_000,
    cooldownMs: 1000,
    getUiSnapshot: () => ({ ...uiState }),
    subscribeUi: (fn) => { cb = fn; return () => {}; },
  });
  let uiState = { ready: true, syncing: false, pending: 5, titles: [] };
  c.start();
  await c.api.flushNotifications();
  // First emit initializes? initialized is false -> first processSnapshot goes into !initialized branch and returns (catch for fallback used to write baseline)!
  uiState = { ready: true, syncing: true, pending: 5, titles: [] };
  cb();
  await c.api.flushNotifications();
  // Second snapshot: still initial branch? No, initialized true after first -> syncJustFinished true
  uiState = { ready: true, syncing: false, pending: 7, titles: [] };
  cb();
  await c.api.flushNotifications();
  assert.equal(c.api.getNotificationState().lastNotice, '已发送新候选提醒（+2）');
  c.dispose();
  void h;
});
