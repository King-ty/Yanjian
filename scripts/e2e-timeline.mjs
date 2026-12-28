import assert from 'node:assert/strict';
import path from 'node:path';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';

function fixture() {
  const files = {};
  function report(date, source, ids) {
    const task = 'agent-' + source;
    const items = ids.map((id) => ({
      category: '论文',
      title: source + ' · ' + id,
      body: '日期分组与当前判断',
      topic: '检索',
      url: 'https://example.org/report/' + id,
    }));
    files['inbox/' + date + '-' + task + '.json'] = JSON.stringify({
      date,
      task,
      source,
      items,
    });
  }
  report('2026-12-31', 'cedar', ['shared', 'new']);
  report('2026-12-30', 'maple', ['yesterday']);
  report('2026-12-29', 'pine', ['shared', 'other']);
  report('2026-12-25', 'pine', ['boundary']);
  for (let n = 0; n < 7; n++)
    report(
      '2026-12-24',
      'vol-' + n,
      Array.from({ length: 8 }, (_, i) => 'archive-' + n + '-' + i),
    );
  return createFakeGitHub({ initialFiles: files });
}

async function timeline({
  browser,
  siteUrl,
  bridgeGitHub,
  shotDir,
  width,
  en,
  timezoneId,
}) {
  const fake = fixture(),
    mobile = width < 640;
  const page = await browser.newPage({
    viewport: { width, height: width === 320 ? 640 : 844 },
    timezoneId,
    locale: 'zh-CN',
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: en ? 'dark' : 'light',
    serviceWorkers: 'block',
  });
  try {
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.install({ time: new Date('2026-12-31T15:59:00Z') });
    await page.route('https://api.github.com/**', (route) => bridgeGitHub(route, fake));
    await page.goto(siteUrl + '#settings');
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_timeline');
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
    const group = (key) => page.locator('[data-period="' + key + '"] h2 button');
    const cards = page.locator('[data-candidate-id]');
    const length = (n) =>
      page.waitForFunction(
        (n) => document.querySelectorAll('[data-candidate-id]').length === n,
        n,
      );
    const counts = async () =>
      page
        .getByTestId('period-count')
        .evaluateAll((c) => c.map((x) => Number(x.textContent)));
    const fits = async () =>
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        'no page overflow at ' + width,
      );
    await length(2);
    assert.deepEqual(await counts(), [2, 1, 2, 56]);
    assert.equal(await group('today').getAttribute('aria-expanded'), 'true');
    await fits();
    for (const key of ['yesterday', 'recent', 'earlier']) await group(key).click();
    await length(55);
    await page.locator('[data-action="load-more"]').click();
    await length(61);
    assert.equal(
      await cards.evaluateAll(
        (c) => new Set(c.map((el) => el.dataset.candidateId)).size,
      ),
      61,
    );
    await page.evaluate(() => scrollTo(0, 0));
    if (mobile) await page.getByTestId('inbox-filters-toggle').tap();
    const from = page.getByTestId('inbox-from'),
      through = page.getByTestId('inbox-through');
    const source = page.getByRole('combobox', {
      name: en ? 'Filter by source' : '按来源筛选',
    });
    await source.selectOption('pine');
    await from.fill('2026-12-29');
    await through.fill('2026-12-29');
    await length(2);
    await page.getByTestId('matched-delivery').waitFor();
    assert.match(
      await page.getByTestId('matched-delivery').innerText(),
      /2026-12-29.*pine/,
    );
    assert.deepEqual(await counts(), [2]);
    await fits();
    await page.screenshot({ path: path.join(shotDir, 'timeline-' + width + '.png') });
    await through.fill('2026-12-28');
    await page
      .getByRole('alert')
      .filter({ hasText: en ? /Start date/ : /起始日期/ })
      .waitFor();
    await from.fill('2026-12-28');
    await length(0);
    await page
      .getByText(en ? 'No candidates match these filters' : '没有符合筛选条件的候选')
      .waitFor();
    await page
      .getByRole('button', { name: en ? 'Clear filters' : '清除筛选条件', exact: true })
      .first()
      .click();
    await length(2);
    assert.deepEqual(await counts(), [2, 1, 2, 56]);
    await page.clock.fastForward(75000);
    if (timezoneId === 'Asia/Shanghai') {
      await group('today').waitFor({ state: 'detached' });
      assert.deepEqual(await counts(), [2, 2, 57]);
      assert.equal(await group('yesterday').getAttribute('aria-expanded'), 'true');
    } else {
      assert.deepEqual(await counts(), [2, 1, 2, 56]);
      assert.equal(await group('today').getAttribute('aria-expanded'), 'true');
    }
    assert.equal(errors.length, 0);
  } finally {
    await page.close();
  }
}

export async function runTimeline(options) {
  console.log('\n=== E2E grouped inbox [Chromium / WebKit] ===');
  for (const [type, width, en, timezoneId] of [
    [options.chromium, 320, true, 'Asia/Shanghai'],
    [options.webkit, 390, false, 'Asia/Shanghai'],
    [options.chromium, 1280, false, 'America/Los_Angeles'],
  ]) {
    const browser = await type.launch();
    try {
      await timeline({ ...options, browser, width, en, timezoneId });
    } finally {
      await browser.close();
    }
  }
  console.log('E2E grouped inbox PASSED');
}
