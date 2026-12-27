import '../helpers/react-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

import {
  renderInDom,
  cleanupDom,
  clickEl,
  changeSelect,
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
    settings: { watchEnabled: true, intervalMinutes: 30, includeTitles: false },
    permissionEnabled: false,
    watchScheduled: false,
    reminderMode: 'jobscheduler',
    intervalMinutes: 30,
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
  const emit = () => { for (const fn of Array.from(listeners)) fn(); };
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
    else rawSet({ lastNotice: '本次检查完成：暂无新候选' });
  };
  return {
    mock,
    getView: () => view,
    rawSet,
    emit,
    setView: async (patch) => { await actFlush(() => rawSet(patch)); },
  };
}

test('NotificationsSection hidden on web when supportsNotifications is false', async (t) => {
  t.after(cleanupDom);
  const webMock = createMockController({}, { supportsNotifications: false });
  await renderInDom(wrap(webMock.controller, React.createElement(SettingsWorkspace)));
  assert.equal(document.querySelector('[data-testid="notifications-section"]'), null);
});

test('NotificationsSection interactive flows: permission, toggles, select interval, run now, status and errors', async (t) => {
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

  await clickEl(document.querySelector('input[aria-label="后台定时检查新候选"]'));
  await waitFor(() => txt().includes('检查设置已保存'), 2000, 'watch toggle saved');

  await changeSelect(document.querySelector('select[aria-label="后台检查周期分钟"]'), '120');
  await waitFor(() => txt().includes('检查设置已保存'), 2000, 'interval select saved');
  assert.equal(h.getView().settings.intervalMinutes, 120);

  await clickEl(document.querySelector('input[aria-label="通知显示标题"]'));
  assert.equal(h.getView().settings.includeTitles, true);

  // Run now slow state and completion
  let resolveRun;
  h.mock.controller.runInboxCheckNow = () =>
    new Promise((resolve) => {
      resolveRun = resolve;
    });
  await clickEl(findButton('立即检查一次'));
  await waitFor(() => txt().includes('正在检查…'), 2000, 'busy checking label');
  await actFlush(async () => {
    h.rawSet({ lastNotice: '本次检查发现有 2 条新候选，已发出通知' });
    resolveRun();
  });
  await waitFor(() => txt().includes('本次检查发现有 2 条新候选，已发出通知'), 2000, 'run result notice');

  // Run now rejection caught
  h.mock.controller.runInboxCheckNow = async () => {
    throw new Error('manual run boom');
  };
  await clickEl(findButton('立即检查一次'));
  await waitFor(() => txt().includes('manual run boom'), 2000, 'run error displayed');

  // Update failure via string and non-Error rejection
  h.mock.controller.updateNotificationSettings = async () => {
    throw '纯字符串失败原因';
  };
  await clickEl(document.querySelector('input[aria-label="后台定时检查新候选"]'));
  await waitFor(() => txt().includes('纯字符串失败原因'), 2000, 'string error');

  h.mock.controller.updateNotificationSettings = async () => {
    throw 12345;
  };
  await clickEl(document.querySelector('input[aria-label="后台定时检查新候选"]'));
  await waitFor(() => txt().includes('检查设置保存失败'), 2000, 'fallback update error');

  // Restore update and render detail/lastCheckAt/lastNotice/view.error
  h.mock.controller.updateNotificationSettings = async (patch) => {
    h.rawSet({ settings: { ...h.getView().settings, ...patch } });
  };
  await clickEl(document.querySelector('input[aria-label="后台定时检查新候选"]'));
  await h.setView({
    watchScheduled: true,
    intervalMinutes: 120,
    detail: '原生详情内容',
    lastCheckAt: Date.UTC(2026, 11, 27, 4, 0, 0),
    lastCheckSummary: 'no-new',
    lastNotice: '上次提醒摘要',
  });
  await waitFor(() => txt().includes('已排上系统后台任务') && txt().includes('原生详情') && txt().includes('上次提醒摘要') && txt().includes('上次检查：'), 2000, 'status details rendered');
  await h.setView({ error: '协调器错误提示', lastCheckSummary: 'fetch-failed' });
  await waitFor(() => txt().includes('协调器错误提示') && txt().includes('fetch-failed'), 2000, 'view error and summary rendered');
});

test('NotificationsSection iOS unsupported mode disables watch controls and shows honest note', async (t) => {
  t.after(cleanupDom);
  const h = setupMock({ reminderMode: 'unsupported-background-check' });
  await renderInDom(wrap(h.mock.controller, React.createElement(NotificationsSection)));
  await waitFor(() => txt().includes('iOS 系统限制普通 App 在后台定时联网拉取'), 2000, 'ios note');
  assert.equal(document.querySelector('input[aria-label="后台定时检查新候选"]').disabled, true);
  assert.equal(document.querySelector('select[aria-label="后台检查周期分钟"]').disabled, true);
  assert.equal(findButton('立即检查一次').disabled, true);
  assert.ok(txt().includes('当前平台不支持'));
});
