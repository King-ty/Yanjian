import '../helpers/react-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

import {
  renderInDom,
  cleanupDom,
  clickEl,
  typeInto,
  changeSelect,
  findButton,
  textOf,
  actFlush, settleAct, waitFor} from '../helpers/react-env.mjs';
import { createMockController } from '../helpers/mock-controller.mjs';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import { EmptyRepository } from '../../lib/app/repository-identity.ts';
import { GitHubSection } from '../../components/settings/github-section.tsx';
import { ZoteroSection } from '../../components/settings/zotero-section.tsx';
import { ObsidianSection } from '../../components/settings/obsidian-section.tsx';
import SettingsWorkspace from '../../components/settings-workspace.tsx';
import AgentTokensPanel from '../../components/agent-tokens-panel.tsx';

const wrap = (controller, el) => React.createElement(ControllerContext.Provider, { value: controller }, el);
const txt = () => textOf(document.body);

function inputByLabel(scope, labelText) {
  const labels = [...scope.querySelectorAll('label')];
  const lab = labels.find((l) => (l.textContent || '').includes(labelText));
  assert.ok(lab, 'label not found: ' + labelText);
  return lab.querySelector('input, select, textarea');
}

test('GitHubSection PAT save keeps success message after inner form remount; error/OAuth/disconnect/sync branches', async (t) => {
  t.after(cleanupDom);
  let setStateFn;
  const mock = createMockController({ gatewayUrl: '', githubConnected: false }, {
    connectWithPat: async (opts) => {
      if (opts.token === 'bad') throw new Error('仓库格式应为 owner/repo');
      await setStateFn({
        githubConnected: true,
        repositorySetup:'existing',lastSyncedAt:'2026-12-25T10:00:00Z',
        credentialStatus: { github: true, zotero: false, obsidianVault: false },
        connection: { ownerRepo: opts.ownerRepo.trim(), branch: opts.branch || 'main', expectedRepoId: 123 },
      });
    },
    startOAuth: async (remember) => {
      if (remember === false) throw new Error('网关地址需为 https:// 开头');
    },
  });
  setStateFn = mock.setState;
  const { controller } = mock;
  await renderInDom(wrap(controller, React.createElement(GitHubSection)));

  await waitFor(() => txt().includes('未连接（当前为本机模式）'), 2500, 'text present');
  await clickEl(findButton('GitHub 令牌（PAT）配置教程'));
  await actFlush();
  await waitFor(() => txt().includes('Only select repositories'), 2500, 'collapsible content expanded');

  assert.equal(document.querySelectorAll('input[placeholder="https://gateway.example.com"]').length,0);
  await clickEl(findButton('高级设置'));
  const gwInput = inputByLabel(document.body, '兼容网关地址');
  await typeInto(gwInput, 'https://gw.example');
  assert.equal(controller.calls.some((c) => c.method === 'setGatewayUrl'), false);
  await clickEl(findButton('确认地址并启用网关'));
  await mock.setState({gatewayUrl:'https://gw.example'});
  assert.ok(controller.calls.some((c) => c.method === 'setGatewayUrl' && c.args[0] === 'https://gw.example'));

  const oauthRememberBox = inputByLabel(document.body, '在此浏览器记住令牌');
  await clickEl(oauthRememberBox);
  await clickEl(findButton('使用 GitHub 一键登录'));
  await waitFor(() => txt().includes('网关地址需为 https:// 开头'), 2500, 'text present');

  await clickEl(findButton('停用网关'));
  await mock.setState({gatewayUrl:''});
  assert.equal(controller.calls.filter(c=>c.method==='setGatewayUrl').length,2);
  const patInput = document.querySelector('input[placeholder="github_pat_…"]');
  await typeInto(patInput, 'bad');
  await clickEl(findButton('验证并保存连接'));
  await waitFor(() => txt().includes('仓库格式应为 owner/repo'), 2500, 'text present');

  await typeInto(patInput, 'github_pat_valid_123456');
  await clickEl(findButton('验证并保存连接'));
  await waitFor(() => txt().includes('已验证仓库权限并连接成功！'), 2500, 'success message survives inner form remount');
  await waitFor(() => txt().includes('已配置 Token'), 2500, 'text present');

  await clickEl(findButton('立即同步'));
  assert.ok(controller.calls.some((c) => c.method === 'syncNow'));
  await clickEl(findButton('断开并清除本机 Token'));
  assert.ok(controller.calls.some((c) => c.method === 'disconnectGitHub'));

  await mock.setState({ lastError: '同步失败测试消息', lastSyncedAt: '2026-12-25T10:00:00.000Z', syncMessage: '已是最新' });
  await waitFor(() => txt().includes('同步失败测试消息'), 2500, 'text present');
  await waitFor(() => txt().includes('已是最新'), 2500, 'text present');
});

