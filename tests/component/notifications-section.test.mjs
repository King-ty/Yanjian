import '../helpers/react-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

import {
  renderInDom,
  cleanupDom,
  clickEl,
  typeInto,
  findButton,
  textOf,
  actFlush,
  waitFor,
} from '../helpers/react-env.mjs';
import { createMockController } from '../helpers/mock-controller.mjs';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import { NotificationsSection } from '../../components/settings/notifications-section.tsx';
import SettingsWorkspace from '../../components/settings-workspace.tsx';

const wrap = (controller, el) => React.createElement(ControllerContext.Provider, { value: controller }, el);
const txt = () => textOf(document.body);

function setupMock(viewPatch = {}, behavior = {}) {
  let view = {
    settings: { watchEnabled: true, times: ['09:00', '20:00'], includeTitles: false },
    permissionEnabled: false,
    watchScheduled: false,
    reminderMode: 'alarm-pull',
    nextTriggerAt: 0,
    scheduledCount: 2,
    lastCheckAt: 0,
    lastFound: 0,
    lastCheckSummary: '',
    detail: '',
    lastNotice: '',
    error: '',
    ...viewPatch,
  };
  const listeners = new Set();
  const rawSet = (patch) => {
    view = { ...view, ...patch };
    for (const fn of Array.from(listeners)) fn();
  };
  const mock = createMockController({}, { supportsNotifications: true });
  mock.controller.supportsNotifications = behavior.supportsNotifications !== undefined ? behavior.supportsNotifications : true;
  mock.controller.getNotificationState = () => view;
  mock.controller.observeNotifications = (fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  };
  mock.controller.refreshNotificationStatus = async () => {
    if (behavior.refreshImpl) await behavior.refreshImpl();
  };
  mock.controller.requestNotificationPermission = async () => {
    if (behavior.requestImpl) return behavior.requestImpl();
    rawSet({ permissionEnabled: true });
    return true;
  };
  mock.controller.updateNotificationSettings = async (patch) => {
    if (behavior.updateImpl) return behavior.updateImpl(patch);
    rawSet({ settings: { ...view.settings, ...patch } });
  };
  mock.controller.runInboxCheckNow = async () => {
    if (behavior.runNowImpl) await behavior.runNowImpl();
    else rawSet({ lastNotice: '本次拉取完成：暂无新候选，未发通知' });
  };
  return {
    mock,
    getView: () => view,
    rawSet,
    setView: async (patch) => { await actFlush(() => rawSet(patch)); },
  };
}

test('NotificationsSection hidden on web when supportsNotifications is false', async (t) => {
  t.after(cleanupDom);
  const webMock = createMockController({}, { supportsNotifications: false });
  await renderInDom(wrap(webMock.controller, React.createElement(SettingsWorkspace)));
  assert.equal(document.querySelector('[data-testid="notifications-section"]'), null);
});

