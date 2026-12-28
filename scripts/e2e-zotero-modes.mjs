import assert from 'node:assert/strict';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { makeReports } from './benchmark-triage.mjs';

export async function runZoteroModes({ chromium, siteUrl, bridgeGitHub }) {
  console.log(
    '\n=== E2E Zotero modes, manual batch and confirmed version [Chromium] ===',
  );
  const reports = Object.fromEntries(
    Object.entries(makeReports(5)).map(([p, r]) => [p, JSON.stringify(r)]),
  );
  const fake = createFakeGitHub({ initialFiles: reports });
  const browser = await chromium.launch();
  const requests = [],
    posts = [];
  let held, release;
  try {
    const page = await browser.newPage({
      locale: 'zh-CN',
      serviceWorkers: 'block',
      viewport: { width: 390, height: 844 },
    });
    await page.route('https://api.github.com/**', (route) => bridgeGitHub(route, fake));
    await page.route('https://api.zotero.org/**', async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
          },
        });
      requests.push(req.method());
      if (req.method() === 'POST') {
        posts.push(req.postDataJSON()[0]);
        if (held) await held;
      }
      const body =
        req.method() === 'POST'
          ? { successful: { 0: { key: 'ITEM000' + posts.length } } }
          : [];
      return route.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        json: body,
      });
    });
    const go = async (p) => page.goto(siteUrl + '#' + p);
    await go('settings');
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_zotero');
    await page.getByRole('button', { name: /验证并保存连接/ }).click();
    await page.getByText('已验证仓库权限并连接成功！').waitFor();
    await page.getByRole('checkbox', { name: /启用自动同步/ }).uncheck();
    const modes = page.getByLabel('Zotero 推送方式');
    assert.equal(await modes.inputValue(), 'after-sync');
    await page.getByPlaceholder('12345678').fill('12345');
    await page
      .getByPlaceholder('API Key', { exact: true })
      .fill('synthetic-zotero-1234567890');
    await page.getByRole('button', { name: '验证并保存 Zotero 配置' }).click();
    await page.getByText(/Zotero 连接成功/).waitFor();
    const accept = async (count) => {
      await page.locator('[data-action="accept"]').first().click();
      await page.waitForFunction(
        (n) => document.querySelectorAll('[data-action=accept]').length === n,
        count,
      );
    };
    const sync = async () => {
      const b = page.getByRole('button', { name: /待同步/ });
      const before = fake.commitCount();
      await b.click();
      for (let i = 0; i < 400 && fake.commitCount() === before; i++)
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.ok(
        fake.commitCount() > before,
        'the intended GitHub transaction was acknowledged',
      );
    };
    await go('inbox');
    await accept(4);
    assert.equal(posts.length, 0);
    await sync();
    await page
      .getByTestId('external-notice')
      .filter({ hasText: /已推送到 Zotero.*Paper 0/ })
      .waitFor();
    assert.equal(posts.length, 1);
    assert.equal(posts[0].title, 'Paper 0');
    await go('settings');
    await modes.selectOption('manual');
    await page.waitForFunction(
      () =>
        document.querySelector('select[aria-label="Zotero 推送方式"]')?.value ===
        'manual',
    );
    await go('inbox');
    const marker = requests.length;
    await accept(3);
    await accept(2);
    await accept(1);
    await sync();
    await page.reload();
    await go('settings');
    assert.equal(await modes.inputValue(), 'manual');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    assert.equal(requests.length, marker);
    await go('library');
    await page.getByRole('button', { name: '批量推送到 Zotero' }).click();
    await page.getByLabel('选择 Paper 1', { exact: true }).check();
    await page.getByLabel('选择 Paper 3', { exact: true }).check();
    await page.getByRole('button', { name: /推送所选 2 篇/ }).click();
    await page.getByRole('button', { name: '批量推送到 Zotero' }).waitFor();
    assert.deepEqual(
      posts.map((it) => it.title),
      ['Paper 0', 'Paper 1', 'Paper 3'],
    );
    await page
      .locator('[data-testid=library-list] li')
      .filter({ hasText: 'Paper 2' })
      .getByRole('button', { name: '推 Zotero' })
      .click();
    await page
      .locator('[data-testid=library-list] li')
      .filter({ hasText: 'Paper 2' })
      .getByRole('button', { name: '在 Zotero 打开' })
      .waitFor({ timeout: 8000 });
    assert.equal(posts.length, 4);
    assert.deepEqual(requests.slice(marker), [
      'GET',
      'POST',
      'GET',
      'POST',
      'GET',
      'POST',
    ]);
    const notice = page.getByTestId('external-notice');
    const undo = () =>
      page.getByTestId('review-undo').getByRole('button', { name: '撤销' }).click();
    const fourth = page
      .locator('[data-candidate-id]')
      .filter({ hasText: 'Paper 4' })
      .locator('[data-action=accept]');
    await go('inbox');
    await undo();
    await notice.filter({ hasText: 'Zotero 条目已保留' }).waitFor({ timeout: 5000 });
    assert.equal(requests.length, marker + 6);
    await go('settings');
    await modes.selectOption('after-sync');
    await go('inbox');
    await fourth.click();
    await fourth.waitFor({ state: 'hidden' });
    await undo();
    await notice.filter({ hasText: '已取消尚未发送' }).waitFor({ timeout: 5000 });
    await sync();
    assert.equal(requests.length, marker + 6);
    await go('settings');
    await modes.selectOption('immediate');
    await go('inbox');
    held = new Promise((resolve) => {
      release = resolve;
    });
    await fourth.click();
    for (let i = 0; i < 200 && posts.length !== 5; i++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(posts.length, 5);
    await undo();
    await notice.filter({ hasText: '正在核实' }).waitFor({ timeout: 5000 });
    release();
    await notice.filter({ hasText: 'Zotero 条目已保留' }).waitFor({ timeout: 5000 });
    await fourth.waitFor();
    assert.deepEqual(requests.slice(marker + 6), ['GET', 'POST']);
    console.log(
      'E2E Zotero modes PASSED (one confirmed, three manual, no automatic backfill)',
    );
  } finally {
    release?.();
    await browser.close();
  }
}
