import assert from 'node:assert/strict';
import path from 'node:path';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { emptyWorkspace, serializeWorkspaceFiles } from '../lib/domain/workspace.ts';
import { candidateId } from '../lib/domain/reports.ts';

async function repository() {
  const state = emptyWorkspace();
  const solo = 'https://example.org/solo';
  const shared = 'https://doi.org/10.5555/shared';
  state.records.PAPER = {
    id: 'PAPER',
    kind: 'paper',
    title: 'Solo',
    topic: 'Reading',
    url: solo,
    body: 'Notes',
    starred: true,
    links: [],
    updatedAt: '2027-01-01T01:00:00.000Z',
  };
  for (const [date, source, links] of [
    ['2026-12-24', 'cedar', [solo, shared]],
    ['2026-12-29', 'cedar', [shared]],
    ['2027-01-01', 'pine', [shared, shared]],
    ['2027-01-01', 'maple', ['https://example.org/new']],
  ]) {
    const task = 'agent-' + source;
    const report = {
      date,
      source,
      task,
      items: links.map((url, i) => ({
        title: source + ' review ' + i,
        category: '论文',
        url,
        topic: 'Reading',
        body: 'Summary',
        ...(source === 'pine' && i ? { about: 'PAPER' } : {}),
      })),
    };
    state.reports['inbox/' + date + '-' + task + '.json'] = report;
    if (source === 'pine') {
      const id = await candidateId(report, report.items[0]);
      state.decisions[id] = {
        status: 'dismissed',
        reason: '无新意',
        at: '2027-01-01T02:00:00.000Z',
        deviceId: 'sample',
      };
    }
  }
  const files = await serializeWorkspaceFiles(state);
  for (const [name, report] of Object.entries(state.reports))
    files.set(name, JSON.stringify(report));
  return createFakeGitHub({ initialFiles: Object.fromEntries(files) });
}

async function compare({ browser, en, width, siteUrl, shotDir, bridgeGitHub }) {
  const fake = await repository();
  const p = await browser.newPage({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: { width, height: width === 320 ? 640 : 844 },
    hasTouch: width < 640,
    isMobile: width < 640,
    colorScheme: en ? 'dark' : 'light',
    serviceWorkers: 'block',
  });
  try {
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(8000);
    await p.clock.setFixedTime(new Date('2027-01-01T04:00:00Z'));
    await p.route('https://api.github.com/**', (r) => bridgeGitHub(r, fake));
    await p.goto(siteUrl + '#settings');
    await p.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await p.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_source_stats');
    await p.getByRole('button', { name: '验证并保存连接', exact: true }).click();
    await p.getByText('已验证仓库权限并连接成功！', { exact: true }).waitFor();
    if (en) {
      await p
        .getByTestId('appearance-section')
        .locator('select')
        .nth(1)
        .selectOption('en');
      await p.waitForFunction(() => document.documentElement.lang === 'en');
    }
    await p.goto(siteUrl + '#stats');
    const rows = p.getByTestId('stats-sources').locator('li');
    const row = (name) => rows.filter({ hasText: name });
    const fit = async () =>
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        'no overflow at ' + width,
      );
    const sample = p.getByTestId('paper-sample');
    await sample
      .filter({
        hasText: en
          ? /Papers 3 · Reviewed 2 · Accepted 1/
          : /论文 3 篇 · 已审 2 篇 · 收录 1 篇/,
      })
      .waitFor();
    assert.match(await row('maple').innerText(), en ? /No data yet/ : /暂无数据/);
    assert.match(
      await row('cedar').innerText(),
      en ? /Repeat submissions 1 · Repeat rate 33%/ : /同来源重复 1 次 · 重复率 33%/,
    );
    assert.match(
      await row('cedar').innerText(),
      en ? /Exclusive 1 · Shared 1/ : /独家 1 篇 · 多来源 1 篇/,
    );
    assert.match(
      await row('pine').innerText(),
      en
        ? /Deliveries 2 · Paper submissions 1 · Comments 1/
        : /投递 2 条 · 论文 1 次 · 独立评议 1 条/,
    );
    await row('cedar').locator('summary').click();
    assert.equal(await row('cedar').locator('tbody tr').count(), 2);
    await fit();
    await row('cedar').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await p.screenshot({ path: path.join(shotDir, 'source-stats-' + width + '.png') });
    await p.getByRole('button', { name: en ? 'Last 7 days' : '近 7 天' }).click();
    await sample
      .filter({
        hasText: en
          ? /Papers 2 · Reviewed 1 · Accepted 0/
          : /论文 2 篇 · 已审 1 篇 · 收录 0 篇/,
      })
      .waitFor();
    assert.match(
      await row('cedar').innerText(),
      en ? /Repeat submissions 0 · Repeat rate 0%/ : /同来源重复 0 次 · 重复率 0%/,
    );
    await p.getByRole('button', { name: en ? 'All time' : '全部时间' }).click();
    await row('cedar')
      .getByText(en ? 'Monthly delivery trend' : '按推荐月查看趋势')
      .waitFor();
    if (
      !(await row('cedar')
        .locator('details')
        .evaluate((el) => el.open))
    )
      await row('cedar').locator('summary').click();
    assert.equal(await row('cedar').locator('tbody tr').count(), 1);
    await fit();
    assert.equal(errors.length, 0);
  } finally {
    await p.close();
  }
}

export async function runSourceStats(options) {
  console.log('\n=== E2E personal and source metrics [Chromium / WebKit] ===');
  for (const [type, width, en] of [
    [options.chromium, 320, true],
    [options.webkit, 390, false],
    [options.chromium, 1280, false],
  ]) {
    const browser = await type.launch();
    try {
      await compare({ ...options, browser, width, en });
    } finally {
      await browser.close();
    }
  }
  console.log('E2E personal and source metrics PASSED');
}
