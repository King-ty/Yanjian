import assert from 'node:assert/strict';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { parseRecord } from '../lib/domain/records.ts';
import { makeReports } from './benchmark-triage.mjs';

export async function runReviewUndo({ chromium, siteUrl, bridgeGitHub }) {
  console.log(
    '\n=== E2E ten durable undo steps, reload and two clients [Chromium] ===',
  );
  const reports = Object.fromEntries(
    Object.entries(makeReports(12)).map(([path, r]) => [path, JSON.stringify(r)]),
  );
  const fake = createFakeGitHub({ initialFiles: reports });
  const browser = await chromium.launch();
  try {
    async function open() {
      const page = await browser.newPage({
        locale: 'zh-CN',
        serviceWorkers: 'block',
        isMobile: true,
        hasTouch: true,
        viewport: { width: 390, height: 844 },
      });
      await page.route('https://api.github.com/**', (route) =>
        bridgeGitHub(route, fake),
      );
      await page.goto(siteUrl + '#settings');
      await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
      await page.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_undo');
      await page.getByRole('button', { name: /验证并保存连接/ }).click();
      await page.getByText('已验证仓库权限并连接成功！').waitFor();
      await page.getByRole('checkbox', { name: /启用自动同步/ }).uncheck();
      await page.goto(siteUrl + '#inbox');
      return page;
    }
    const page = await open();
    const card = page.locator('[data-candidate-id]');
    const waitCount = async (n) =>
      page.waitForFunction(
        (n) => document.querySelectorAll('[data-candidate-id]').length === n,
        n,
      );
    await waitCount(12);
    const dock = page.getByTestId('review-undo');
    const sync = async () => {
      const button = page.getByRole('button', { name: /待同步/ });
      await button.click();
      await button.waitFor({ state: 'hidden' });
    };
    const undo = async (n) => {
      await dock.getByText('可撤销 ' + n + ' 步', { exact: true }).waitFor();
      await dock.getByRole('button', { name: '撤销' }).click();
      if (n === 1) await dock.waitFor({ state: 'detached', timeout: 5000 });
      else
        await dock
          .getByText('可撤销 ' + (n - 1) + ' 步', { exact: true })
          .waitFor({ timeout: 5000 });
    };
    const kept = await card.first().getAttribute('data-candidate-id');
    await card.first().locator('[data-action="dismiss"]').click();
    await waitCount(11);
    const id = await card.first().getAttribute('data-candidate-id');
    const path = 'records/paper/' + id + '.md';
    await card.first().locator('[data-action="accept"]').click();
    await waitCount(10);
    await page.getByRole('tab', { name: /全部/ }).click();
    await page
      .locator('[data-candidate-id="' + id + '"] [data-action="perspective"]')
      .click();
    await page.getByRole('dialog').locator('textarea').fill('new perspective');
    await page.getByRole('button', { name: '确认追加' }).click();
    await page.getByText('已追加到正式记录').waitFor();
    await page.getByRole('tab', { name: /待确认/ }).click();
    for (let i = 0; i < 8; i++) {
      await card.first().locator('[data-action="dismiss"]').click();
      await waitCount(9 - i);
    }
    await dock.getByText('可撤销 10 步').waitFor();
    assert.equal(
      await dock.evaluate((el) => getComputedStyle(el.closest('header')).position),
      'sticky',
    );
    assert.ok(await dock.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= document.querySelector('header').getBoundingClientRect().bottom;
    }), 'ten-step history stays in the header');
    await sync();
    assert.match(parseRecord(fake.readFileAtHead(path)).body, /new perspective/);
    await page.reload();
    await waitCount(2);
    for (let n = 10; n >= 3; n--) await undo(n);
    await waitCount(10);
    await undo(2);
    await sync();
    assert.match(parseRecord(fake.readFileAtHead(path)).body, /^摘要 \d+$/);
    await undo(1);
    await sync();
    assert.equal(fake.readFileAtHead(path), null);
    const decisions = JSON.parse(
      fake.readFileAtHead('data/decisions/2026-12.json'),
    ).items;
    assert.deepEqual(Object.keys(decisions), [kept]);
    const another = await open();
    await another
      .locator('[data-candidate-id="' + id + '"] [data-action="accept"]')
      .waitFor();
    assert.equal(await another.locator('[data-candidate-id]').count(), 11);
    assert.equal(await another.getByTestId('review-undo').count(), 0);
    assert.ok(!Object.keys(fake.filesAtHead()).some((p) => /undo/i.test(p)));
    console.log(
      'E2E durable history PASSED (10 out of 11, sync, reload, note inverse and fresh client)',
    );
  } finally {
    await browser.close();
  }
}