test('ZoteroSection manual collection uppercase, save dropdown, select key success/error, saved-key refresh and clear', async (t) => {
  t.after(cleanupDom);
  let failColKey = false;
  let failRefresh = false;
  let setStateFn;
  const mock = createMockController({
    credentialStatus: { github: false, zotero: false, obsidianVault: false },
    integrations: { version: 1 },
  }, {
    saveZoteroCredentials: async (opts) => {
      if (opts.userId === 'bad') throw new Error('用户 ID 应为数字');
      await setStateFn({ integrations: { version: 1, zotero: { userId: opts.userId, collectionKey: opts.collectionKey || '', autoPush: opts.autoPush } } });
      return [{ key: 'COLL0001', name: 'AI Papers' }, { key: 'COLL0002', name: 'Agents' }];
    },
    setZoteroCollectionKey: async (k) => {
      if (failColKey) throw new Error('收藏夹 Key 格式不正确 (' + k + ')');
    },
    fetchZoteroCollectionsList: async () => {
      if (failRefresh) throw new Error('Zotero API Key 无效');
      return [{ key: 'COLL0001', name: 'AI Papers' }];
    },
  });
  setStateFn = mock.setState;
  const { controller } = mock;
  await renderInDom(wrap(controller, React.createElement(ZoteroSection)));

  const getZCard = () => [...document.querySelectorAll('section')].find((s) => s.textContent.includes('Zotero 直连推送'));
  const buttonsInZ = () => [...getZCard().querySelectorAll('button')];

  const userInput = inputByLabel(getZCard(), 'Zotero 用户 ID');
  const keyInput = getZCard().querySelector('input[type="password"]');
  const colInput = inputByLabel(getZCard(), '默认收藏夹');
  assert.equal(colInput.tagName, 'INPUT');
  await typeInto(colInput, 'abcd1234');
  assert.equal(colInput.value, 'ABCD1234', 'manual collection key uppercased');

  await typeInto(userInput, 'bad');
  await typeInto(keyInput, 'key-1234567890123456');
  await clickEl(buttonsInZ()[0]);
  await waitFor(() => txt().includes('用户 ID 应为数字'), 2500, 'text present');

  await typeInto(userInput, '12345');
  const modes=getZCard().querySelector('select[aria-label="Zotero 推送方式"]');
  assert.equal(modes.value,'after-sync');
  await changeSelect(modes,'manual');
  assert.ok(controller.calls.some(c=>c.method==='setZoteroMode'&&c.args[0]==='manual'));

  await clickEl(buttonsInZ()[0]);
  await waitFor(() => txt().includes('Zotero 连接成功（读取到 2 个收藏夹'), 2500, 'success message present after state update');
  const dropdown = inputByLabel(document.body, '默认收藏夹');
  assert.equal(dropdown.tagName, 'SELECT');

  failColKey = true;
  await changeSelect(dropdown, 'COLL0002');
  await waitFor(() => txt().includes('收藏夹 Key 格式不正确'), 2500, 'dropdown key error displayed');
  failColKey = false;

  await mock.setState({ credentialStatus: { github: false, zotero: true, obsidianVault: false } });
  assert.ok(findButton('清除本机 Key', getZCard()));
  await clickEl(findButton('清除本机 Key', getZCard()));
  assert.ok(controller.calls.some((c) => c.method === 'clearZoteroKey'));

  await clickEl(buttonsInZ()[0]);
  await waitFor(() => txt().includes('已读取 1 个收藏夹，请在下拉框选择默认收藏夹。'), 2500, 'text present');

  failRefresh = true;
  await clickEl(buttonsInZ()[0]);
  await waitFor(() => txt().includes('Zotero API Key 无效'), 2500, 'text present');

  await clickEl(getZCard().querySelectorAll('input[type="checkbox"]')[0]);
});

