import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { formatRecord, indexText, viewOf, stateText } from '../lib/domain/records.ts';
import { runA11yDomAudit } from './e2e-quality.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shotDir = path.join(root, 'test-results/screenshots');

function seedI18nFake() {
  const q1 = {
    id: 'Q1', kind: 'question', title: 'Multi-agent collaboration research question with a long English title for overflow testing', topic: 'Agents',
    url: 'https://example.com/q1', starred: true, updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: 'Core research question body',
  };
  const n1 = {
    id: 'N1', kind: 'note', title: 'Baseline note for internationalization checks', topic: 'Methods',
    url: 'https://example.com/n1', starred: false, updatedAt: '2026-12-24T10:00:00.000Z', links: ['Q1'], body: 'Note body',
  };
  const desk = { version: 1, entries: [q1, n1], dismissed: [] };
  const daily = {
    date: '2026-12-28', task: 'daily',
    items: [
      { title: 'Paper on agentic retrieval augmented generation with sufficiently long English title', category: '论文', url: 'https://arxiv.org/abs/2601.88881', topic: 'RAG', body: 'Long English abstract summary for mobile overflow checks. '.repeat(5) },
      { title: 'Open source tool for literature triage', category: '开源', url: 'https://github.com/example/i18n-tool', topic: 'Tools', body: 'Tool summary' },
      { title: 'Cross review about Q1 methodology', category: '研究', url: 'https://example.com/review-1', topic: 'Agents', body: 'Review body', about: 'Q1' },
    ],
  };
  return createFakeGitHub({
    initialFiles: {
      'records/question/Q1.md': formatRecord(q1),
      'records/note/N1.md': formatRecord(n1),
      'data/desk.json': indexText(viewOf(desk)),
      'data/state.json': stateText(desk),
      'data/aliases.json': '{}\n',
      'interests.md': '# Interests\n',
      'inbox/2026-12-28-daily.json': JSON.stringify(daily, null, 2) + '\n',
    },
  });
}

async function bridge(route, fake) {
  const req = route.request();
  const method = req.method();
  const corsHeaders = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type, If-None-Match, X-GitHub-Api-Version',
    'access-control-expose-headers': 'ETag, X-RateLimit-Limit, X-RateLimit-Remaining',
  };
  if (method === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: corsHeaders, body: '' });
    return;
  }
  const fullHeaders = await req.allHeaders();
  const res = await fake.fetch(req.url(), {
    method,
    headers: fullHeaders,
    body: req.postData() ?? undefined,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const headers = { ...corsHeaders };
  res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  await route.fulfill({ status: res.status, headers, body: buf });
}

async function domFlags(page) {
  return page.evaluate(() => ({
    dark: document.documentElement.classList.contains('dark'),
    light: document.documentElement.classList.contains('light'),
    lang: document.documentElement.lang,
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    title: document.title,
  }));
}

async function assertNoHorizontalOverflow(page, label) {
  const m = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
  }));
  assert.ok(m.sw <= m.iw, `${label}: horizontal overflow scrollWidth=${m.sw} innerWidth=${m.iw}`);
}

