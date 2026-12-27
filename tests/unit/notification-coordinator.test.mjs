import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createMobileNotificationPort,
  validNotificationTarget,
  validWatchInterval,
  validInboxWatchRepo,
} from '../../lib/platform/mobile/notifications.ts';
import { createMobilePlatform } from '../../lib/platform/mobile/platform.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATIONS_SUPPORTED_MODES,
  NOTIFY_SETTINGS_KEY,
  isValidWatchIntervalMinutes,
  createNotificationCoordinator,
  withNoopNotificationApi,
} from '../../lib/app/notification-coordinator.ts';

function memStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  const bag = {
    throwOnSet: false,
    throwOnGet: false,
    m,
    getItem(k) {
      if (bag.throwOnGet) throw new Error('get quota');
      return m.has(k) ? m.get(k) : null;
    },
    setItem(k, v) {
      if (bag.throwOnSet) throw new Error('set quota');
      m.set(k, String(v));
    },
  };
  return bag;
}

const sampleStatus = (over = {}) => ({
  permissionEnabled: true,
  watchScheduled: true,
  reminderMode: 'jobscheduler',
  intervalMinutes: 30,
  lastCheckAt: 0,
  lastFound: 0,
  lastCheckSummary: 'never',
  ...over,
});

const sampleRepo = () => ({ ownerRepo: 'owner/repo', branch: 'main' });

