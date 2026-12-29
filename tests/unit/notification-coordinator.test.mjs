import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createMobileNotificationPort,
  validNotificationTarget,
  validTimePoints,
  validInboxWatchRepo,
} from '../../lib/platform/mobile/notifications.ts';
import { createMobilePlatform } from '../../lib/platform/mobile/platform.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFY_SETTINGS_KEY,
  isValidTimePoints,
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
  reminderMode: 'alarm-pull',
  nextTriggerAt: 0,
  scheduledCount: 2,
  lastCheckAt: 0,
  lastFound: 0,
  lastCheckSummary: 'never',
  ...over,
});

const sampleRepo = () => ({ ownerRepo: 'owner/repo', branch: 'main' });

test('notifications bridge port validates timepoints args and response shapes with exact timeouts', async () => {
  assert.equal(validNotificationTarget('#inbox'), true);
  assert.equal(validNotificationTarget('inbox'), false);
  assert.equal(validNotificationTarget('#bad space'), false);

  assert.equal(validTimePoints(['09:00']), true);
  assert.equal(validTimePoints(['09:00', '20:30']), true);
  assert.equal(validTimePoints(['23:59']), true);
  assert.equal(validTimePoints([]), false);
  assert.equal(validTimePoints(['25:00']), false);
  assert.equal(validTimePoints(['09:60']), false);
  assert.equal(validTimePoints(['9:00']), false);
  assert.equal(validTimePoints(['09:00', 5]), false);
  assert.equal(validTimePoints('09:00'), false);
  assert.equal(validTimePoints(['09:00', '10:00', '11:00', '12:00', '13:00', '14:00']), false);

  assert.equal(validInboxWatchRepo(sampleRepo()), true);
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
    sampleStatus({ nextTriggerAt: NaN }),
    sampleStatus({ nextTriggerAt: '0' }),
    sampleStatus({ scheduledCount: -1 }),
    sampleStatus({ scheduledCount: 1.5 }),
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

  nextRes = sampleStatus({ reminderMode: 'timepoint-timer+work-fallback' });
  await p.configureWatch({ enabled: true, times: ['20:00', '09:00'], includeTitles: false, runNow: true, repo: { ...sampleRepo(), expectedRepoId: 99 } });
  assert.equal(calls.at(-1).cmd, 'notifications.configureWatch');
  assert.equal(calls.at(-1).opts.timeoutMs, 35000);
  assert.equal(calls.at(-1).args.runNow, true);
  assert.deepEqual(calls.at(-1).args.times, ['09:00', '20:00']);
  assert.equal(calls.at(-1).args.repo.expectedRepoId, 99);

  await p.configureWatch({ enabled: false, times: ['09:00'], includeTitles: true, repo: sampleRepo() });
  assert.equal(calls.at(-1).opts.timeoutMs, 15000);
  assert.equal(calls.at(-1).args.runNow, false);
  assert.equal('expectedRepoId' in calls.at(-1).args.repo, false);

  for (const bad of [
    null,
    { enabled: 1, times: ['09:00'], includeTitles: false, repo: sampleRepo() },
    { enabled: true, times: [], includeTitles: false, repo: sampleRepo() },
    { enabled: true, times: ['09:00'], includeTitles: 'no', repo: sampleRepo() },
    { enabled: true, times: ['09:00'], includeTitles: false, repo: { ownerRepo: 'bad', branch: 'main' } },
  ]) {
    await assert.rejects(p.configureWatch(bad), (e) => e.code === 'invalid_args');
  }
  nextRes = { bad: true };
  await assert.rejects(
    p.configureWatch({ enabled: true, times: ['09:00'], includeTitles: false, repo: sampleRepo() }),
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
  const calls = { configure: [] };
  return {
    calls,
    async configureWatch(opts) {
      calls.configure.push(opts);
      if (handlers.configure) return handlers.configure(opts, calls.configure.length);
      return sampleStatus({ watchScheduled: opts.enabled });
    },
    async status() {
      if (handlers.status) return handlers.status();
      return sampleStatus();
    },
    async requestPermission() {
      if (handlers.permission) return handlers.permission();
      return { permissionEnabled: true };
    },
    async postLocal() {
      return { posted: true };
    },
  };
}

test('withNoopNotificationApi and pure timepoints helpers behave as expected', async () => {
  assert.equal(isValidTimePoints(['09:00']), true);
  assert.equal(isValidTimePoints([]), false);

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

  const validTimesStored = createNotificationCoordinator({
    port: makePort(),
    storage: memStorage({ [NOTIFY_SETTINGS_KEY]: JSON.stringify({ times: ['20:00', '09:00', '09:00'] }) }),
    getRepoConfig: sampleRepo,
  });
  assert.deepEqual(validTimesStored.api.getNotificationState().settings.times, ['09:00', '20:00']);

  const partial = createNotificationCoordinator({
    port: makePort(),
    storage: memStorage({
      [NOTIFY_SETTINGS_KEY]: JSON.stringify({ watchEnabled: false, times: ['25:00'], includeTitles: true }),
    }),
    getRepoConfig: sampleRepo,
  });
  assert.deepEqual(partial.api.getNotificationState().settings, {
    watchEnabled: false,
    times: ['09:00', '20:00'],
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

  const c1 = createNotificationCoordinator({
    port: makePort({
      configure: async () => {
        throw new Error('cfg fail');
      },
      status: async () => sampleStatus({ reminderMode: 'alarm-pull', nextTriggerAt: 0, lastCheckSummary: 'baseline' }),
    }),
    storage: memStorage(),
    getRepoConfig: sampleRepo,
  });
  await c1.start();
  assert.equal(c1.api.getNotificationState().error, 'cfg fail');
  assert.equal(c1.api.getNotificationState().reminderMode, 'alarm-pull');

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
      nextTriggerAt: 999999,
      scheduledCount: opts.times.length,
      reminderMode: 'alarm-pull',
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

  port.requestPermission = async () => {
    throw 'perm raw';
  };
  assert.equal(await api.requestNotificationPermission(), false);
  assert.equal(api.getNotificationState().error, 'perm raw');

  for (const bad of [{ watchEnabled: 'x' }, { includeTitles: 1 }, { times: [] }, { times: ['9:00'] }, { times: undefined }]) {
    await assert.rejects(api.updateNotificationSettings(bad), /非法的推送时间点设置/);
  }
  assert.ok(api.getNotificationState().error.length > 0);

  store.throwOnSet = true;
  await assert.rejects(api.updateNotificationSettings({ watchEnabled: true }), /set quota/);
  store.throwOnSet = false;

  handlers.configure = async () => {
    throw new Error('native cfg down');
  };
  await assert.rejects(api.updateNotificationSettings({ times: ['07:30', '19:00'] }), /native cfg down/);
  assert.equal(api.getNotificationState().error, 'native cfg down');

  handlers.configure = async () => sampleStatus({ reminderMode: 'unsupported-background-check' });
  await api.updateNotificationSettings({ watchEnabled: true });
  assert.equal(api.getNotificationState().lastNotice, '当前平台不支持到点自动拉取');

  handlers.configure = async (opts) => sampleStatus({ reminderMode: 'alarm-pull', scheduledCount: opts.times.length, nextTriggerAt: 123456 });
  await api.updateNotificationSettings({ times: ['20:00', '09:00'], includeTitles: true });
  assert.deepEqual(api.getNotificationState().settings.times, ['09:00', '20:00']);
  assert.equal(api.getNotificationState().nextTriggerAt, 123456);
  assert.ok(api.getNotificationState().lastNotice.includes('每天 09:00、20:00 拉取一次'));
  assert.deepEqual(JSON.parse(store.getItem(NOTIFY_SETTINGS_KEY)), {
    watchEnabled: true,
    times: ['09:00', '20:00'],
    includeTitles: true,
  });

  await api.updateNotificationSettings({ watchEnabled: false });
  assert.equal(api.getNotificationState().lastNotice, '已关闭到点自动检查');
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
    ['unsupported', 0, '不支持客户端到点'],
    ['unsupported-background-check', 0, '不支持客户端到点'],
    ['credential-unavailable', 0, '无法读取凭据'],
    ['incomplete', 24, '至少发现 24 条新候选'],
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

test('iOS keeps foreground times without configuring unsupported watches, reads permission on demand', async()=>{
 const store=memStorage();let queried=0,scheduled=0;
 const c=createNotificationCoordinator({storage:store,backgroundChecks:false,getRepoConfig:()=>({ownerRepo:'',branch:'main'}),
 port:{
  async configureWatch(){scheduled++;throw new Error('unsupported watch should not be configured')},
  async status(){queried++;return sampleStatus({reminderMode:'unsupported-background-check',permissionEnabled:true,watchScheduled:false})}
 }});
 await c.start();
 assert.equal(c.api.getNotificationState().reminderMode,'unsupported-background-check');
 await c.api.updateNotificationSettings({times:['13:42']});
 assert.deepEqual(JSON.parse(store.getItem(NOTIFY_SETTINGS_KEY)).times,['13:42']);
 await c.api.runInboxCheckNow();
 assert.equal(scheduled,0);
 assert.equal(queried,0);
 assert.equal(c.api.getNotificationState().error,'');
 await c.api.refreshNotificationStatus();assert.equal(queried,1);
 assert.equal(c.api.getNotificationState().permissionEnabled,true);c.dispose();
});

test('check history is parsed at the native boundary and cannot be mutated through the view',async()=>{
 const at=Date.UTC(2026,2,1), row={at,ms:512,result:'limited',found:0,status:429};
 const data=sampleStatus({lastSuccessAt:at-1000,checks:[null,{...row,debug:'synthetic_value'}],lastCheckSummary:'limited'});
 const port=createMobileNotificationPort(async()=>data);
 const c=createNotificationCoordinator({port,storage:memStorage(),getRepoConfig:()=>({ownerRepo:'test/repo',branch:'main'})});
 await c.api.runInboxCheckNow();
 const view=c.api.getNotificationState();
 assert.equal(view.lastNotice,'检查受到限流');
 assert.deepEqual(view.checks,[row]);assert.equal(view.lastSuccessAt,at-1000);
 view.checks[0].result='modified';assert.deepEqual(c.api.getNotificationState().checks,[row]);
 data.lastCheckSummary='unauthorized';await c.api.runInboxCheckNow();
 assert.equal(c.api.getNotificationState().lastNotice,'仓库不存在或无权读取');
 c.dispose();
});
