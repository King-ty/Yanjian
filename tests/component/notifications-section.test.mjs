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
    settings: { newCandidatesEnabled: true, dailyEnabled: false, hour: 9, minute: 0, includeTitles: false },
    permissionEnabled: false,
    scheduledDaily: false,
    reminderMode: 'mock-mode',
    detail: '',
    lastNotice: '',
    error: '',
    pending: 2,
    ...viewPatch,
  };
  const listeners = new Set();
  const emit = () => { for (const fn of Array.from(listeners)) fn(); };
  const mock = createMockController({}, { supportsNotifications: true });
  mock.controller.supportsNotifications = behavior.supportsNotifications !== undefined ? behavior.supportsNotifications : true;
  mock.controller.getNotificationState = () => view;
  mock.controller.observeNotifications = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  mock.controller.refreshNotificationStatus = async () => {
    if (behavior.refreshImpl) await behavior.refreshImpl();
  };
  mock.controller.requestNotificationPermission = async () => {
    if (behavior.requestImpl) return behavior.requestImpl();
    rawSet({ permissionEnabled: true });
    return true;
  };
  mock.controller.updateNotificationSettings = async (patch) => {
    if (behavior.updateImpl) return behavior.updateImpl(patch, (p) => { view = { ...view, settings: { ...view.settings, ...p } }; emit(); });
    rawSet({ settings: { ...view.settings, ...patch } });
  };
  const rawSet = (patch) => { view = { ...view, ...patch }; emit(); };
  return {
    mock,
    getView: () => view,
    rawSet,
    setView: async (patch) => { await actFlush(() => rawSet(patch)); },
  };
}

test('NotificationsSection hidden on web and full interactive flows (permission, toggles, hour/minute, errors)', async (t) => {
  t.after(cleanupDom);

  // 1) Web hidden
  const webMock = createMockController({}, { supportsNotifications: false });
  await renderInDom(wrap(webMock.controller, React.createElement(SettingsWorkspace)));
  assert.equal(document.querySelector('[data-testid="notifications-section"]'), null);
});

test('NotificationsSection mobile full interactive flows (permission, toggles, hour/minute, errors)', async (t) => {
  t.after(cleanupDom);
  // Mobile visible flows
  const h = setupMock();
  await renderInDom(wrap(h.mock.controller, React.createElement(NotificationsSection)));
  await waitFor(() => txt().includes('系统通知权限：未开启'), 2000, 'permission text');

  // Request permission granted
  await clickEl(findButton('开启通知权限'));
  await waitFor(() => txt().includes('已开启系统通知权限'), 2000, 'permission granted msg');

  // Request permission not granted (returns false)
  const hFalse = h;
  hFalse.mock.controller.requestNotificationPermission = async () => false;
  await clickEl(findButton('开启通知权限'));
  await waitFor(() => txt().includes('系统通知权限未开启，可在系统设置中允许'), 2000, 'permission false msg');

  // Request permission throws -> local error
  hFalse.mock.controller.requestNotificationPermission = async () => { throw new Error('perm rejected'); };
  await clickEl(findButton('开启通知权限'));
  await waitFor(() => txt().includes('perm rejected'), 2000, 'permission error text');

  // Toggle new candidates, daily, includeTitles via checkboxes by aria-label
  const newCand = document.querySelector('input[aria-label="新候选同步提醒"]');
  await clickEl(newCand);
  await waitFor(() => txt().includes('通知设置已保存'), 2000, 'saved after toggle newCand');

  await clickEl(document.querySelector('input[aria-label="每日定时提醒"]'));
  await waitFor(() => txt().includes('通知设置已保存'), 2000, 'saved after daily');

  // Update mock view to show scheduled + detail + lastNotice rendering
  await h.setView({
    scheduledDaily: true,
    detail: '原生详情内容',
    lastNotice: '上次提醒摘要',
  });
  await waitFor(() => txt().includes('已排上每日提醒') && txt().includes('原生详情内容') && txt().includes('上次提醒摘要'), 2000, 'detail/notice rendered');

  // Hour/minute number inputs (empty value ignored, valid values applied)
  await typeInto(document.querySelector('input[aria-label="提醒小时"]'), '');
  await typeInto(document.querySelector('input[aria-label="提醒小时"]'), '6');
  await typeInto(document.querySelector('input[aria-label="提醒分钟"]'), '');
  await typeInto(document.querySelector('input[aria-label="提醒分钟"]'), '30');
  await waitFor(() => txt().includes('通知设置已保存'), 2000, 'saved after hour/min');

  // includeTitles checkbox
  await clickEl(document.querySelector('input[aria-label="通知显示标题"]'));

  // Update failure via rejecting updateNotificationSettings (string thrown -> toErrorMessage string branch)
  h.mock.controller.updateNotificationSettings = async () => { throw '纯字符串失败原因'; };
  await clickEl(document.querySelector('input[aria-label="新候选同步提醒"]'));
  await waitFor(() => txt().includes('纯字符串失败原因'), 2000, 'string error displayed');

  // Non-Error rejection fallback message
  h.mock.controller.updateNotificationSettings = async () => { throw 12345; };
  await clickEl(document.querySelector('input[aria-label="新候选同步提醒"]'));
  await waitFor(() => txt().includes('通知设置保存失败'), 2000, 'fallback error displayed');

  // view.error when localErr empty
  h.mock.controller.updateNotificationSettings = async (patch) => { h.rawSet({ settings: { ...h.getView().settings, ...patch } }); };
  await clickEl(document.querySelector('input[aria-label="新候选同步提醒"]'));
  await waitFor(() => txt().includes('通知设置已保存'), 2000, 'cleared localErr');
  await h.setView({ error: '协调器错误提示' });
  await waitFor(() => txt().includes('协调器错误提示'), 2000, 'view error rendered');
});

test('NotificationsSection permission non-Error rejection fallback and busy state', async (t) => {
  t.after(cleanupDom);
  const h = setupMock({}, { requestImpl: async () => { throw null; } });
  await renderInDom(wrap(h.mock.controller, React.createElement(NotificationsSection)));
  await waitFor(() => document.querySelector('[data-testid="notifications-section"]') !== null, 2000, 'section rendered');
  await clickEl(findButton('开启通知权限'));
  await waitFor(() => txt().includes('请求通知权限失败'), 2000, 'fallback permission error');
});