test('notifications bridge port validates all args and response shapes with exact timeouts', async () => {
  assert.equal(validNotificationTarget('#inbox'), true);
  assert.equal(validNotificationTarget('inbox'), false);
  assert.equal(validNotificationTarget('#bad space'), false);
  assert.equal(validWatchInterval(15), true);
  assert.equal(validWatchInterval(1440), true);
  assert.equal(validWatchInterval(14), false);
  assert.equal(validWatchInterval(30.5), false);
  assert.equal(validInboxWatchRepo(sampleRepo()), true);
  assert.equal(validInboxWatchRepo({ ownerRepo: '', branch: 'dev/x' }), true);
  assert.equal(validInboxWatchRepo({ ownerRepo: 'a/b', branch: 'x', expectedRepoId: 123 }), true);
  assert.equal(validInboxWatchRepo(null), false);
  assert.equal(validInboxWatchRepo({ branch: 'main' }), false);
  assert.equal(validInboxWatchRepo({ ownerRepo: 'noslash', branch: 'main' }), false);
  assert.equal(validInboxWatchRepo({ ownerRepo: 'a b/c', branch: 'main' }), false);
  assert.equal(validInboxWatchRepo({ ownerRepo: 'a/b', branch: '' }), false);
  assert.equal(validInboxWatchRepo({ ownerRepo: 'a/b', branch: 'x'.repeat(101) }), false);
  assert.equal(validInboxWatchRepo({ ownerRepo: 'a/b', branch: 'a\nb' }), false);
  assert.equal(validInboxWatchRepo({ ownerRepo: 'a/b', branch: 'main', expectedRepoId: 0 }), false);
  assert.equal(validInboxWatchRepo({ ownerRepo: 'a/b', branch: 'main', expectedRepoId: 1.5 }), false);
  assert.equal(validInboxWatchRepo({ ownerRepo: 'a/b', branch: 'main', expectedRepoId: Number.MAX_SAFE_INTEGER + 1 }), false);

  const calls = [];
  let nextRes = sampleStatus();
  const bridgeCall = async (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return nextRes;
  };
  const p = createMobileNotificationPort(bridgeCall);

  const st = await p.status();
  assert.equal(st.permissionEnabled, true);
  assert.equal(st.detail, undefined);
  assert.equal(calls.at(-1).cmd, 'notifications.status');
  assert.equal(calls.at(-1).opts.timeoutMs, 15000);
  nextRes = sampleStatus({ detail: 'd' });
  assert.equal((await p.status()).detail, 'd');
  nextRes = sampleStatus({ detail: 123 });
  assert.equal((await p.status()).detail, undefined);

  for (const bad of [
    null, [],
    sampleStatus({ permissionEnabled: 'yes' }),
    sampleStatus({ watchScheduled: 1 }),
    sampleStatus({ reminderMode: '' }),
    sampleStatus({ reminderMode: 1 }),
    sampleStatus({ intervalMinutes: -1 }),
    sampleStatus({ intervalMinutes: 10.5 }),
    sampleStatus({ intervalMinutes: '30' }),
    sampleStatus({ lastCheckAt: NaN }),
    sampleStatus({ lastCheckAt: '0' }),
    sampleStatus({ lastFound: 1.2 }),
    sampleStatus({ lastCheckSummary: null }),
  ]) {
    nextRes = bad;
    await assert.rejects(p.status(), (e) => e.code === 'invalid_response');
  }

  nextRes = { permissionEnabled: true };
  assert.deepEqual(await p.requestPermission(), { permissionEnabled: true });
  assert.equal(calls.at(-1).opts.timeoutMs, 120000);
  for (const bad of [null, { permissionEnabled: 'yes' }]) {
    nextRes = bad;
    await assert.rejects(p.requestPermission(), (e) => e.code === 'invalid_response');
  }

  nextRes = { posted: true };
  assert.deepEqual(await p.postLocal({ notifId: 'ok-1', title: ' hi ', body: 'b', target: '#inbox' }), { posted: true });
  assert.equal(calls.at(-1).args.title, 'hi');
  assert.equal(calls.at(-1).opts.timeoutMs, 15000);
  for (const badOpts of [
    { notifId: 'bad id', title: 't', body: '', target: '#inbox' },
    { notifId: 'ok', title: '   ', body: '', target: '#inbox' },
    { notifId: 'ok', title: 'x'.repeat(81), body: '', target: '#inbox' },
    { notifId: 'ok', title: 't', body: 'x'.repeat(241), target: '#inbox' },
    { notifId: 'ok', title: 't', body: 5, target: '#inbox' },
    { notifId: 'ok', title: 't', body: '', target: 'inbox' },
  ]) {
    await assert.rejects(p.postLocal(badOpts), (e) => e.code === 'invalid_args');
  }
  nextRes = { posted: 'yes' };
  await assert.rejects(p.postLocal({ notifId: 'ok', title: 't', body: '', target: '#inbox' }), (e) => e.code === 'invalid_response');

  nextRes = sampleStatus({ reminderMode: 'work-scheduler' });
  await p.configureWatch({ enabled: true, intervalMinutes: 120, includeTitles: false, runNow: true, repo: { ...sampleRepo(), expectedRepoId: 99 } });
  assert.equal(calls.at(-1).cmd, 'notifications.configureWatch');
  assert.equal(calls.at(-1).opts.timeoutMs, 35000);
  assert.equal(calls.at(-1).args.runNow, true);
  assert.equal(calls.at(-1).args.repo.expectedRepoId, 99);

  await p.configureWatch({ enabled: false, intervalMinutes: 30, includeTitles: true, repo: sampleRepo() });
  assert.equal(calls.at(-1).opts.timeoutMs, 15000);
  assert.equal(calls.at(-1).args.runNow, false);
  assert.equal('expectedRepoId' in calls.at(-1).args.repo, false);

  for (const bad of [
    null,
    { enabled: 1, intervalMinutes: 30, includeTitles: false, repo: sampleRepo() },
    { enabled: true, intervalMinutes: 5, includeTitles: false, repo: sampleRepo() },
    { enabled: true, intervalMinutes: 30, includeTitles: 'no', repo: sampleRepo() },
    { enabled: true, intervalMinutes: 30, includeTitles: false, repo: { ownerRepo: 'bad', branch: 'main' } },
  ]) {
    await assert.rejects(p.configureWatch(bad), (e) => e.code === 'invalid_args');
  }
  nextRes = { bad: true };
  await assert.rejects(
    p.configureWatch({ enabled: true, intervalMinutes: 30, includeTitles: false, repo: sampleRepo() }),
    (e) => e.code === 'invalid_response',
  );
});

