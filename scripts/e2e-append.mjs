import assert from 'node:assert/strict';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { formatRecord, parseRecord, indexText, viewOf, stateText } from '../lib/domain/records.ts';

export async function runAppend({ chromium, siteUrl, bridgeGitHub }) {
  console.log('\n=== E2E append a cross-Agent perspective without replacing a record [Chromium] ===');
  const record = {
    id: 'R1', kind: 'paper', title: 'My own title', url: 'https://doi.org/10.3456/ABC',
    topic: 'My topic', body: 'My personal note', starred: true, links: ['Q1'], updatedAt: '2026-11-10T00:00:00.000Z',
  };
  const question = { ...record, id: 'Q1', kind: 'question', links: [], title: 'My research question', url: '' };
  const desk = { version: 1, entries: [record, question], dismissed: [] };
  const report = { date: '2026-11-20', task: 'agent-amber', items: [{
    title: 'Another view', category: '论文', topic: 'New', body: 'Extra perspective', url: 'https://dx.doi.org/10.3456/abc',
  }] };
  const path = 'records/paper/R1.md';
  const fake = createFakeGitHub({ initialFiles: {
    [path]: formatRecord(record),
    'records/question/Q1.md': formatRecord(question),
    'data/desk.json': indexText(viewOf(desk)), 'data/state.json': stateText(desk),
    'inbox/2026-11-20-agent-amber.json': JSON.stringify(report),
  } });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ locale: 'zh-CN', serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    await page.route('https://api.github.com/**', route => bridgeGitHub(route, fake));
    await page.goto(siteUrl + '#settings');
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_append_test');
    await page.getByRole('button', { name: /验证并保存连接/ }).click();
    await page.getByText('已验证仓库权限并连接成功！').waitFor();
    await page.getByRole('checkbox', { name: /启用自动同步/ }).uncheck();
    await page.goto(siteUrl + '#inbox');
    const open = async () => {
      await page.getByRole('tab', { name: /全部/ }).click();
      await page.getByRole('button', { name: 'Another view' }).click();
      await page.getByRole('button', { name: '查看正式记录' }).waitFor();
      assert.equal(await page.getByRole('button', { name: '确认收录' }).count(), 0);
    };
    await open();
    await page.getByRole('dialog').locator('textarea').fill('One new observation');
    await page.getByRole('button', { name: '确认追加' }).click();
    await page.getByText('已追加到正式记录').waitFor();
    assert.deepEqual(parseRecord(fake.readFileAtHead(path)), record);
    const sync = page.getByRole('button', { name: /待同步/ });
    await sync.click();
    await sync.waitFor({ state: 'hidden' });
    const saved = parseRecord(fake.readFileAtHead(path));
    assert.deepEqual({ ...saved, updatedAt: record.updatedAt, body: record.body }, record);
    assert.equal(saved.body, record.body + '\n\n### amber · 2026-11-20\n\nOne new observation');
    await page.reload();
    await open();
    await page.getByRole('button', { name: '查看正式记录' }).click();
    await page.waitForURL(/#library/);
    await page.getByText('My own title', { exact: true }).first().waitFor();
    console.log('E2E repeat acceptance PASSED (fields + attributed append + reload + link)');
  } finally { await browser.close(); }
}