test('ObsidianSection repoId lookup, public repo rejection, provided repoId and error handling', async (t) => {
  t.after(cleanupDom);
  let publicMode = false;
  let failSave = false;
  let setStateFn;
  const mock = createMockController({}, {
    fetchGitHubRepoMeta: async () => ({ id: publicMode ? 0 : 777888, private: !publicMode }),
    saveObsidianConfig: async () => {
      if (failSave) throw new Error('保存 Obsidian 失败测试');
      await setStateFn({ integrations: { version: 1, obsidian: { repo: 'o/v', repoId: '777888' } } });
    },
  });
  setStateFn = mock.setState;
  const { controller } = mock;
  await renderInDom(wrap(controller, React.createElement(ObsidianSection)));

  await typeInto(inputByLabel(document.body, 'Vault 仓库'), 'o/v');
  await typeInto(inputByLabel(document.body, '分支'), '');
  const saveBtn = () => [...document.body.querySelectorAll('button')].find((b) => b.textContent.includes('保存 Obsidian 配置'));
  assert.equal(saveBtn().disabled, true, 'disabled while vault name empty');
  await typeInto(inputByLabel(document.body, 'Obsidian Vault 名称'), 'MyVault');
  assert.equal(saveBtn().disabled, false);

  publicMode = true;
  await clickEl(saveBtn());
  await waitFor(() => txt().includes('Obsidian vault 仓库必须是私有仓库'), 2500, 'text present');

  publicMode = false;
  await clickEl(saveBtn());
  await waitFor(() => txt().includes('Obsidian 配置已保存。'), 2500, 'Obsidian success message survives remount');

  await mock.setState({ integrations: { version: 1, obsidian: { repo: 'o/v', repoId: '555', branch: 'main', dir: 'Research', vault: 'V' } } });
  const fetchCallsBefore = controller.calls.filter((c) => c.method === 'fetchGitHubRepoMeta').length;
  failSave = true;
  await clickEl(saveBtn());
  const fetchCallsAfter = controller.calls.filter((c) => c.method === 'fetchGitHubRepoMeta').length;
  assert.equal(fetchCallsAfter, fetchCallsBefore, 'repoId already set -> no repo meta fetch');
  await waitFor(() => txt().includes('保存 Obsidian 失败测试'), 2500, 'text present');

  const rememberBox = [...document.querySelectorAll('input[type="checkbox"]')].find((c) => c.closest('label')?.textContent?.includes('记住 Token'));
  await clickEl(rememberBox);
});