test('createMobilePlatform attaches mobile notification port to bridge', async () => {
  const sent = [];
  const bridgeCall = async (cmd) => {
    sent.push(cmd);
    if (cmd === 'credentials.readAll') return { slots: { github: null, zotero: null, obsidianVault: null } };
    if (cmd === 'notifications.status') return sampleStatus({ reminderMode: 'work-scheduler' });
    return {};
  };
  const { platform } = await createMobilePlatform({
    workspace: createMemoryLocalStore(),
    bridgeCall,
    storage: memStorage(),
  });
  assert.ok(platform.notifications);
  const st = await platform.notifications.status();
  assert.equal(st.reminderMode, 'work-scheduler');
  assert.ok(sent.includes('notifications.status'));
});

function makePort(handlers = {}) {
  const calls = { configure: [], status: 0, perm: 0 };
  return {
    calls,
    async configureWatch(opts) {
      calls.configure.push(opts);
      if (handlers.configure) return handlers.configure(opts, calls.configure.length);
      return sampleStatus({ watchScheduled: opts.enabled });
    },
    async status() {
      calls.status++;
      if (handlers.status) return handlers.status(calls.status);
      return sampleStatus();
    },
    async requestPermission() {
      calls.perm++;
      if (handlers.permission) return handlers.permission();
      return { permissionEnabled: true };
    },
    async postLocal() {
      return { posted: true };
    },
  };
}

test('withNoopNotificationApi implements every method and hides web support', async () => {
  assert.equal(NOTIFICATIONS_SUPPORTED_MODES.has('jobscheduler'), true);
  assert.equal(isValidWatchIntervalMinutes(15), true);
  assert.equal(isValidWatchIntervalMinutes(1440), true);
  assert.equal(isValidWatchIntervalMinutes(14), false);
  assert.equal(isValidWatchIntervalMinutes(NaN), false);
  assert.equal(isValidWatchIntervalMinutes('30'), false);

  const noop = withNoopNotificationApi({ marker: 1 });
  assert.equal(noop.supportsNotifications, false);
  assert.equal(noop.getNotificationState().settings.watchEnabled, false);
  const unsub = noop.observeNotifications(() => {});
  unsub();
  await noop.refreshNotificationStatus();
  assert.equal(await noop.requestNotificationPermission(), false);
  await noop.updateNotificationSettings({ watchEnabled: true });
  await noop.runInboxCheckNow();
  await noop.flushNotifications();
});

