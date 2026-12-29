import assert from 'node:assert/strict';
import path from 'node:path';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';

const count = 16;

function sample() {
  const report = {
    date: '2026-12-25',
    task: 'agent-lens',
    items: Array.from({ length: count }, (_, i) => ({
      title: '候选 ' + (i + 1) + ' · 长摘要下的证据核验与检索效率研究',
      category: '论文',
      topic: '检索评估',
      body: '比较长文检索在多来源证据中的准确率，记录不同上下文长度下的表现与局限。'.repeat(
        6,
      ),
      url: 'https://example.org/reading/' + i,
    })),
  };
  return createFakeGitHub({
    initialFiles: {
      'inbox/2026/12/25/agent-lens.json': JSON.stringify({
        ...report,
        source: 'lens',
        items: report.items.slice(0, 8),
      }),
      'inbox/2026/12/25/agent-atlas.json': JSON.stringify({
        ...report,
        task: 'agent-atlas',
        source: 'atlas',
        items: report.items.slice(8),
      }),
    },
  });
}

async function review({ browser, siteUrl, bridgeGitHub, shotDir, width, en, dark }) {
  const mobile = width < 640;
  const height = width === 320 ? 640 : 844;
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'zh-CN',
    colorScheme: dark ? 'dark' : 'light',
    serviceWorkers: 'block',
  });
  try {
    const page = await context.newPage();
    const fake = sample();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.route('https://api.github.com/**', (route) => bridgeGitHub(route, fake));
    await page.goto(siteUrl + '#settings');
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_fake_test_1234567890');
    await page.getByRole('button', { name: '验证并保存连接', exact: true }).click();
    await page.getByText('已验证仓库权限并连接成功！', { exact: true }).waitFor();
    if (en) {
      await page
        .getByTestId('appearance-section')
        .locator('select')
        .nth(1)
        .selectOption('en');
      await page.waitForFunction(() => document.documentElement.lang === 'en');
    }
    await page.goto(siteUrl + '#inbox');
    const cards = page.locator('[data-candidate-id]');
    const card = cards.first();
    await card.waitFor();
    assert.equal(await cards.count(), count);
    const rectangle = await card.boundingBox();
    const name = 'compact-' + width + '-' + (en ? 'en' : 'zh');
    console.log(name, rectangle);
    await page.screenshot({ path: path.join(shotDir, name + '.png') });
    const filters = page.getByTestId('inbox-filters-toggle');
    const search = page.locator(
      'input[aria-label="' + (en ? 'Search candidates' : '搜索候选') + '"]',
    );
    const custom = card.locator('[data-action="show-reason"]');
    const reason = card.locator('input');
    const undo = page.getByTestId('review-undo').locator('button').first();
    const listLength = (n) =>
      page.waitForFunction(
        (n) => document.querySelectorAll('[data-candidate-id]').length === n,
        n,
      );
    const fits = async () =>
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        'no horizontal overflow at ' + width,
      );
    await fits();
    assert.equal(await search.isVisible(), !mobile);
    assert.equal(await reason.isVisible(), !mobile);
    assert.equal(await filters.isVisible(), mobile);
    if (!mobile) {
      await search.fill('核验');
      await reason.fill('sample');
      await reason.press('Enter');
      await listLength(count - 1);
      await undo.click();
      await listLength(count);
      assert.equal(errors.length, 0);
      return;
    }
    assert.ok(rectangle.height < 270, 'long summary leaves both action rows on screen');
    const hit = async (control) =>
      assert.ok(
        await control.evaluate((el) => {
          const r = el.getBoundingClientRect(),
            hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return r.width >= 32 && r.height >= 34 && el.contains(hit);
        }),
        'unobscured touch target: ' +
          ((await control.getAttribute('data-action')) || 'undo'),
      );
    const actions = card.getByTestId('review-actions');
    const controls = actions.locator('button:visible');
    assert.equal(await controls.count(), 8);
    for (const control of await controls.all()) await hit(control);
    assert.ok(
      await controls.evaluateAll((buttons) =>
        buttons.every((a, i) =>
          buttons.slice(i + 1).every((b) => {
            const x = a.getBoundingClientRect(),
              y = b.getBoundingClientRect();
            return (
              x.right <= y.left ||
              x.left >= y.right ||
              x.top >= y.bottom ||
              x.bottom <= y.top
            );
          }),
        ),
      ),
      'no overlapping controls',
    );
    await filters.tap();
    const source = page.locator(
      'select[aria-label="' + (en ? 'Filter by source' : '按来源筛选') + '"]',
    );
    assert.ok(
      (await source.boundingBox()).height >= 40,
      'source filter stays touch sized',
    );
    await source.selectOption({ index: 1 });
    await listLength(8);
    await search.fill('no-such-result');
    await listLength(0);
    await search.clear();
    await filters.tap();
    await listLength(8);
    assert.equal(await search.isVisible(), false);
    await page
      .getByRole('button', { name: en ? 'Clear filters' : '清除筛选条件' })
      .first()
      .tap();
    await listLength(count);
    const detail = card.locator('[data-action="detail"]');
    await detail.tap();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await custom.tap();
    assert.ok(
      await reason.evaluate((el) => el === document.activeElement),
      'focus on reveal',
    );
    await page.setViewportSize({ width, height: Math.min(470, height - 160) });
    await reason.fill('样本太少');
    await reason.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
    await fits();
    await reason.press('Enter');
    await listLength(count - 1);
    assert.ok(
      await card.evaluate((el) => el.contains(document.activeElement)),
      'keyboard returns to next candidate',
    );
    await page.setViewportSize({ width, height });
    await hit(undo);
    await undo.tap();
    await listLength(count);
    await undo.waitFor({ state: 'detached' });
    const row = cards.nth(2);
    // Mobile WebKit can complete the restored visual viewport asynchronously.
    // First place this row at the reading position and confirm it has settled,
    // before measuring any actions on that row.
    await row.evaluate(async (el) => {
      let steady = 0;
      for (let frame = 0; frame < 30; frame++) {
        const delta = el.getBoundingClientRect().top - 92;
        if (Math.abs(delta) < 1.5) {
          if (++steady === 5) return;
        } else {
          steady = 0;
          scrollBy({ top: delta, behavior: 'instant' });
        }
        await new Promise(requestAnimationFrame);
      }
      throw new Error('Reading position did not stabilize after viewport change');
    });
    const origin = (await row.boundingBox()).y;
    const first = await cards.evaluateAll((rows) =>
      rows.map((r) => r.dataset.candidateId),
    );
    for (let n = 1; n <= 10; n++) {
      const action = row
        .locator('[data-action="' + ['dismiss', 'accept', 'reason'][n % 3] + '"]')
        .first();
      await hit(action);
      await action.tap();
      await listLength(count - n);
      await hit(undo);
      assert.ok(
        await undo.evaluate((el) => {
          const head = el.closest('header'),
            sync = head?.querySelector('button[title]');
          return (
            head &&
            sync &&
            head.querySelector('[data-testid="sync-details"]') &&
            el.getBoundingClientRect().width >= 44 &&
            el.getBoundingClientRect().height >= 44 &&
            el.getBoundingClientRect().right <= sync.getBoundingClientRect().left
          );
        }),
        'mobile undo stays in the header clear of sync and review rows',
      );
      assert.ok(
        Math.abs((await row.boundingBox()).y - origin) < 2,
        'review scroll position ' + n,
      );
      await fits();
    }
    await page.screenshot({ path: path.join(shotDir, name + '-undo.png') });
    for (let n = 1; n <= 10; n++) {
      await undo.tap();
      await listLength(count - 10 + n);
      assert.ok(
        Math.abs((await row.boundingBox()).y - origin) < 2,
        'undo scroll position ' + n,
      );
    }
    await undo.waitFor({ state: 'detached' });
    assert.deepEqual(
      await cards.evaluateAll((rows) => rows.map((r) => r.dataset.candidateId)),
      first,
    );
    assert.equal(errors.length, 0);
  } finally {
    await context.close();
  }
}

export async function runCompact(options) {
  console.log('\n=== E2E compact inbox [Chromium / WebKit] ===');
  for (const type of [options.chromium, options.webkit]) {
    const browser = await type.launch();
    try {
      for (const width of type === options.chromium ? [320, 390, 1280] : [320, 390]) {
        const en = width === 320 ? type === options.chromium : type === options.webkit;
        await review({ ...options, browser, width, en, dark: en });
      }
    } finally {
      await browser.close();
    }
  }
  console.log('E2E compact inbox PASSED');
}