test('AgentTokensPanel auto-load, mint, clipboard success/failure and revoke flows', async (t) => {
  t.after(cleanupDom);
  const revoked = [];
  const listResult = [
    { id: 'hash123456789', agent: 'kimi', createdAt: 1, expiresAt: 1767000000000 },
    { id: 'hash999999999', agent: 'codex', createdAt: 2, expiresAt: null },
  ];
  const mock = createMockController({ githubConnected: true, gatewayUrl: 'https://gw.example' }, {
    listAgentTokens: async () => listResult,
    mintAgentToken: async (agent, days) => ({ token: 'minted-token-xyz', agent, expiresAt: Date.now() + days * 86400000, id: 'newhash' }),
    revokeAgentToken: async (id) => { revoked.push(id); },
  });
  const { controller } = mock;
  let clipText = '';
  let clipFail = false;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (s) => { if (clipFail) throw new Error('clipboard denied'); clipText = s; } },
  });

  const view1 = await renderInDom(wrap(controller, React.createElement(AgentTokensPanel)));
  await settleAct(40);
  assert.ok(controller.calls.some((c) => c.method === 'listAgentTokens'));
  await waitFor(() => txt().includes('Agent · kimi'), 2500, 'text present');
  await waitFor(() => txt().includes('长期有效'), 2500, 'text present');

  const agentInput = view1.container.querySelector('input[placeholder="chatgpt"]');
  await typeInto(agentInput, 'Kimi-New');
  assert.equal(agentInput.value, 'kimi-new');
  const daysSel = [...view1.container.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === '180'));
  await changeSelect(daysSel, '7');
  await clickEl(findButton('生成新口令', view1.container));
  await waitFor(() => txt().includes('口令已生成'), 2500, 'text present');
  const mintBox = view1.container.querySelector('[data-testid="minted-token-box"]');
  assert.ok(mintBox);

  await clickEl(findButton('复制口令', mintBox));
  await waitFor(() => clipText === 'minted-token-xyz', 2500, 'clipboard text set');
  await waitFor(() => txt().includes('已复制口令'), 2500, 'text present');

  await clickEl(findButton('复制完整接入说明发给 AI', mintBox));
  await waitFor(() => clipText.includes('Base URL: https://gw.example'), 2500, 'clipboard full text set');
  await waitFor(() => txt().includes('已复制接入说明'), 2500, 'text present');

  clipFail = true;
  await clickEl([...mintBox.querySelectorAll('button')][1]);
  await waitFor(() => txt().includes('浏览器限制了自动复制'), 2500, 'text present');

  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  await clickEl([...mintBox.querySelectorAll('button')][0]);

  const revBtns = [...view1.container.querySelectorAll('button')].filter((b) => b.textContent.includes('吊销'));
  assert.equal(revBtns.length, 2);
  await clickEl(revBtns[0]);
  await waitFor(() => revoked.length === 1 && revoked[0] === 'hash123456789', 2500, 'revoke called');

  await clickEl(findButton('刷新列表', view1.container));
  const loads = controller.calls.filter((c) => c.method === 'listAgentTokens').length;
  await waitFor(() => controller.calls.filter((c) => c.method === 'listAgentTokens').length >= 3, 2500, 'refreshed list called');

  await settleAct(30);
  await view1.unmount();

  // Disconnected panel: hint shown, no auto-load; mint disabled. Also test list load failure error text.
  const mockErr = createMockController({ githubConnected: false, gatewayUrl: '' });
  const v2 = await renderInDom(wrap(mockErr.controller, React.createElement(AgentTokensPanel)));
  await actFlush();
  assert.ok(textOf(v2.container).includes('先在上方「GitHub 数据仓库连接」'));
  assert.equal(mockErr.controller.calls.some((c) => c.method === 'listAgentTokens'), false);
  assert.equal(findButton('生成新口令', v2.container).disabled, true);
  assert.equal(findButton('刷新列表', v2.container).disabled, true);

  // Connected panel with failing listAgentTokens on manual refresh -> error text displayed.
  const mockFailLoad = createMockController({ githubConnected: true, gatewayUrl: 'https://gw.example' }, {
    listAgentTokens: async () => { throw new Error('网关口令列表拉取失败'); },
  });
  const v3 = await renderInDom(wrap(mockFailLoad.controller, React.createElement(AgentTokensPanel)));
  await settleAct(40); // initial auto-load timer + promise settle inside act
  assert.ok(textOf(v3.container).includes('网关口令列表拉取失败'), 'list load error displayed');
});

