import '../helpers/react-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {
  renderInDom,
  cleanupDom,
  clickEl,
  waitFor,
  textOf,
  actFlush,
} from '../helpers/react-env.mjs';
import { createMockController } from '../helpers/mock-controller.mjs';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import { SyncDetails } from '../../components/sync-details.tsx';
test('sync details show actual timing, staged count, progress and errors without requesting sync', async (t) => {
  t.after(cleanupDom);
  const mock = createMockController({
    githubConnected: true,
    dirty: true,
    pendingEdits: 7,
  });
  let timing = {
    asOf: Date.now(),
    rateUntil: 0,
    next: Date.now() + 9000,
    staged: null,
  };
  let calls = 0;
  mock.controller.syncTiming = () => timing;
  mock.controller.syncNow = async () => {
    calls++;
  };
  await renderInDom(
    React.createElement(
      ControllerContext.Provider,
      { value: mock.controller },
      React.createElement(SyncDetails),
    ),
  );
  await clickEl(document.querySelector('[data-testid=sync-details]'));
  const content = () =>
    textOf(document.querySelector('[data-testid=sync-details-panel]'));
  await waitFor(
    () => document.querySelector('[data-testid=sync-details-panel]'),
    3000,
    'panel',
  );
  assert.match(content(), /上次成功同步/);
  assert.match(content(), /尚未同步/);
  timing = { ...timing, staged: { done: 8, total: 18 }, rateUntil: Date.now() + 12000 };
  await mock.setState({
    lastError: 'GitHub API 限流，请稍后重试',
    lastSyncedAt: '2026-01-10T00:00:00Z',
  });
  assert.match(content(), /最早重试时间/);
  assert.match(content(), /8 \/ 18/);
  timing = { ...timing, rateUntil: 0 };
  await mock.setState({
    syncing: true,
    lastError: null,
    syncProgress: { label: '正在拉取变更文件', done: 12, total: 18 },
  });
  assert.equal(document.querySelector('progress').value, 12);
  await mock.setState({
    syncing: false,
    syncProgress: null,
    autoSyncEnabled: false,
    conflictsCount: 2,
  });
  assert.match(content(), /等待手动同步/);
  assert.match(content(), /存在冲突/);
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  try {
    await actFlush(() => window.dispatchEvent(new window.Event('offline')));
    assert.match(content(), /当前离线/);
  } finally {
    delete navigator.onLine;
  }
  assert.equal(calls, 0);
});
