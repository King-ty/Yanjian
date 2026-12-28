import assert from 'node:assert/strict';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { parseRecord } from '../lib/domain/records.ts';

export async function runPaperReview({ chromium, siteUrl, bridgeGitHub }) {
  console.log('\n=== E2E one paper across three Agents and months [Chromium] ===');
  const files = {};
  const months = ['2025-12', '2026-01', '2026-02'];
  for (const [n, agent] of ['amber', 'blue', 'cyan'].entries()) {
    const date = months[n] + '-10',
      task = 'agent-' + agent;
    const item = {
      category: '论文',
      title: 'Paper ' + agent,
      topic: 'Test',
      url: 'https://doi.org/10.5555/sample?utm_source=' + agent,
      body: 'Reason ' + agent,
    };
    files['inbox/' + date + '-' + task + '.json'] = JSON.stringify({
      date,
      task,
      items: [item],
    });
  }
  const fake = createFakeGitHub({ initialFiles: files });
  const browser = await chromium.launch();
  try {
    async function device() {
      const p = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width: 390, height: 844 },
        serviceWorkers: 'block',
      });
      await p.route('https://api.github.com/**', (route) => bridgeGitHub(route, fake));
      await p.goto(siteUrl + '#settings');
      await p.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
      await p.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_papers');
      await p.getByRole('button', { name: /验证并保存连接/ }).click();
      await p.getByText('已验证仓库权限并连接成功！').waitFor();
      await p.getByRole('checkbox', { name: /启用自动同步/ }).uncheck();
      await p.goto(siteUrl + '#inbox');
      return p;
    }
    const card = (p) => p.locator('[data-candidate-id]');
    const one = async (p) => {
      const badge = p.locator('[data-testid="folded-sources"]');
      await badge.waitFor();
      assert.equal(await card(p).count(), 1);
      const text = await badge.textContent();
      for (const agent of ['amber', 'blue', 'cyan']) assert.ok(text.includes(agent));
    };
    const send = async (p) => {
      const sync = p.getByRole('button', { name: /待同步/ });
      await sync.click();
      await sync.waitFor({ state: 'hidden' });
    };
    const a = await device();
    await one(a);
    await a.getByRole('button', { name: '无新意', exact: true }).click();
    await a.getByRole('tab', { name: /已忽略/ }).click();
    await one(a);
    await send(a);
    const decisions = () =>
      months.map(
        (m) =>
          Object.keys(
            JSON.parse(fake.readFileAtHead('data/decisions/' + m + '.json')).items,
          ).length,
      );
    assert.deepEqual(decisions(), [1, 1, 1]);
    async function checkStats(p, accepted) {
      await p.goto(siteUrl + '#stats');
      await p.getByRole('button', { name: '全部时间', exact: true }).click();
      await p
        .getByTestId('paper-sample')
        .filter({ hasText: '论文 1 篇 · 已审 1 篇 · 收录 ' + accepted + ' 篇' })
        .waitFor();
      const rows = p.getByTestId('stats-sources').locator('li');
      assert.equal(await rows.count(), 3);
      for (const row of await rows.all()) {
        assert.match(await row.innerText(), /投递 1 条 · 论文 1 次/);
        assert.match(await row.innerText(), /独家 0 篇 · 多来源 1 篇/);
        assert.ok(
          (await row.innerText()).includes('已审收录率 ' + (accepted ? 100 : 0) + '%'),
        );
      }
      if (!accepted) {
        const reason = p.getByTestId('stats-reasons').locator('li');
        assert.equal(await reason.count(), 1);
        assert.match(await reason.innerText(), /无新意[^0-9]*1/);
      }
    }
    await checkStats(a, 0);
    const b = await device();
    await b.getByRole('tab', { name: /已忽略/ }).click();
    await one(b);
    await b.locator('[data-action="restore"]').click();
    await send(b);
    assert.deepEqual(decisions(), [0, 0, 0]);
    assert.deepEqual(JSON.parse(fake.readFileAtHead('data/feedback.json')).items, []);
    await b.getByRole('tab', { name: /待确认/ }).click();
    await one(b);
    await b.locator('[data-action="accept"]').click();
    await b.getByRole('tab', { name: /全部/ }).click();
    await one(b);
    await b.getByRole('button', { name: 'Paper cyan' }).click();
    const dialog = b.getByRole('dialog');
    const pick = dialog.getByLabel('观点来源');
    const content = dialog.locator('textarea');
    await pick.selectOption({ index: 1 });
    assert.equal(await content.inputValue(), 'Reason blue');
    await content.fill('Edited blue note');
    await pick.selectOption({ index: 2 });
    assert.equal(await content.inputValue(), 'Reason amber');
    await pick.selectOption({ index: 1 });
    assert.equal(await content.inputValue(), 'Edited blue note');
    await dialog.getByRole('button', { name: '确认追加' }).click();
    await b.getByText('已追加到正式记录').waitFor();
    await send(b);
    const desk = JSON.parse(fake.readFileAtHead('data/desk.json'));
    assert.equal(desk.entries.length, 1);
    const saved = parseRecord(
      fake.readFileAtHead('records/paper/' + desk.entries[0].id + '.md'),
    );
    assert.equal(
      saved.body,
      'Reason cyan\n\n### blue · 2026-01-10\n\nEdited blue note',
    );
    await checkStats(b, 1);
    for (const [path, body] of Object.entries(files))
      assert.equal(fake.readFileAtHead(path), body);
    console.log(
      'E2E grouped triage PASSED (two clients, three months, one record, independent drafts)',
    );
  } finally {
    await browser.close();
  }
}
