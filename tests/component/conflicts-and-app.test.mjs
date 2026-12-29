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
  resetHash, waitFor} from '../helpers/react-env.mjs';
import { createMockController } from '../helpers/mock-controller.mjs';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import ConflictsWorkspace from '../../components/conflicts-workspace.tsx';
import YanjianApp from '../../components/yj-app.tsx';

const wrap = (controller, el) => React.createElement(ControllerContext.Provider, { value: controller }, el);
const txt = () => textOf(document.body);

const rec = (id, over = {}) => ({
  id, kind: 'note', title: 'Title ' + id, topic: 'AI', url: 'https://example.com/' + id,
  starred: false, updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'Body ' + id, ...over,
});

test('ConflictsWorkspace empty state, brief formats, local/remote resolve and manual merge variants', async (t) => {
  t.after(cleanupDom);
  let resolveImpl = async () => {};
  const resolved = [];
  const mock = createMockController({ githubConnected: true, conflicts: [], conflictsCount: 0 }, {
    actions: {
      resolveConflict: async (id, choice) => { resolved.push({ id, choice }); return resolveImpl(id, choice); },
    },
  });
  await renderInDom(wrap(mock.controller, React.createElement(ConflictsWorkspace)));
  await waitFor(() => txt().includes('当前没有待解决的冲突'), 2500, 'text present');

  const longStr = 'L'.repeat(250);
  const conflicts = [
    { id: 'k-rec', collection: 'records', entityId: 'R1', base: rec('R1'), local: rec('R1', { title: 'Local R' }), remote: rec('R1', { title: 'Remote R' }) },
    { id: 'k-dec', collection: 'decisions', entityId: 'C1', base: null, local: { status: 'dismissed', reason: '太浅', at: 't', deviceId: 'd' }, remote: null },
    { id: 'k-aliases', collection: 'aliases', entityId: 'A1', base: 'base', local: longStr, remote: { arbitrary: true } },
  ];
  await mock.setState({ conflicts, conflictsCount: 3 });
  await waitFor(() => txt().includes('正式库记录'), 2500, 'text present');
  await waitFor(() => txt().includes('候选审核决策'), 2500, 'text present');
  await waitFor(() => txt().includes('（无 / 已删除）'), 2500, 'text present');
  await waitFor(() => txt().includes('状态：dismissed，理由：太浅'), 2500, 'text present');
  assert.ok(txt().includes('（空字符串）') === false);

  // Local & remote buttons on first conflict card.
  const lis = [...document.querySelectorAll('li')];
  await clickEl(findButton('采用本机版本并同步', lis[0]));
  assert.deepEqual(resolved.at(-1), { id: 'k-rec', choice: 'local' });
  await clickEl(findButton('采用远端版本', lis[0]));
  assert.deepEqual(resolved.at(-1), { id: 'k-rec', choice: 'remote' });

  await mock.setState({ autoSyncEnabled: false });
  assert.ok(txt().includes('裁决先保存在本机'));
  assert.ok(!txt().includes('采用本机版本并同步'));
  await clickEl(findButton('采用本机版本', lis[0]));
  assert.deepEqual(resolved.at(-1), { id: 'k-rec', choice: 'local' });
  await mock.setState({ githubConnected: false, autoSyncEnabled: true });
  assert.ok(!txt().includes('采用本机版本并同步'));
  assert.ok(!txt().includes('裁决先保存在本机'));
  await mock.setState({ githubConnected: true });

  // Manual merge on records: open -> fields prefilled -> edit -> save.
  await clickEl(findButton('手动编辑合并', lis[0]));
  const titleInput = document.querySelector('input[placeholder="记录标题"]');
  assert.equal(titleInput.value, 'Local R');
  await typeInto(titleInput, 'Merged Title');
  const bodyTa = document.querySelector('textarea[placeholder="合并后的正文"]');
  await typeInto(bodyTa, 'Merged body text');
  await clickEl(findButton('保存合并结果'));
  assert.equal(resolved.at(-1).id, 'k-rec');
  assert.deepEqual(resolved.at(-1).choice.record.title, 'Merged Title');
  assert.equal(resolved.at(-1).choice.record.body, 'Merged body text');

  // Toggle manual merge open then click again to close (editingId === c.id branch).
  await clickEl(findButton('手动编辑合并', lis[0]));
  await clickEl(findButton('手动编辑合并', lis[0]));

  // Manual merge on decisions: reason sliced to 40; also when local & remote null -> choice 'local'.
  const decLi = [...document.querySelectorAll('li')].find((li) => li.textContent.includes('C1'));
  await clickEl(findButton('手动编辑合并', decLi));
  const decTa = document.querySelector('textarea[placeholder="忽略理由（≤40字）"]');
  await typeInto(decTa, '新理由'.repeat(20));
  await clickEl(findButton('保存合并结果'));
  assert.equal(resolved.at(-1).choice.decision.reason.length, 40);

  // Decisions with both local & remote null -> 'local' choice branch in manual merge.
  await mock.setState({ conflicts: [{ id: 'k-dec-empty', collection: 'decisions', entityId: 'CE', base: null, local: null, remote: null }] });
  const emptyDecLi = document.querySelector('li');
  await clickEl(findButton('手动编辑合并', emptyDecLi));
  await clickEl(findButton('保存合并结果'));
  assert.deepEqual(resolved.at(-1), { id: 'k-dec-empty', choice: 'local' });

  // Manual merge on unsupported collection ('aliases' / preferences): throws Chinese guidance into editError.
  await mock.setState({ conflicts });
  const aliasLi = [...document.querySelectorAll('li')].find((li) => li.textContent.includes('A1'));
  await clickEl(findButton('手动编辑合并', aliasLi));
  await clickEl(findButton('保存合并结果'));
  await waitFor(() => txt().includes('该类型冲突请使用上方选边按钮解决'), 2500, 'text present');
  // Cancel button closes manual editor.
  await clickEl(findButton('取消', aliasLi));

  // records conflict with local/remote/base all null -> manual save throws '缺少记录基础字段'.
  await mock.setState({ conflicts: [{ id: 'k-no-base', collection: 'records', entityId: 'NB', base: null, local: null, remote: null }] });
  const nbLi = document.querySelector('li');
  await clickEl(findButton('手动编辑合并', nbLi));
  await clickEl(findButton('保存合并结果'));
  await waitFor(() => txt().includes('缺少记录基础字段'), 2500, 'text present');

  // Non-Error thrown value in resolveConflict -> String(err) branch in catch.
  resolveImpl = async () => { throw 'plain-string-error'; };
  await clickEl(findButton('采用本机版本并同步', document.querySelector('li')));
  await waitFor(() => txt().includes('plain-string-error'), 2500, 'text present');
});