test('NotificationsSection interactive flows: permission, time points edit/add/remove, run now, errors', async (t) => {
  t.after(cleanupDom);
  const h = setupMock();
  await renderInDom(wrap(h.mock.controller, React.createElement(NotificationsSection)));
  await waitFor(() => txt().includes('系统通知权限：未开启'), 2000, 'permission text');

  await clickEl(findButton('开启通知权限'));
  await waitFor(() => txt().includes('已开启系统通知权限'), 2000, 'permission granted');

  h.mock.controller.requestNotificationPermission = async () => false;
  await clickEl(findButton('开启通知权限'));
  await waitFor(() => txt().includes('系统通知权限未开启，可在系统设置中允许研笺通知'), 2000, 'permission denied');

  h.mock.controller.requestNotificationPermission = async () => {
    throw new Error('perm rejected');
  };
  await clickEl(findButton('开启通知权限'));
  await waitFor(() => txt().includes('perm rejected'), 2000, 'permission error text');

  h.mock.controller.requestNotificationPermission = async () => {
    throw null;
  };
  await clickEl(findButton('开启通知权限'));
  await waitFor(() => txt().includes('请求通知权限失败'), 2000, 'permission non-Error fallback');

  await clickEl(document.querySelector('input[aria-label="定时拉取新候选"]'));
  await waitFor(() => txt().includes('时间设置已保存'), 2000, 'watch toggle saved');

  // Time input: empty ignored, valid applied
  await typeInto(document.querySelector('input[aria-label="推送时间点1"]'), '');
  await typeInto(document.querySelector('input[aria-label="推送时间点1"]'), '08:30');
  await waitFor(() => h.getView().settings.times.includes('08:30'), 2000, 'timepoint 1 updated');

  // Add and remove time point
  await clickEl(findButton('添加时间点'));
  assert.equal(h.getView().settings.times.length, 3);
  await clickEl(document.querySelector('button[aria-label="删除时间点3"]'));
  assert.equal(h.getView().settings.times.length, 2);

  // With only 1 time point, remove buttons disappear
  await clickEl(document.querySelector('button[aria-label="删除时间点2"]'));
  assert.equal(h.getView().settings.times.length, 1);
  assert.equal(document.querySelector('button[aria-label="删除时间点1"]'), null);

  // includeTitles toggle
  await clickEl(document.querySelector('input[aria-label="通知显示标题"]'));
  assert.equal(h.getView().settings.includeTitles, true);

  // Run now slow state and completion
  let resolveRun;
  h.mock.controller.runInboxCheckNow = () =>
    new Promise((resolve) => {
      resolveRun = resolve;
    });
  await clickEl(findButton('立即拉取一次'));
  await waitFor(() => txt().includes('正在拉取…'), 2000, 'busy pulling label');
  await actFlush(async () => {
    h.rawSet({ lastNotice: '本次拉取发现有 2 条新候选，已发出通知' });
    resolveRun();
  });
  await waitFor(() => txt().includes('本次拉取发现有 2 条新候选，已发出通知'), 2000, 'run result notice');

  h.mock.controller.runInboxCheckNow = async () => {
    throw new Error('manual run boom');
  };
  await clickEl(findButton('立即拉取一次'));
  await waitFor(() => txt().includes('manual run boom'), 2000, 'run error displayed');

  h.mock.controller.updateNotificationSettings = async () => {
    throw '纯字符串失败原因';
  };
  await clickEl(document.querySelector('input[aria-label="定时拉取新候选"]'));
  await waitFor(() => txt().includes('纯字符串失败原因'), 2000, 'string error');

  h.mock.controller.updateNotificationSettings = async () => {
    throw 12345;
  };
  await clickEl(document.querySelector('input[aria-label="定时拉取新候选"]'));
  await waitFor(() => txt().includes('时间设置保存失败'), 2000, 'fallback update error');

  h.mock.controller.updateNotificationSettings = async (patch) => {
    h.rawSet({ settings: { ...h.getView().settings, ...patch } });
  };
  await clickEl(document.querySelector('input[aria-label="定时拉取新候选"]'));
  await h.setView({
    watchScheduled: true,
    scheduledCount: 2,
    nextTriggerAt: Date.UTC(2026, 11, 27, 20, 0, 0),
    detail: '原生详情内容',
    lastCheckAt: Date.UTC(2026, 11, 27, 4, 0, 0),
    lastCheckSummary: 'no-new',
    lastNotice: '上次提醒摘要',
  });
  await waitFor(() => txt().includes('已开启') && txt().includes('已排 2 个时间点') && txt().includes('原生详情内容') && txt().includes('上次提醒摘要') && txt().includes('上次拉取：'), 2000, 'status details rendered');
  await h.setView({ error: '协调器错误提示' });
  await waitFor(() => txt().includes('协调器错误提示'), 2000, 'view error rendered');
});