test('coordinator settings normalization, persistence and start sync paths including storage errors', async () => {
  const invalidJson = createNotificationCoordinator({
    port: makePort(),
    storage: memStorage({ [NOTIFY_SETTINGS_KEY]: '{bad json' }),
    getRepoConfig: sampleRepo,
  });
  assert.deepEqual(invalidJson.api.getNotificationState().settings, DEFAULT_NOTIFICATION_SETTINGS);

  const nonObjJson = createNotificationCoordinator({
    port: makePort(),
    storage: memStorage({ [NOTIFY_SETTINGS_KEY]: '[1,2]' }),
    getRepoConfig: sampleRepo,
  });
  assert.deepEqual(nonObjJson.api.getNotificationState().settings, DEFAULT_NOTIFICATION_SETTINGS);

  const validIntervalStored = createNotificationCoordinator({
    port: makePort(),
    storage: memStorage({ [NOTIFY_SETTINGS_KEY]: JSON.stringify({ intervalMinutes: 45 }) }),
    getRepoConfig: sampleRepo,
  });
  assert.equal(validIntervalStored.api.getNotificationState().settings.intervalMinutes, 45);

  const partial = createNotificationCoordinator({
    port: makePort(),
    storage: memStorage({
      [NOTIFY_SETTINGS_KEY]: JSON.stringify({ watchEnabled: false, intervalMinutes: 9999, includeTitles: true }),
    }),
    getRepoConfig: sampleRepo,
  });
  assert.deepEqual(partial.api.getNotificationState().settings, {
    watchEnabled: false,
    intervalMinutes: 30,
    includeTitles: true,
  });

  const getThrowStore = memStorage();
  getThrowStore.throwOnGet = true;
  const getThrowCoord = createNotificationCoordinator({ port: makePort(), storage: getThrowStore, getRepoConfig: sampleRepo });
  assert.deepEqual(getThrowCoord.api.getNotificationState().settings, DEFAULT_NOTIFICATION_SETTINGS);

  const setThrowStore = memStorage();
  setThrowStore.throwOnSet = true;
  const setThrowCoord = createNotificationCoordinator({ port: makePort(), storage: setThrowStore, getRepoConfig: sampleRepo });
  let notified = 0;
  const off = setThrowCoord.api.observeNotifications(() => notified++);
  await setThrowCoord.start();
  off();
  assert.ok(notified >= 1);
  assert.ok(setThrowCoord.api.getNotificationState().error.includes('set quota'));
  setThrowCoord.dispose();
  setThrowCoord.dispose();

  // start: configureWatch fails, fallback status succeeds
  const fallbackSt = sampleStatus({ reminderMode: 'work-scheduler', intervalMinutes: 0, lastCheckSummary: 'baseline' });
  const c1 = createNotificationCoordinator({
    port: makePort({
      configure: async () => {
        throw new Error('cfg fail');
      },
      status: async () => fallbackSt,
    }),
    storage: memStorage(),
    getRepoConfig: sampleRepo,
  });
  await c1.start();
  assert.equal(c1.api.getNotificationState().error, 'cfg fail');
  assert.equal(c1.api.getNotificationState().reminderMode, 'work-scheduler');

  // start: both configureWatch and status fail
  const c2 = createNotificationCoordinator({
    port: makePort({
      configure: async () => {
        throw 'str fail';
      },
      status: async () => {
        throw new Error('st fail');
      },
    }),
    storage: memStorage(),
    getRepoConfig: sampleRepo,
  });
  await c2.start();
  assert.equal(c2.api.getNotificationState().error, 'str fail');
  c2.dispose();
  c1.dispose();
});

test('coordinator status refresh, permission, update settings validation and queue survival', async () => {
  const handlers = {
    configure: async (opts) => sampleStatus({
      watchScheduled: opts.enabled,
      intervalMinutes: opts.intervalMinutes + 90,
      reminderMode: 'jobscheduler',
    }),
  };
  const port = makePort(handlers);
  const store = memStorage();
  const coord = createNotificationCoordinator({ port, storage: store, getRepoConfig: sampleRepo });
  const api = coord.api;

  let calls = 0;
  const unsub = api.observeNotifications(() => calls++);
  await api.refreshNotificationStatus();
  assert.equal(api.getNotificationState().error, '');
  assert.equal(calls, 1);
  unsub();
  await api.refreshNotificationStatus();
  assert.equal(calls, 1);

  port.status = async () => {
    throw new Error('status boom');
  };
  await api.refreshNotificationStatus();
  assert.equal(api.getNotificationState().error, 'status boom');

  assert.equal(await api.requestNotificationPermission(), true);
  assert.equal(api.getNotificationState().lastNotice, '系统通知权限已开启');
  port.requestPermission = async () => ({ permissionEnabled: false });
  assert.equal(await api.requestNotificationPermission(), false);
  assert.equal(api.getNotificationState().lastNotice, '系统通知权限未开启');
  assert.equal(await api.requestNotificationPermission() === false, true);

  port.requestPermission = async () => {
    throw 'perm raw';
  };
  assert.equal(await api.requestNotificationPermission(), false);
  assert.equal(api.getNotificationState().error, 'perm raw');

  for (const bad of [{ watchEnabled: 'x' }, { includeTitles: 1 }, { intervalMinutes: 5 }, { intervalMinutes: undefined }]) {
    await assert.rejects(api.updateNotificationSettings(bad), /非法的通知检查设置/);
  }
  assert.ok(api.getNotificationState().error.length > 0);

  // Storage failure during update rethrows and does not poison the queue
  store.throwOnSet = true;
  await assert.rejects(api.updateNotificationSettings({ watchEnabled: true }), /set quota/);
  store.throwOnSet = false;

  // Native push failure during update rethrows and next op still runs
  handlers.configure = async () => {
    throw new Error('native cfg down');
  };
  await assert.rejects(api.updateNotificationSettings({ intervalMinutes: 60 }), /native cfg down/);
  assert.equal(api.getNotificationState().error, 'native cfg down');

  // Unsupported mode notice
  handlers.configure = async () => sampleStatus({ reminderMode: 'unsupported-background-check', intervalMinutes: 120 });
  await api.updateNotificationSettings({ watchEnabled: true });
  assert.equal(api.getNotificationState().lastNotice, '当前平台不支持后台定时拉取');

  // Normal enabled notice uses native effective interval
  handlers.configure = async () => sampleStatus({ reminderMode: 'jobscheduler', intervalMinutes: 120 });
  await api.updateNotificationSettings({ intervalMinutes: 60, includeTitles: true });
  assert.equal(api.getNotificationState().intervalMinutes, 120);
  assert.ok(api.getNotificationState().lastNotice.includes('120 分钟'));
  assert.deepEqual(JSON.parse(store.getItem(NOTIFY_SETTINGS_KEY)), {
    watchEnabled: true,
    intervalMinutes: 60,
    includeTitles: true,
  });

  // Disable notice + empty patch
  await api.updateNotificationSettings({ watchEnabled: false });
  assert.equal(api.getNotificationState().lastNotice, '已关闭后台定时检查');
  const before = api.getNotificationState().settings;
  await api.updateNotificationSettings({});
  assert.deepEqual(api.getNotificationState().settings, before);

  await api.flushNotifications();
  coord.dispose();
});

