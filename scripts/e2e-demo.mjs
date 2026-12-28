import assert from 'node:assert/strict';
import path from 'node:path';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { makeReports } from './benchmark-triage.mjs';

// Only a digest leaves this fresh synthetic browser context. Include both
// credential stores, workspace rows, checkpoints, pending jobs and history.
async function fingerprint(page) {
  return page.evaluate(async () => {
    const read = (r) =>
      new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    const stores = [];
    for (const name of (await indexedDB.databases()).map((x) => x.name).sort()) {
      const db = await read(indexedDB.open(name));
      try {
        for (const key of Array.from(db.objectStoreNames)) {
          const store = db.transaction(key).objectStore(key);
          const [ids, rows] = await Promise.all([
            read(store.getAllKeys()),
            read(store.getAll()),
          ]);
          stores.push([name, key, ids, rows]);
        }
      } finally {
        db.close();
      }
    }
    if (!stores.length) throw Error('missing primary workspace');
    const sorted = (s) =>
      Object.keys(s)
        .sort()
        .map((k) => [k, s.getItem(k)]);
    const bytes = new TextEncoder().encode(
      JSON.stringify([stores, sorted(localStorage), sorted(sessionStorage)]),
    );
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  });
}

async function scenario({ browser, siteUrl, bridgeGitHub, width, shotDir }) {
  const fake = createFakeGitHub({
    initialFiles: Object.fromEntries(
      Object.entries(makeReports(2)).map(([p, r]) => [p, JSON.stringify(r)]),
    ),
  });
  const en = width === 320;
  const p = await browser.newPage({
    locale: en ? 'en-US' : 'zh-CN',
    viewport: { width, height: width === 320 ? 640 : 844 },
    colorScheme: en ? 'dark' : 'light',
    isMobile: width < 640,
    hasTouch: width < 640,
    serviceWorkers: 'block',
  });
  const external = [],
    errors = [];
  const go = (route) => p.goto(siteUrl + '#' + route);
  const button = (name, scope = p) =>
    scope.getByRole('button', { name, exact: typeof name === 'string' });
  const field = (name) => p.getByPlaceholder(name, { exact: true });
  const id = (name) => p.getByTestId(name);
  const dismiss = () => p.locator('[data-action=dismiss]').first().click();
  const count = (n) =>
    id('inbox-stats')
      .filter({ hasText: new RegExp((en ? 'Pending ' : '待确认 ') + n + ' ·') })
      .waitFor();
  const fit = async () =>
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'demo fits ' + width,
    );
  p.setDefaultTimeout(9000);
  try {
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', async (route) => {
      const req = route.request(),
        origin = new URL(req.url()).origin;
      if (origin === new URL(siteUrl).origin) return route.continue();
      external.push([origin, req.method()]);
      if (origin === 'https://api.github.com') return bridgeGitHub(route, fake);
      if (
        origin === 'https://api.zotero.org' &&
        ['GET', 'OPTIONS'].includes(req.method())
      )
        return route.fulfill({
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': 'GET, OPTIONS',
          },
          json: [],
        });
      return route.abort();
    });
    await go('settings');
    await field('your-name/research-desk').fill(fake.ownerRepo);
    await field('github_pat_…').fill('github_pat_synthetic_demo');
    await button(en ? 'Verify & save connection' : '验证并保存连接').click();
    await id('setup-status')
      .filter({ hasText: en ? /Initial sync complete/ : /首次同步已完成/ })
      .waitFor();
    if (width === 390) {
      const before = external.length;
      assert.ok(await p.getByRole('checkbox', { name: /启用自动同步/ }).isChecked());
      await id('demo-load-settings').click();
      await count(12);
      await p.evaluate(() => {
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('pageshow'));
      });
      // Wait past the real sync debounce to detect a background pull.
      await p.waitForTimeout(1200);
      assert.equal(external.length, before);
      await id('demo-exit').click();
      await count(2);
      await go('settings');
      assert.ok(await p.getByRole('checkbox', { name: /启用自动同步/ }).isChecked());
    }
    await p
      .getByRole('checkbox', { name: en ? /Enable auto-sync/ : /启用自动同步/ })
      .uncheck();
    await field('12345678').fill('12345');
    await field('API Key').fill('synthetic-zotero-1234567890');
    await button(en ? 'Verify & save Zotero config' : '验证并保存 Zotero 配置').click();
    await p.getByText(en ? /Connected to Zotero/ : /Zotero 连接成功/).waitFor();
    await go('inbox');
    await p.locator('[data-action=accept]').first().click();
    await count(1);
    await dismiss();
    await count(0);
    const personalStats = await id('inbox-stats').innerText();
    await go('settings');
    await button(en ? 'Create local snapshot' : '创建本机快照').click();
    await button(en ? 'Export snapshot' : '导出此快照')
      .first()
      .waitFor();
    const before = await fingerprint(p),
      requests = external.length,
      head = fake.head();
    assert.ok(requests > 0);
    await id('demo-load-settings').click();
    await count(12);
    await id('demo-indicator').waitFor();
    assert.equal(await p.locator('[data-action=original]').count(), 0);
    await fit();
    await p.evaluate(() => scrollTo(0, 0));
    await p.screenshot({ path: path.join(shotDir, 'demo-' + width + '.png') });
    const first = p.locator('[data-candidate-id]').first();
    await first.locator('[data-action=detail]').click();
    const dialog = p.getByRole('dialog');
    await dialog
      .getByText(en ? /4 recommendations for this paper/i : /共 4 份推荐/)
      .first()
      .waitFor();
    assert.equal(await dialog.locator('a[href^=http]').count(), 0);
    await p.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    if (width < 640) await id('inbox-filters-toggle').click();
    const query = p.getByLabel(en ? 'Search candidates' : '搜索候选', { exact: true });
    await query.fill(en ? 'offline retrieval viewer' : '回放检索结果');
    await p.waitForFunction(
      () => document.querySelectorAll('[data-candidate-id]').length === 1,
    );
    await query.fill('');
    if (width < 640) await id('inbox-filters-toggle').click();
    await p.waitForFunction(
      () => document.querySelectorAll('[data-candidate-id]').length >= 10,
    );
    for (let n = 1; n <= 10; n++) {
      await dismiss();
      await count(12 - n);
    }
    await fit();
    for (let n = 10; n > 0; n--) {
      await id('review-undo').getByRole('button').click();
      await count(13 - n);
    }
    await id('review-undo').waitFor({ state: 'hidden' });
    await id('demo-question').click();
    const section = dialog.getByTestId('question-relations');
    await section.waitFor();
    assert.doesNotMatch(await dialog.innerText(), /IndexedDB|private repo|私有 Git/);
    await button(
      en ? 'Linked 4 · Discussion 2' : '关联资料 4 · 讨论 2',
      section,
    ).click();
    assert.equal(await section.locator('[data-relation]').count(), 4);
    await button(en ? 'Discussion' : '评议与回复', section).click();
    assert.equal(await section.locator('[data-relation]').count(), 2);
    await button(en ? 'Cancel' : '取消', dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await p.locator('a[href^=http]').count(), 0);
    assert.equal(await p.getByRole('button', { name: /Zotero|Obsidian/ }).count(), 0);
    if (width === 1280) {
      await id('library-list').waitFor();
      assert.ok((await p.locator('main').innerText()).includes('5 条示例记录'));
      await p.evaluate(async () => {
        await document.fonts.ready;
        scrollTo(0, 0);
      });
      await p.screenshot({ path: path.join(shotDir, 'demo-library-1280.png') });
    }
    await go('stats');
    await id('stats-sources').waitFor();
    assert.equal(await id('source-trend').count(), 3);
    await go('inbox');
    await dismiss();
    await count(11);
    await id('demo-reset').click();
    await count(12);
    await id('review-undo').waitFor({ state: 'hidden' });
    await go('settings');
    await id('demo-exit-settings').waitFor();
    assert.equal(await p.locator('input[type=password],a[href^=http]').count(), 0);
    assert.equal(
      await button(en ? 'Create local snapshot' : '创建本机快照').count(),
      0,
    );
    await id('demo-exit-settings').click();
    await count(0);
    assert.equal(await id('inbox-stats').innerText(), personalStats);
    await go('settings');
    await id('demo-load-settings').click();
    await count(12);
    await id('demo-exit').click();
    await count(0);
    await id('review-undo').waitFor();
    assert.deepEqual(
      await fingerprint(p),
      before,
      'unchanged primary workspace, backups, credentials and delivery jobs',
    );
    assert.equal(external.length, requests, 'zero demo requests to external services');
    assert.equal(fake.head(), head);
    assert.deepEqual(errors, []);
  } finally {
    await p.close();
  }
}
export async function runDemo(options) {
  console.log('\n=== E2E isolated demo and reset [Chromium / WebKit] ===');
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
  console.log('E2E isolated demo and reset PASSED');
}
