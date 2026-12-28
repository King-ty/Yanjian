import assert from 'node:assert/strict';
import path from 'node:path';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { questionFixture } from '../tests/helpers/question-fixture.mjs';

async function scenario({ browser, siteUrl, bridgeGitHub, shotDir, width }) {
  const { files, first, second, third } = await questionFixture();
  const fake = createFakeGitHub({ initialFiles: files });
  const en = width === 320;
  const p = await browser.newPage({
    locale: en ? 'en-US' : 'zh-CN',
    viewport: { width, height: width === 320 ? 640 : 844 },
    isMobile: width < 640,
    hasTouch: width < 640,
    colorScheme: en ? 'dark' : 'light',
    serviceWorkers: 'block',
  });
  try {
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(9000);
    await p.route('https://api.github.com/**', (r) => bridgeGitHub(r, fake));
    await p.goto(siteUrl + '#settings');
    await p.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await p.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_question');
    await p
      .getByRole('button', {
        name: en ? 'Verify & save connection' : '验证并保存连接',
        exact: true,
      })
      .click();
    await p
      .getByTestId('setup-status')
      .filter({ hasText: en ? /Initial sync complete/ : /首次同步已完成/ })
      .waitFor();
    await p.goto(siteUrl + '#library?record=Q');
    const dialog = p.getByRole('dialog');
    const section = dialog.getByTestId('question-relations');
    const toggle = section.getByRole('button', {
      name: en ? 'Linked 3 · Discussion 3' : '关联资料 3 · 讨论 3',
    });
    await toggle.waitFor();
    const before = fake.requestLog.length;
    await p.context().setOffline(true);
    const body = dialog.locator('textarea');
    await body.fill('An unsaved update');
    await toggle.click();
    const rows = section.locator('[data-relation]');
    assert.equal(await rows.count(), 3);
    assert.ok(!(await section.innerText()).includes('Unlinked retrieval'));
    const entry = (id) => section.locator('[data-relation="' + id + '"]');
    for (const key of ['I', 'N', 'P']) {
      const row = entry(key);
      assert.equal(await row.locator('a').count(), 0);
      await row.getByRole('button').click();
      assert.match(await row.innerText(), new RegExp('Full text for ' + key));
      assert.equal(
        await row.locator('a').getAttribute('href'),
        'https://example.org/read/' + key,
      );
    }
    await section
      .getByRole('button', { name: en ? 'Discussion' : '评议与回复', exact: true })
      .click();
    assert.equal(await rows.count(), 3);
    for (const [key, expected] of [
      [first, [en ? 'Accepted' : '已收录', 'cedar']],
      [
        second,
        [
          en ? 'Dismissed' : '已忽略',
          'Sample too small',
          'ocean',
          'Rerank a shortlist',
        ],
      ],
      [third, [en ? 'Pending' : '待确认', 'cloud', 'Compare the baseline']],
    ]) {
      const card = await entry(key).innerText();
      for (const label of expected) assert.ok(card.includes(label), label);
    }
    await entry(second).getByRole('button').click();
    assert.match(await entry(second).innerText(), /no replication/);
    assert.ok(!(await section.innerText()).includes('Outside discussion'));
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await section.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await p.screenshot({ path: path.join(shotDir, 'question-' + width + '.png') });
    assert.equal(await body.inputValue(), 'An unsaved update');
    await dialog
      .getByRole('button', { name: en ? 'Cancel' : '取消', exact: true })
      .click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(fake.requestLog.length, before);
    assert.deepEqual(errors, []);
  } finally {
    await p.close();
  }
}
export async function runQuestionRelations(options) {
  console.log('\n=== E2E explicit question relations [Chromium / WebKit] ===');
  for (const [type, width] of [
    [options.chromium, 320],
    [options.webkit, 390],
    [options.chromium, 1280],
  ]) {
    const browser = await type.launch();
    try {
      await scenario({ ...options, width, browser });
    } finally {
      await browser.close();
    }
  }
  console.log('E2E explicit question relations PASSED');
}
