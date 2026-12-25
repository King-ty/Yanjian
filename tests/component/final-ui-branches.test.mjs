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
  resetHash,
} from '../helpers/react-env.mjs';
import { createMockController } from '../helpers/mock-controller.mjs';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import AgentTokensPanel from '../../components/agent-tokens-panel.tsx';
import InboxWorkspace from '../../components/inbox-workspace.tsx';
import LibraryWorkspace from '../../components/library-workspace.tsx';
import { GitHubSection } from '../../components/settings/github-section.tsx';
import { ObsidianSection } from '../../components/settings/obsidian-section.tsx';
import YanjianApp from '../../components/yj-app.tsx';

const wrap = (controller, el) => React.createElement(ControllerContext.Provider, { value: controller }, el);

function inputByLabel(scope, labelText) {
  const labels = [...scope.querySelectorAll('label')];
  const lab = labels.find((l) => (l.textContent || '').includes(labelText));
  assert.ok(lab, 'label not found: ' + labelText);
  return lab.querySelector('input, select, textarea');
}

test('AgentTokensPanel mint failure, revoke failure and minted token onFocus select callbacks', async (t) => {
  t.after(cleanupDom);
  let mintFail = true;
  const { controller } = createMockController(
    { githubConnected: true, gatewayUrl: 'https://gw.example' },
    {
      listAgentTokens: async () => [{ id: 'rowid1234567890', agent: 'kimi', createdAt: 1, expiresAt: 0 }],
      mintAgentToken: async () => {
        if (mintFail) throw new Error('签发接口报错XYZ');
        return { token: 'a'.repeat(43), id: 'h'.repeat(43), agent: 'kimi', expiresAt: 0 };
      },
      revokeAgentToken: async () => { throw new Error('吊销接口报错XYZ'); },
    },
  );
  await renderInDom(wrap(controller, React.createElement(AgentTokensPanel)));
  await waitFor(() => textOf(document.body).includes('Agent · kimi'), 2500, 'initial token list loaded');

  await clickEl(findButton('生成新口令'));
  await waitFor(() => textOf(document.body).includes('签发接口报错XYZ'), 2500, 'mint error message shown');

  mintFail = false;
  await clickEl(findButton('生成新口令'));
  await waitFor(() => Boolean(document.querySelector('input[readonly], input[value*="aaaaaaaa"]')), 2500, 'minted token input appears');
  const tokenInput = document.querySelector('input[readonly]') || [...document.querySelectorAll('input')].find((i) => i.value === 'a'.repeat(43));
  assert.ok(tokenInput, 'token input exists');
  await actFlush(() => { tokenInput.focus(); });
  await clickEl(findButton('吊销'));
  await waitFor(() => textOf(document.body).includes('吊销接口报错XYZ'), 2500, 'revoke error message shown');
});

test('InboxWorkspace detail dialog onAccepted closes dialog and shows undo', async (t) => {
  t.after(cleanupDom);
  const c1 = {
    id: 'C1', category: '论文', title: 'Candidate C1', topic: 'AI', url: 'https://example.com/c1',
    date: '2026-12-25', task: 'daily', source: 'kimi', body: 'Body C1', status: 'pending', reason: '',
  };
  const feed = { items: [c1], records: [], counts: { pending: 1, accepted: 0, dismissed: 0, total: 1 } };
  const { controller } = createMockController({ feed, githubConnected: true });
  await renderInDom(wrap(controller, React.createElement(InboxWorkspace, { goSettings: () => {}, onOpenRecord: () => {} })));

  const card = document.querySelector('[data-candidate-id="C1"]');
  assert.ok(card, 'candidate card rendered');
  await clickEl(findButton('详情', card) || card.querySelector('button'));
  await waitFor(() => Boolean(document.querySelector('[role="dialog"]')), 2500, 'detail dialog opened');

  const dialog = document.querySelector('[role="dialog"]');
  const topicInput = inputByLabel(dialog, '主题');
  await typeInto(topicInput, 'New Topic Typed');
  assert.equal(topicInput.value, 'New Topic Typed');

  await clickEl(findButton('确认收录', dialog));
  await waitFor(() => !document.querySelector('[role="dialog"]'), 2500, 'dialog closed after accepted');
});