test('coordinator runInboxCheckNow maps every summary kind and handles errors', async () => {
  let nextSummary = 'notified';
  let nextFound = 2;
  const port = makePort({
    configure: async (opts) => sampleStatus({
      lastCheckSummary: nextSummary,
      lastFound: nextFound,
      lastCheckAt: 12345,
      watchScheduled: opts.enabled,
    }),
  });
  const coord = createNotificationCoordinator({ port, storage: memStorage(), getRepoConfig: sampleRepo });
  const api = coord.api;
  const cases = [
    ['notified', 2, '已发出通知'],
    ['foreground-no-notify', 3, 'App 正在前台'],
    ['no-new', 0, '暂无新候选'],
    ['baseline', 0, '初始基线'],
    ['notify-blocked', 4, '通知权限'],
    ['not-configured', 0, '尚未登录'],
    ['disabled', 0, '未开启'],
    ['unsupported', 0, '不支持客户端后台'],
    ['unsupported-background-check', 0, '不支持客户端后台'],
    ['credential-unavailable', 0, '无法读取凭据'],
    ['fetch-failed', 0, '拉取远端候选列表失败'],
    ['custom-x', 1, '检查完成（custom-x）'],
    ['', 0, ''],
  ];
  for (const [sum, found, expectedPart] of cases) {
    nextSummary = sum;
    nextFound = found;
    await api.runInboxCheckNow();
    const st = api.getNotificationState();
    if (expectedPart) assert.ok(st.lastNotice.includes(expectedPart), `summary ${sum} got ${st.lastNotice}`);
    else assert.equal(st.lastNotice, '');
    assert.equal(port.calls.configure.at(-1).runNow, true);
    assert.equal(st.lastCheckAt, 12345);
  }

  const failingPort = makePort({
    configure: async () => {
      throw new Error('run failed');
    },
  });
  const cFail = createNotificationCoordinator({ port: failingPort, storage: memStorage(), getRepoConfig: sampleRepo });
  await cFail.api.runInboxCheckNow();
  assert.equal(cFail.api.getNotificationState().error, 'run failed');
  cFail.dispose();
  coord.dispose();
});
