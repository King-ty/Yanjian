import '../helpers/react-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderInDom, cleanupDom, clickEl, findButton, typeInto } from '../helpers/react-env.mjs';
import { createMockController } from '../helpers/mock-controller.mjs';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import { GitHubSection } from '../../components/settings/github-section.tsx';
import { MobileBridgeError } from '../../lib/platform/mobile/bridge.ts';
import { PRIVACY_POLICY_URL } from '../../lib/app/privacy-policy.ts';

test('GitHubSection shows visible privacy policy and localizes offline personal token verification errors', async (t) => {
  t.after(cleanupDom);
  const mock = createMockController(
    { gatewayUrl: 'https://gw.example' },
    { connectWithPat: async () => { throw new MobileBridgeError('network_failed', 'Native operation failed'); } },
  );
  await renderInDom(React.createElement(ControllerContext.Provider, { value: mock.controller }, React.createElement(GitHubSection)));

  const patLink = document.querySelector('[data-testid="github-privacy-link"]');
  assert.ok(patLink);
  assert.equal(patLink.getAttribute('href'), PRIVACY_POLICY_URL);
  assert.equal(patLink.getAttribute('target'), '_blank');
  assert.match(patLink.getAttribute('rel') || '', /noopener/);

  assert.equal(document.querySelector('[data-testid="oauth-privacy-link"]'),null);
  assert.equal(document.querySelector('[data-testid="agent-tokens-panel"]'),null);
  await typeInto(document.querySelector('input[placeholder="your-name/research-desk"]'), 'example-owner/reading');
  await typeInto(document.querySelector('input[placeholder="github_pat_…"]'), 'github_pat_synthetic');
  await clickEl(findButton('验证并保存连接'));
  assert.equal(mock.controller.calls.some(({method}) => method === 'startOAuth' || method === 'listAgentTokens'), false);
  const texts = [...document.querySelectorAll('p')].map((p) => p.textContent || '').join('\n');
  assert.ok(texts.includes('离线时本机数据与演示功能仍可正常使用'));
  assert.ok(!texts.includes('Native operation failed'));
});
