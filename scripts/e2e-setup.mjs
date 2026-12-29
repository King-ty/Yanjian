import assert from 'node:assert/strict';
import path from 'node:path';
import { runA11yDomAudit } from './e2e-quality.mjs';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';

async function scenario({ browser, siteUrl, bridgeGitHub, shotDir, width, en, empty }) {
  const mobile = width < 640;
  const p = await browser.newPage({
    viewport: { width, height: width === 320 ? 680 : 844 },
    isMobile: mobile,
    hasTouch: mobile,
    locale: en ? 'en-US' : 'zh-CN',
    colorScheme: en ? 'dark' : 'light',
    serviceWorkers: 'block',
  });
  try {
    p.setDefaultTimeout(10000);
    let permission = false,
      fail = true,
      blank = empty;
    const repo = createFakeGitHub({
      ownerRepo: 'reader/sample-desk',
      initialFiles: blank
        ? {}
        : { 'README.md': 'Keep this file', 'interests.md': 'Existing interests\n' },
    });
    const writes = [];
    const errors = [];
    const calls = [];
    const respond = (status, data = {}) =>
      new Response(JSON.stringify(data), { status });
    p.on('pageerror', (e) => errors.push(e.message));
    const intercept = async (url, init) => {
      calls.push(url);
      const mutation =
        url.endsWith('/graphql') &&
        JSON.parse(init.body).operationName === 'CreateCommitOnBranch';
      if (init.method !== 'GET' && (!url.endsWith('/graphql') || mutation))
        writes.push(url);
      if (url.endsWith('/repos/' + repo.ownerRepo) && !permission) {
        const meta = await (await repo.fetch(url, init)).json();
        return respond(200, { ...meta, permissions: { push: false } });
      }
      if (blank) {
        if (url.endsWith('/git/ref/heads/main')) return respond(409);
        if (url.endsWith('/branches?per_page=1')) return respond(200, []);
        if (init.method === 'PUT') blank = false;
      }
      if (fail && (empty ? mutation : url.includes('/git/commits/')))
        return respond(empty ? 403 : 503);
      return repo.fetch(url, init);
    };
    await p.route('https://api.github.com/**', (r) =>
      bridgeGitHub(r, { fetch: intercept }),
    );
    await p.goto(siteUrl + '#settings');
    const local = p.getByRole('link', {
      name: en ? 'Continue on this device only' : '继续仅在本机使用',
    });
    await local.click();
    await p.getByTestId('inbox-stats').waitFor();
    await p.goto(siteUrl + '#settings');
    const guide = p.getByRole('button', {
      name: en ? /PAT.*setup guide/ : /PAT.*配置教程/,
    });
    const keyboard = browser.browserType().name() === 'chromium';
    if (keyboard) {
      await guide.focus();
      await p.keyboard.press('Enter');
    } else {
      await guide.tap();
    }
    await p.getByText(/Only select repositories/).waitFor();
    assert.equal(calls.length, 0);
    const instructions = p.getByTestId('github-setup-guide');
    assert.equal(await instructions.locator('ol > li').count(), 4);
    assert.deepEqual(
      await instructions
        .getByRole('link')
        .evaluateAll((links) => links.map((a) => a.href)),
      [
        'https://github.com/new',
        'https://github.com/settings/personal-access-tokens/new',
      ],
    );
    assert.match(await instructions.innerText(), /Contents.*Read and write/);
    assert.deepEqual(await instructions.locator('dd').allTextContents(), [
      'your-name/research-desk',
      'main',
    ]);
    if (keyboard) {
      for (const item of [
        instructions.getByRole('link').first(),
        instructions.getByRole('link').last(),
        instructions.locator('summary'),
      ]) {
        await p.keyboard.press('Tab');
        assert.ok(await item.evaluate((el) => document.activeElement === el));
      }
      await p.keyboard.press('Space');
    } else {
      await instructions.locator('summary').tap();
    }
    await instructions.getByText(en ? /admin approval/ : /管理员审批/).waitFor();
    if (keyboard) await runA11yDomAudit(p, 'github-setup-guide-' + width);
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    );
    assert.equal(await p.getByTestId('agent-tokens-panel').count(), 0);
    assert.equal(await p.getByPlaceholder('https://gateway.example.com').count(), 0);
    assert.equal(calls.length, 0);
    await guide.click();
    await p.getByPlaceholder('your-name/research-desk').fill(repo.ownerRepo);
    await p.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_setup');
    const save = p.getByRole('button', {
      name: en ? 'Verify & save connection' : '验证并保存连接',
      exact: true,
    });
    await save.click();
    await p
      .getByText(en ? /This token has read-only/ : /只有读取权限/)
      .first()
      .waitFor();
    assert.equal(writes.length, 0);
    permission = true;
    await save.click();
    if (empty) {
      const prompt = p.getByTestId('empty-repo-confirm');
      await prompt.waitFor();
      assert.match(await prompt.innerText(), /reader\/sample-desk \/ main/);
      assert.equal(writes.length, 0);
      await p
        .getByRole('button', { name: en ? 'Cancel' : '取消', exact: true })
        .first()
        .click();
      assert.equal(writes.length, 0);
      await save.click();
      await p.getByTestId('initialize-private').click();
    }
    const status = p.getByTestId('setup-status');
    const retry = p.getByTestId('retry-or-sync');
    await status
      .filter({ hasText: en ? /Initial sync failed/ : /首次同步失败/ })
      .waitFor();
    assert.match(
      await retry.innerText(),
      empty ? /Retry initialization|重试资料初始化/ : /Retry initial sync|重试首次同步/,
    );
    assert.equal(
      await p
        .getByText(/已验证仓库权限并连接成功|Repo access verified and connected/)
        .count(),
      0,
    );
    assert.equal(await p.getByPlaceholder('github_pat_…').inputValue(), '');
    await status.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await p.screenshot({ path: path.join(shotDir, 'setup-retry-' + width + '.png') });
    fail = false;
    await retry.click();
    await status
      .filter({ hasText: en ? /Initial sync complete/ : /首次同步已完成/ })
      .waitFor();
    if (empty) {
      assert.match(await status.innerText(), /Data files initialized|已初始化资料结构/);
      assert.equal(
        writes.filter((u) => u.endsWith('/contents/data/aliases.json')).length,
        1,
      );
    } else {
      assert.equal(repo.readFileAtHead('README.md'), 'Keep this file');
      assert.equal(repo.readFileAtHead('interests.md'), 'Existing interests\n');
    }
    assert.ok(repo.readFileAtHead('data/desk.json'));
    assert.ok(
      writes.every(
        (u) => u.endsWith('/contents/data/aliases.json') || u.endsWith('/graphql'),
      ),
    );
    assert.ok(!calls.some((u) => u.includes('agent-token')));
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    );
    await status.getByRole('link').click();
    await p.getByTestId('inbox-stats').waitFor();
    assert.equal(errors.length, 0);
  } finally {
    await p.close();
  }
}

export async function runRepositorySetup(options) {
  console.log('\n=== E2E user-owned private repository setup [Chromium / WebKit] ===');
  for (const [type, width, en, empty] of [
    [options.chromium, 320, true, true],
    [options.webkit, 390, false, false],
    [options.chromium, 1280, false, true],
  ]) {
    const browser = await type.launch();
    try {
      await scenario({ ...options, browser, width, en, empty });
    } finally {
      await browser.close();
    }
  }
  console.log('E2E user-owned private repository setup PASSED');
}
