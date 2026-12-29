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
  assert.equal(
    document.querySelector('a[href="#conflicts"]').getAttribute('href'),
    '#conflicts',
  );
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  try {
    await actFlush(() => window.dispatchEvent(new window.Event('offline')));
    assert.match(content(), /设备提示离线/);
  } finally {
    delete navigator.onLine;
  }
  assert.equal(calls, 0);
});

test('manual actions wait for an in-flight request to settle before resuming', async (t) => {
  t.after(cleanupDom);
  let pause = false,
    requests = 0;
  const m = createMockController({ githubConnected: true, syncing: true });
  m.controller.syncTiming = () => ({
    paused: pause,
    rateUntil: 0,
    asOf: Date.now(),
    next: null,
    staged: null,
  });
  m.controller.syncNow = async () => {
    requests++;
  };
  m.controller.setSyncPaused = (value) => {
    pause = value;
  };
  await renderInDom(
    React.createElement(
      ControllerContext.Provider,
      { value: m.controller },
      React.createElement(SyncDetails),
    ),
  );
  const el = (id) => document.querySelector('[data-testid="' + id + '"]');
  await clickEl(el('sync-details'));
  await waitFor(() => el('sync-pause'), 3000, 'pause');
  await clickEl(el('sync-pause'));
  assert.equal(pause, true);
  await m.setState({ syncing: true, message: 'inflight' });
  assert.match(textOf(el('sync-details-panel')), /正在暂停/);
  assert.equal(el('sync-run'), null);
  await m.setState({ syncing: false });
  assert.equal(requests, 0);
  assert.match(textOf(el('sync-run')), /继续同步/);
  await clickEl(el('sync-run'));
  assert.equal(pause, false);
  assert.equal(requests, 1);
  await m.setState({ lastError: '网络连接中断或超时' });
  assert.match(textOf(el('sync-run')), /重试同步/);
  await clickEl(el('sync-run'));
  assert.equal(requests, 2);
});

test('an offline hint permits explicit sync, retry and resume while respecting a server wait', async (t) => {
  t.after(cleanupDom);
  const previous = Object.getOwnPropertyDescriptor(navigator, 'onLine');
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  t.after(() => {
    if (previous) Object.defineProperty(navigator, 'onLine', previous);
    else delete navigator.onLine;
  });
  const m = createMockController({ githubConnected: true, autoSyncEnabled: false });
  let requests = 0;
  let paused = false;
  let rateUntil = 0;
  m.controller.syncTiming = () => ({
    asOf: Date.now(),
    rateUntil,
    paused,
    next: null,
    staged: null,
  });
  m.controller.setSyncPaused = (value) => {
    paused = value;
  };
  m.controller.syncNow = async () => {
    requests++;
  };
  await renderInDom(
    React.createElement(
      ControllerContext.Provider,
      { value: m.controller },
      React.createElement(SyncDetails),
    ),
  );
  const el = (id) => document.querySelector('[data-testid="' + id + '"]');
  await clickEl(el('sync-details'));
  await waitFor(() => el('sync-run'), 3000, 'manual action');
  assert.equal(requests, 0);
  assert.equal(el('sync-run').disabled, false);
  assert.match(textOf(el('sync-details-panel')), /自动同步已关闭/);
  await clickEl(el('sync-run'));
  assert.equal(requests, 1);
  await m.setState({ lastError: '网络连接中断或超时' });
  await clickEl(el('sync-run'));
  assert.equal(requests, 2);
  await clickEl(el('sync-pause'));
  await m.setState({ lastError: null });
  await clickEl(el('sync-run'));
  assert.equal(paused, false);
  assert.equal(requests, 3);
  rateUntil = Date.now() + 60000;
  await m.setState({ lastError: 'GitHub API 限流，请稍后重试' });
  assert.equal(el('sync-run').disabled, true);
  assert.match(textOf(el('sync-details-panel')), /请求受限/);
  await clickEl(el('sync-pause'));
  await m.setState({ pendingEdits: 1 });
  await clickEl(el('sync-run'));
  assert.equal(paused, false);
  assert.equal(requests, 3);
});