export async function runI18nDarkFlow({ chromium, siteUrl }) {
  console.log('\n=== E2E dark mode & Chinese/English i18n flow [Chromium] ===');
  fs.mkdirSync(shotDir, { recursive: true });
  const fake = seedI18nFake();
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
      colorScheme: 'light',
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    await page.route('https://api.github.com/**', (route) => bridge(route, fake));

    await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_fake_i18n_token_1234567890');
    await page.getByRole('button', { name: '验证并保存连接', exact: true }).click();
    await page.getByText('已验证仓库权限并连接成功！', { exact: true }).waitFor({ timeout: 15000 });
    await page.getByRole('link', { name: '收件箱', exact: true }).first().click();
    await page.locator('[data-candidate-id]').first().waitFor({ timeout: 15000 });

    const f0 = await domFlags(page);
    assert.equal(f0.dark, false, 'default theme is light');
    assert.equal(f0.lang, 'zh-CN', 'default language follows zh-CN browser');
    assert.equal(f0.colorScheme, 'light');

    await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    const card = page.locator('[data-testid="appearance-section"]');
    await card.waitFor({ state: 'visible' });
    await card.locator('select').nth(0).selectOption('dark');
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
    await card.locator('select').nth(1).selectOption('en');
    await card.getByText('Appearance & language', { exact: true }).waitFor({ timeout: 10000 });
    await page.waitForFunction(() => document.documentElement.lang === 'en');

    const f1 = await domFlags(page);
    assert.equal(f1.dark, true);
    assert.equal(f1.colorScheme, 'dark');
    assert.equal(f1.title, 'Yanjian · Research Inbox');
    assert.notEqual(f1.bodyBg, 'rgb(255, 255, 255)');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="appearance-section"] select').nth(0).waitFor({ state: 'visible' });
    const fReload = await domFlags(page);
    assert.equal(fReload.dark, true, 'dark theme persisted across reload');
    assert.equal(fReload.lang, 'en', 'English locale persisted across reload');

    await page.goto(siteUrl + '#inbox', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-action="accept"]').first().waitFor({ timeout: 15000 });
    for (const tag of ['Not interested', 'Not novel', 'Already seen']) {
      await page.getByRole('button', { name: tag, exact: true }).first().waitFor({ state: 'visible' });
    }
    assert.equal(await page.getByRole('button', { name: '不感兴趣', exact: true }).count(), 0, 'Chinese tag buttons not shown in English mode');
    assert.equal(await page.getByPlaceholder('Custom reason (optional)').first().isVisible(),false);
    await page.locator('[data-action="show-reason"]').first().tap();
    await page.getByPlaceholder('Custom reason (optional)').first().waitFor({ state: 'visible' });
    assert.ok((await page.getByTestId('inbox-stats').innerText()).includes('Pending '), 'English inbox stats rendered');

    await runA11yDomAudit(page, 'dark-en-inbox');

    await page.locator('[data-candidate-id] button').filter({ hasText: 'Details' }).first().click();
    await page.getByRole('dialog').waitFor({ state: 'visible' });
    await runA11yDomAudit(page, 'dark-en-inbox-dialog');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });

    for (const hash of ['#library', '#stats', '#settings']) {
      await page.goto(siteUrl + hash, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(600);
      await runA11yDomAudit(page, 'dark-en-' + hash.slice(1));
    }

    await page.goto(siteUrl + '#inbox', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Not interested', exact: true }).first().waitFor({ state: 'visible', timeout: 10000 });
    const deskBefore = fake.readFileAtHead('data/desk.json');
    const commitsBefore = fake.commitCount();
    await page.getByRole('button', { name: 'Not interested', exact: true }).first().click();
    const deadline = Date.now() + 30000;
    while (fake.commitCount() < commitsBefore + 1 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(fake.commitCount() >= commitsBefore + 1, 'English tag click produced a real remote commit');
    assert.equal(fake.readFileAtHead('data/desk.json'), deskBefore, 'dismiss on English UI never rewrote data/desk.json');
    const filesNow = fake.filesAtHead();
    const decisionAndFeedback = Object.keys(filesNow)
      .filter((p) => p.startsWith('data/decisions/') || p === 'data/feedback.json')
      .map((p) => filesNow[p])
      .join('\n');
    assert.ok(decisionAndFeedback.includes('不感兴趣'), 'stored decision/feedback keeps Chinese REASON_TAGS value');
    assert.ok(!decisionAndFeedback.includes('Not interested'), 'translated English tag label was NOT written into stored data');

    await page.getByRole('tab', { name: /^Dismissed/ }).click();
    await page.locator('[data-candidate-id]').first().waitFor({ state: 'visible' });
    await runA11yDomAudit(page, 'dark-en-dismissed-tab');

    await page.getByRole('tab', { name: /^All \(/ }).click();
    await page.locator('[data-candidate-id]').first().waitFor({ state: 'visible' });
    await page.setViewportSize({ width: 320, height: 800 });
    for (const hash of ['#inbox', '#library', '#stats', '#settings']) {
      await page.goto(siteUrl + hash, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(500);
      await assertNoHorizontalOverflow(page, 'dark-en 320px ' + hash);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(shotDir, 'i18n-dark-en-settings-390.png'), fullPage: false });

    await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    const card2 = page.locator('[data-testid="appearance-section"]');
    await card2.locator('select').nth(1).selectOption('auto');
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.ok(await page.getByRole('link', { name: '收件箱', exact: true }).first().isVisible(), 'auto language switched back to Chinese');
    await card2.locator('select').nth(0).selectOption('auto');
    await page.waitForFunction(() => !document.documentElement.classList.contains('dark'));
    await context.close();

    const sysContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'en-US',
      colorScheme: 'dark',
      serviceWorkers: 'block',
    });
    const sp = await sysContext.newPage();
    sp.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    await sp.route('https://api.github.com/**', (route) => bridge(route, seedI18nFake()));
    await sp.goto(siteUrl + '#inbox', { waitUntil: 'domcontentloaded' });
    await sp.locator('[data-testid="inbox-stats"]').waitFor({ state: 'visible' });
    const s0 = await domFlags(sp);
    assert.equal(s0.lang, 'en', 'fresh en-US browser defaults language to English');
    assert.equal(s0.dark, true, 'fresh OS-dark browser defaults theme to dark');
    await sp.emulateMedia({ colorScheme: 'light' });
    await sp.waitForFunction(() => !document.documentElement.classList.contains('dark'), null, { timeout: 5000 });
    await sp.emulateMedia({ colorScheme: 'dark' });
    await sp.waitForFunction(() => document.documentElement.classList.contains('dark'), null, { timeout: 5000 });
    await sysContext.close();

    const demoCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
      serviceWorkers: 'block',
    });
    const dp = await demoCtx.newPage();
    dp.on('pageerror', (e) => errors.push('pageerror(demo): ' + e.message));
    const externalHits = [];
    await dp.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith(siteUrl)) return route.continue();
      externalHits.push(u);
      return route.abort();
    });

    await dp.goto(siteUrl + '#inbox', { waitUntil: 'domcontentloaded' });
    await dp.locator('[data-testid="demo-load-inbox"]').waitFor({ state: 'visible', timeout: 15000 });
    await dp.locator('[data-testid="demo-load-inbox"]').click();
    await dp.locator('[data-testid="demo-banner"]').waitFor({ state: 'visible', timeout: 15000 });
    await dp.waitForFunction(() => (document.querySelector('[data-testid="inbox-stats"]')?.textContent || '').includes('12'), null, { timeout: 10000 });

    await dp.locator('[data-candidate-id]').first().locator('[data-action="dismiss"]').click();
    await dp.waitForFunction(() => (document.querySelector('[data-testid="inbox-stats"]')?.textContent || '').includes('已忽略 3'), null, { timeout: 10000 });
    await dp.locator('[data-candidate-id]').nth(1).locator('[data-action="accept"]').click();
    await dp.waitForFunction(() => (document.querySelector('[data-testid="inbox-stats"]')?.textContent || '').includes('已收录 3'), null, { timeout: 10000 });

    await dp.setViewportSize({ width: 320, height: 800 });
    await assertNoHorizontalOverflow(dp, 'demo mode inbox 320px');

    await dp.goto(siteUrl + '#stats', { waitUntil: 'domcontentloaded' });
    await dp.locator('h1').first().waitFor({ state: 'visible', timeout: 10000 });

    await dp.goto(siteUrl + '#inbox', { waitUntil: 'domcontentloaded' });
    await dp.locator('[data-testid="demo-banner"]').waitFor({ state: 'visible', timeout: 10000 });
    await dp.locator('[data-testid="demo-exit"]').click();
    await dp.locator('[data-testid="demo-banner"]').waitFor({ state: 'detached', timeout: 10000 });
    await dp.locator('[data-testid="demo-load-inbox"]').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(externalHits.length, 0, 'demo mode made zero external network requests: ' + externalHits.join(','));

    await dp.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    const patLink = dp.locator('[data-testid="github-privacy-link"]');
    await patLink.waitFor({ state: 'visible', timeout: 10000 });
    assert.ok((await patLink.getAttribute('href')).includes('/Yanjian/privacy.html'));

    await dp.getByRole('button', { name: /高级设置/ }).click();
    const oauthLink = dp.locator('[data-testid="oauth-privacy-link"]');
    await oauthLink.waitFor({ state: 'visible', timeout: 10000 });
    assert.ok((await oauthLink.getAttribute('href')).includes('/Yanjian/privacy.html'));

    await dp.getByPlaceholder('https://gateway.example.com').fill('https://gateway-offline.example.com');
    await dp.getByRole('button', { name: '确认地址并启用网关', exact: true }).click();
    await dp.getByRole('button', { name: '使用 GitHub 一键登录', exact: true }).waitFor({ state: 'visible', timeout: 10000 });
    await dp.getByRole('button', { name: '使用 GitHub 一键登录', exact: true }).click();
    await dp.waitForFunction(
      () => document.body.innerText.includes('离线时本机数据与演示功能仍可正常使用') && !document.body.innerText.includes('Native operation failed'),
      null,
      { timeout: 15000 },
    );
    await assertNoHorizontalOverflow(dp, 'settings offline login message 320px');
    await demoCtx.close();

    assert.deepEqual(errors, [], 'no uncaught page errors during dark/i18n flows');
    console.log('E2E dark mode & Chinese/English i18n PASSED (system follow, persistence, Chinese stored tag values, WCAG contrast in dark-en, 320px no overflow, local demo zero-network triage, privacy links, offline login localized error)');
  } finally {
    await browser.close();
  }
}

export async function runI18nDarkE2E({ chromium, siteUrl, only = [] }) {
  const want = (k) => !only.length || only.includes(k);
  if (want('i18n-dark')) await runI18nDarkFlow({ chromium, siteUrl });
}