test('SettingsWorkspace renders sub-sections together with controller provider', async (t) => {
  t.after(cleanupDom);
  const { controller } = createMockController({ githubConnected: true, workspaceKey:'repo:42:main', gatewayUrl: 'https://gw.example' });
  await renderInDom(wrap(controller, React.createElement(SettingsWorkspace)));
  await clickEl(findButton('断开 GitHub 并打开本机资料'));
  assert.ok(controller.calls.some(c=>c.method==='openLocalWorkspace'));
  await actFlush();
  await waitFor(() => txt().includes('设置与连接'), 2500, 'text present');
  assert.equal(controller.calls.some(c=>c.method==='listAgentTokens'),false);
  await clickEl(findButton('高级设置'));
  await settleAct(40);
  await waitFor(() => txt().includes('Agent 接入与口令管理'), 2500, 'text present');
  await waitFor(() => txt().includes('Zotero 直连推送'), 2500, 'text present');
  await waitFor(() => txt().includes('Obsidian 仓库同步'), 2500, 'text present');
  await waitFor(() => txt().includes('同步与本地数据'), 2500, 'text present');
});


import { AppearanceSection } from '../../components/settings/appearance-section.tsx';
import { createAppearanceCoordinator } from '../../lib/app/appearance-coordinator.ts';

test('AppearanceSection switches theme and language, shows storage error and translates inbox while keeping Chinese stored reason tag', async (t) => {
  t.after(cleanupDom);
  let failWrites = false;
  const backing = new Map();
  const coord = createAppearanceCoordinator({
    storage: {
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => {
        if (failWrites) throw new Error('quota blocked');
        backing.set(k, v);
      },
    },
    getSystemLanguages: () => ['zh-CN'],
    isSystemDark: () => false,
  });
  const sampleItem = {
    id: 'C-i18n',
    category: '论文',
    title: 'Sample Paper',
    topic: 'Agents',
    url: 'https://example.com/p1',
    body: 'Summary body',
    date: '2026-12-28',
    source: 'agent-a',
    task: 'agent-a',
    status: 'pending',
    reason: '',
  };
  const mock = createMockController({
    feed: { items: [sampleItem], records: [], counts: { pending: 1, accepted: 0, dismissed: 0, total: 1 } },
  });
  Object.assign(mock.controller, coord.api);

  const InboxMod = await import('../../components/inbox-workspace.tsx');
  const InboxWorkspace = InboxMod.default;
  await renderInDom(
    wrap(
      mock.controller,
      React.createElement(
        'div',
        null,
        React.createElement(AppearanceSection),
        React.createElement(InboxWorkspace, { goSettings: () => {} }),
      ),
    ),
  );

  const cardEl = () => document.querySelector('[data-testid="appearance-section"]');
  assert.ok(textOf(cardEl()).includes('外观与语言'));
  assert.ok(findButton('不感兴趣'));

  const selects = () => cardEl().querySelectorAll('select');
  await changeSelect(selects()[0], 'dark');
  await actFlush();
  assert.equal(coord.api.getAppearanceState().theme, 'dark');

  await changeSelect(selects()[1], 'en');
  await waitFor(() => textOf(cardEl()).includes('Appearance & language'), 2500, 'card switched to English');
  assert.ok(textOf(cardEl()).includes('Follow system'));
  assert.ok(document.documentElement.lang !== undefined);
  await waitFor(() => Boolean(findButton('Not interested')), 2500, 'tag button now displayed in English');
  assert.ok(findButton('Accept'));
  assert.ok(!findButton('收录'));

  await clickEl(findButton('Not interested'));
  assert.ok(
    mock.calls.some((c) => c.method === 'actions.dismiss' && c.args[0] === 'C-i18n' && c.args[1] === '不感兴趣'),
    'dismiss action still passes Chinese stored REASON_TAGS value while UI is English',
  );

  failWrites = true;
  await changeSelect(selects()[0], 'light');
  await waitFor(() => {
    const st = cardEl().querySelector('[role="status"]');
    return st && st.textContent.includes('could not be saved');
  }, 2500, 'storage error warning shown in current language');
});