test('YanjianApp shell navigation, deep links, badges, progress, update prompt and external notice actions', async (t) => {
  t.after(cleanupDom);
  resetHash('#inbox');
  const callsOrder = [];
  const mock = createMockController({
    githubConnected: true,
    dirty: true,
    pendingEdits:3,
    conflictsCount: 2,
    syncProgress: { label: '正在提交到 GitHub', done: 2, total: 4 },
    updateAvailable: true,
    externalNotice: { kind: 'ok', text: 'Obsidian 已创建', deepLink: 'obsidian://open?vault=V&file=F' },
    feed: { items: [], records: [rec('DEEP1')], counts: { pending: 0, accepted: 0, dismissed: 0, total: 0 } },
  }, {
    syncNow: async () => { callsOrder.push('syncNow'); },
    applyWebUpdate: () => { callsOrder.push('applyWebUpdate'); },
  });
  const { controller } = mock;

  const view = await renderInDom(React.createElement(YanjianApp, { controller }));
  await actFlush();
  await waitFor(() => txt().includes('收件箱'), 2500, 'lazy InboxWorkspace loaded under hash #inbox');
  await waitFor(() => txt().includes('待同步 3'), 2500, 'dirty+connected shows pending-sync pill');
  await waitFor(() => txt().includes('正在提交到 GitHub'), 2500, 'text present');
  await waitFor(() => txt().includes('2 / 4'), 2500, 'text present');
  await waitFor(() => txt().includes('网页新版本已就绪'), 2500, 'text present');

  // Click dirty update button -> syncNow first then applyWebUpdate.
  await clickEl(findButton('先同步再更新'));
  assert.deepEqual(callsOrder, ['syncNow', 'applyWebUpdate']);

  // External notice deepLink & close buttons.
  await clickEl(findButton('打开笔记'));
  assert.ok(controller.calls.some((c) => c.method === 'openExternalUrl' && c.args[0] === 'obsidian://open?vault=V&file=F'));
  await clickEl(document.querySelector('button[aria-label="关闭提示"]'));
  assert.ok(controller.calls.some((c) => c.method === 'clearExternalNotice'));

  // Manual sync button click and dirty pill button click.
  await clickEl(document.querySelector('button[aria-label="立即同步"]'));
  assert.equal(controller.calls.filter((c) => c.method === 'syncNow').length, 2);
  await clickEl(findButton('待同步'));
  assert.equal(controller.calls.filter((c) => c.method === 'syncNow').length, 3);

  // Conflicts banner click -> navigates to #conflicts -> lazy ConflictsWorkspace renders.
  await clickEl(findButton('处多设备改动冲突待裁决'));
  await actFlush();
  assert.ok(window.location.hash.includes('#conflicts'));
  await waitFor(() => txt().includes('冲突审阅'), 2500, 'text present');

  // Deep link hash #library?record=DEEP1 -> LibraryWorkspace with editor open for DEEP1.
  await actFlush(() => {
    window.location.hash = '#library?record=DEEP1';
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  });
  await actFlush();
  await waitFor(() => txt().includes('编辑正式库记录'), 2500, 'deep link record query opens editor');
  // Closing editor calls onCloseRecord -> navigate('library') bare hash.
  await clickEl(findButton('取消', document.body.querySelector('[role="dialog"]') || document.body));
  await actFlush();
  assert.equal(window.location.hash, '#library');

  // Navigate to #settings via hash -> lazy SettingsWorkspace renders.
  await actFlush(() => {
    window.location.hash = '#settings';
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  });
  await actFlush();
  await waitFor(() => txt().includes('设置与连接'), 2500, 'text present');

  // syncing state disables sync button & non-dirty update label, and syncProgress without total shows ellipsis.
  await mock.setState({
    syncing: true,
    dirty: false,
    updateAvailable: true,
    syncProgress: { label: '正在检查远端目录' },
    externalNotice: { kind: 'err', text: 'Zotero 推送失败示例' },
  });
  assert.equal(document.querySelector('button[aria-label="立即同步"]').disabled, true);
  await waitFor(() => txt().includes('正在检查远端目录…'), 2500, 'text present');
  await waitFor(() => txt().includes('立即更新'), 2500, 'text present');
  assert.ok(!txt().includes('打开笔记'), 'error notice without deepLink hides 打开笔记 button');

  // updateAvailable when not dirty -> applyWebUpdate directly without syncNow first.
  callsOrder.length = 0;
  await clickEl(findButton('立即更新'));
  assert.deepEqual(callsOrder, ['applyWebUpdate']);
  void view;
});