test('NotificationsSection iOS keeps foreground sync times editable without background reminders', async (t) => {
  t.after(cleanupDom);
  const h = setupMock({ reminderMode: 'unsupported-background-check' });
  await renderInDom(wrap(h.mock.controller, React.createElement(NotificationsSection)));
  await waitFor(() => txt().includes('iOS 系统限制普通 App 在后台定时联网拉取'), 2000, 'ios note');
  assert.equal(document.querySelector('input[aria-label="定时拉取新候选"]').disabled, true);
  assert.equal(document.querySelector('input[aria-label="推送时间点1"]').disabled, false);
  assert.equal(findButton('立即拉取一次').disabled, true);
  assert.ok(txt().includes('当前平台不支持'));
});

test('checks show the latest twenty outcomes, codes, timing, count and last success',async t=>{
 t.after(cleanupDom);
 const at=Date.UTC(2026,2,1), row={at,ms:32,result:'no-new',status:200,found:0};
 const checks=Array.from({length:20},(_,i)=>({...row,at:at-i}));
 checks[0]={...row,ms:712,result:'limited',status:429};
 const h=setupMock({checks,lastCheckAt:at,lastCheckSummary:'limited',lastSuccessAt:at-1});
 await renderInDom(wrap(h.mock.controller,React.createElement(NotificationsSection)));
 const section=()=>document.querySelector('[data-testid="watch-history"]');
 assert.equal(section().querySelectorAll('li').length,20);
 for(const s of ['本机检查记录','上次成功检查','没有新增候选','检查受到限流','712 ms','HTTP 429','候选数 0']) assert.ok(textOf(section()).includes(s),s);
 await h.setView({checks:[{...row,result:'unauthorized',status:403}]});
 assert.match(textOf(section()),/仓库不存在或无权读取/);
 await h.setView({checks:[],lastSuccessAt:0});
 assert.match(textOf(section()),/尚无检查记录/);
});

test('sharing is opt-in per preview, errors keep manual export available',async t=>{
 t.after(cleanupDom);
 const h=setupMock();await h.mock.setState({githubConnected:true});
 const calls=[];let fail=true;
 h.mock.controller.previewChecks=async()=>({
   text:'{"checks":[]}',
   copy:async()=>{calls.push('copy')},
   save:async()=>{calls.push('save')},
   submit:async()=>{calls.push('submit');if(fail)throw Error('private context')}
 });
 const el=name=>document.querySelector('[data-testid="report-'+name+'"]');
 await renderInDom(wrap(h.mock.controller,React.createElement(NotificationsSection)));
 assert.equal(el('text'),null);await clickEl(el('preview'));
 assert.equal(el('text').value,'{"checks":[]}');
 assert.equal(el('submit').disabled,true);await clickEl(el('consent'));await clickEl(el('close'));
 assert.deepEqual(calls,[]);await clickEl(el('preview'));assert.equal(el('consent').checked,false);
 await clickEl(el('copy'));await clickEl(el('consent'));await clickEl(el('submit'));
 assert.ok(txt().includes('提交未确认'));assert.ok(!txt().includes('private context'));
 await clickEl(el('save'));fail=false;await clickEl(el('submit'));
 assert.equal(el('submit'),null);assert.deepEqual(calls,['copy','submit','save','submit']);
});

test('copy uses a temporary selection on WebViews without a clipboard API',async t=>{
 const {copyCheckText}=await import('../../lib/platform/check-clipboard.ts');
 const old=Object.getOwnPropertyDescriptor(navigator,'clipboard');
 const oldExec=document.execCommand;
 t.after(()=>{if(old)Object.defineProperty(navigator,'clipboard',old);else delete navigator.clipboard;document.execCommand=oldExec});
 let copied='';
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>{copied=s}}});
 await copyCheckText('native');assert.equal(copied,'native');
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error()}}});
 document.execCommand=cmd=>{copied=document.querySelector('textarea').value;return cmd==='copy'};
 await copyCheckText('selected');assert.equal(copied,'selected');
 assert.equal(document.querySelector('textarea'),null);
 document.execCommand=()=>false;
 await assert.rejects(copyCheckText('aborted'));assert.equal(document.querySelector('textarea'),null);
});