test('LibraryWorkspace edit button opens RecordEditorDialog and URL/body onChange fire', async (t) => {
  t.after(cleanupDom);
  const r = {
    id: 'R1', kind: 'note', title: 'Library Note', topic: 'AI', url: 'https://example.com/r1',
    starred: false, updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'Initial body',
  };
  const feed = { items: [], records: [r], counts: { pending: 0, accepted: 0, dismissed: 0, total: 0 } };
  const { controller } = createMockController({ feed, githubConnected: true });
  await renderInDom(wrap(controller, React.createElement(LibraryWorkspace, {})));

  await clickEl(findButton('编辑'));
  await waitFor(() => Boolean(document.querySelector('[role="dialog"]')), 2500, 'record editor dialog opened');
  const dialog = document.querySelector('[role="dialog"]');
  const urlInput = inputByLabel(dialog, 'URL');
  const bodyInput = inputByLabel(dialog, '正文');
  await typeInto(urlInput, 'https://example.com/updated-url');
  await typeInto(bodyInput, 'Edited body content from test');
  assert.equal(urlInput.value, 'https://example.com/updated-url');
  assert.equal(bodyInput.value, 'Edited body content from test');
});

test('GitHubSection ownerRepo, branch inputs and rememberPat checkbox onChange handlers', async (t) => {
  t.after(cleanupDom);
  const { controller } = createMockController({ gatewayUrl: 'https://gw.example' });
  await renderInDom(wrap(controller, React.createElement(GitHubSection)));
  const repoInput = inputByLabel(document.body, '私有数据仓库');
  const branchInput = inputByLabel(document.body, '分支');
  await typeInto(repoInput, 'owner/new-repo');
  await typeInto(branchInput, 'develop');
  assert.equal(repoInput.value, 'owner/new-repo');
  assert.equal(branchInput.value, 'develop');

  const checkbox = [...document.querySelectorAll('input[type="checkbox"]')].pop();
  assert.ok(checkbox, 'remember PAT checkbox found');
  const before = checkbox.checked;
  await clickEl(checkbox);
  assert.equal(checkbox.checked, !before);
});

test('ObsidianSection dir and vault token inputs onChange fire', async (t) => {
  t.after(cleanupDom);
  const { controller } = createMockController({ githubConnected: true });
  await renderInDom(wrap(controller, React.createElement(ObsidianSection)));
  const dirInput = inputByLabel(document.body, '仓库内目录');
  const tokenInput = inputByLabel(document.body, 'Vault 专用 Fine-grained Token');
  await typeInto(dirInput, 'CustomNotes');
  await typeInto(tokenInput, 'github_pat_test_token_value_123');
  assert.equal(dirInput.value, 'CustomNotes');
  assert.equal(tokenInput.value, 'github_pat_test_token_value_123');
});

test('YanjianApp wires InboxWorkspace goSettings and onOpenRecord props to navigation', async (t) => {
  t.after(cleanupDom);
  resetHash('#inbox');
  const rQ = {
    id: 'Q_REC', kind: 'question', title: 'Linked question', topic: 'Q', url: 'https://example.com/q',
    starred: false, updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'qb',
  };
  const c1 = {
    id: 'C1', category: '论文', title: 'Cand about Q', topic: 'AI', url: 'https://example.com/c1',
    date: '2026-12-25', task: 'daily', source: 'kimi', body: 'B', status: 'pending', reason: '', about: 'Q_REC',
  };
  const feed = { items: [c1], records: [rQ], counts: { pending: 1, accepted: 0, dismissed: 0, total: 1 } };
  const { controller } = createMockController({ feed, githubConnected: false });
  await renderInDom(React.createElement(YanjianApp, { controller }));
  await waitFor(() => Boolean(findButton('连接 GitHub 同步')), 2500, 'inbox lazy loaded with goSettings button');

  await clickEl(findButton('连接 GitHub 同步'));
  await waitFor(() => window.location.hash === '#settings', 2500, 'goSettings navigated to #settings');

  await actFlush(() => {
    resetHash('#inbox');
    window.dispatchEvent(new window.Event('hashchange'));
  });
  await waitFor(() => Boolean(document.querySelector('[data-candidate-id="C1"] [data-action="about"]')), 2500, 'about chip rendered');
  await clickEl(document.querySelector('[data-candidate-id="C1"] [data-action="about"]'));
  await waitFor(() => window.location.hash.includes('#library'), 2500, 'onOpenRecord navigated to library with record id');
});