test('AppearanceSection resolves system dark theme and system English language via refreshAppearance', async (t) => {
  t.after(cleanupDom);
  let dark = true;
  let langs = ['en-US'];
  const coord = createAppearanceCoordinator({
    storage: { getItem: () => null, setItem: () => {} },
    getSystemLanguages: () => langs,
    isSystemDark: () => dark,
  });
  const mock = createMockController();
  Object.assign(mock.controller, coord.api);
  await renderInDom(wrap(mock.controller, React.createElement(AppearanceSection)));
  assert.ok(textOf(document.body).includes('Appearance & language'));
  assert.equal(coord.api.getAppearanceState().resolvedTheme, 'dark');
  assert.equal(coord.api.getAppearanceState().locale, 'en');

  dark = false;
  langs = ['zh-CN'];
  await actFlush(() => coord.api.refreshAppearance());
  await waitFor(() => textOf(document.body).includes('外观与语言'), 2500, 'auto language refreshed back to Chinese');
  assert.equal(coord.api.getAppearanceState().resolvedTheme, 'light');
});

test('GitHubSection confirms only a fresh empty repo identity, renders retry in place and never treats a saved token as synced',async t=>{
 t.after(cleanupDom);
 const attempts=[];
 const mock=createMockController({gatewayUrl:'',githubConnected:false,lastSyncedAt:null},{
    connectWithPat:async input=>{
      attempts.push(input);
      if(!input.initializeEmpty) throw new EmptyRepository(1729);
    },
    setGatewayUrl:()=>{throw new Error('网关地址需为 https:// 开头');}
 });
 await renderInDom(wrap(mock.controller,React.createElement(GitHubSection)));
 const repo=document.querySelector('input[placeholder="your-name/research-desk"]');
 const secret=document.querySelector('input[type="password"]');
 const connect=()=>clickEl(findButton('验证并保存连接'));
 const confirm=()=>document.querySelector('[data-testid="empty-repo-confirm"]');
 await typeInto(repo,'reader/example');
 await typeInto(secret,'synthetic-local');
 await connect();
 assert.ok(confirm().textContent.includes('reader/example'));
 await clickEl(findButton('取消'));
 assert.equal(Boolean(confirm()),false);
 await connect();
 await typeInto(repo,'reader/reselected');
 assert.equal(Boolean(confirm()),false);
 await connect();
 await typeInto(inputByLabel(document.body,'分支'),'main-candidate');
 assert.equal(Boolean(confirm()),false);
 await connect();
 await typeInto(secret,'different-synthetic');
 assert.equal(Boolean(confirm()),false);
 await connect();
 await clickEl(findButton('初始化所选空私库'));
 assert.equal(attempts.filter(item=>item.initializeEmpty).length,1);
 assert.equal(attempts.at(-1).expectedRepoId,1729);
 assert.equal(attempts.at(-1).ownerRepo,'reader/reselected');
 assert.equal(secret.value,'');
 await mock.setState({githubConnected:true,repositorySetup:'initializing',syncing:true});
 assert.ok(txt().includes('正在初始化资料结构'));
 assert.ok(txt().includes('正在首次同步'));
 await mock.setState({syncing:false,lastError:'输入的权限不足'});
 assert.ok(txt().includes('首次同步失败，授权已保留'));
 assert.ok(!txt().includes('已验证仓库权限并连接成功'));
 assert.ok(!txt().includes('进入收件箱，稍后配置 Agent'));
 await clickEl(findButton('重试资料初始化'));
 await mock.setState({repositorySetup:'existing'});
 await clickEl(findButton('重试首次同步'));
 assert.equal(mock.calls.filter(c=>c.method==='syncNow').length,2);
 await mock.setState({repositorySetup:'initialized',lastError:null,lastSyncedAt:'2026-01-01T00:00:00Z'});
 assert.ok(txt().includes('已初始化资料结构'));
 assert.ok(txt().includes('首次同步已完成'));
 assert.ok(txt().includes('进入收件箱，稍后配置 Agent'));
 await clickEl(findButton('高级设置'));
 await typeInto(inputByLabel(document.body,'兼容网关地址'),'http://invalid.example.org');
 await clickEl(findButton('确认地址并启用网关'));
 assert.ok(txt().includes('网关地址需为 https:// 开头'));
});
