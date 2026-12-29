import assert from 'node:assert/strict';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import {
  formatRecord,
  indexText,
  viewOf,
  stateText,
} from '../lib/domain/records.ts';

async function waitUntil(fn, timeoutMs = 15000, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error('Timed out waiting for ' + label);
    await new Promise((r) => setTimeout(r, 200));
  }
}

function makeSeedFakeWithRecords(recordCount) {
  const q1 = {
    id: 'Q1', kind: 'question', title: '研究问题：多智能体协作', topic: 'Agents',
    url: 'https://example.com/q1', starred: false, updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: '核心研究问题描述',
  };
  const entries = [q1];
  for (let i = 0; i < recordCount - 1; i++) {
    entries.push({
      id: 'N' + i, kind: 'note', title: 'Note ' + i, topic: 'Topic' + (i % 3),
      url: 'https://example.com/n/' + i, starred: false,
      updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: 'note body ' + i,
    });
  }
  const daily = {
    date: '2026-12-25', task: 'daily',
    items: [
      { title: 'Paper on Agentic RAG', category: '论文', url: 'https://arxiv.org/abs/2601.11111', topic: 'RAG', body: 'A'.repeat(300) },
      { title: 'Open-source Research Tool', category: '开源', url: 'https://github.com/org/tool', topic: 'Tools', body: '工具介绍正文', about: 'Q1' },
    ],
  };
  const desk = { version: 1, entries, dismissed: [] };
  const files = {
    ...Object.fromEntries(entries.map((r) => [`records/${r.kind}/${r.id}.md`, formatRecord(r)])),
    'data/desk.json': indexText(viewOf(desk)),
    'data/state.json': stateText(desk),
    'data/aliases.json': '{}\n',
    'interests.md': '# Reading interests\n',
    'inbox/2026-12-25-daily.json': JSON.stringify(daily, null, 2) + '\n',
  };
  return { fake: createFakeGitHub({ initialFiles: files }), q1 };
}

async function connectViaPat(page, siteUrl, fake) {
  await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
  await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
  await page.getByPlaceholder('github_pat_…').fill('github_pat_fake_e2e_token_1234567890');
  await page.getByRole('button', { name: /验证并保存连接/ }).click();
  await page.getByText('已验证仓库权限并连接成功！').waitFor({ timeout: 20000 });
}

async function bridgeGithubMulti(route, dataFake, vaultFake) {
  const req = route.request();
  const method = req.method();
  const corsHeaders = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'access-control-allow-headers': '*',
    'access-control-expose-headers': 'ETag, Location, X-RateLimit-Limit, X-RateLimit-Remaining',
  };
  if (method === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: corsHeaders, body: '' });
    return;
  }
  const u = new URL(req.url());
  const post = req.postData() || '';
  const useVault =
    vaultFake &&
    (u.pathname === `/repos/${vaultFake.ownerRepo}` || u.pathname.startsWith(`/repos/${vaultFake.ownerRepo}/`) ||
      new RegExp('repositoryNameWithOwner"\\s*:\\s*"' + vaultFake.ownerRepo.replace('/', '\\/') + '"').test(post));
  const target = useVault ? vaultFake : dataFake;
  const fullHeaders = await req.allHeaders();
  const res = await target.fetch(req.url(), {
    method,
    headers: fullHeaders,
    body: req.postData() ?? undefined,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const headers = { ...corsHeaders };
  res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  await route.fulfill({ status: res.status, headers, body: buf });
}

async function runLibraryEditAndConflictFlow({ chromium, siteUrl, verifyRemoteWithLibraryTool }) {
  console.log('\n=== E2E Library edit + multi-device conflict resolution [Chromium] ===');
  const { fake, q1 } = makeSeedFakeWithRecords(2);
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    await page.route('https://api.github.com/**', (route) => bridgeGithubMulti(route, fake, null));

    await connectViaPat(page, siteUrl, fake);

    // 1. Edit Q1 title in library -> sync pushes updated Markdown.
    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '正式库' }).click();
    await page.getByTestId('library-list').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="library-list"]').getByRole('button', { name: /Q1|研究问题：多智能体协作/ }).first().click();
    await page.getByText('编辑正式库记录').waitFor({ timeout: 8000 });
    const titleInput = page.locator('label', { hasText: '标题' }).locator('input');
    await titleInput.fill('研究问题：本机编辑后标题');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.getByText('编辑正式库记录').waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});

    await page.getByRole('button', {name: '立即同步', exact: true}).click();
    await waitUntil(
      () => (fake.readFileAtHead('records/question/Q1.md') || '').includes('研究问题：本机编辑后标题'),
      20000,
      'edited Q1 title pushed to GitHub on request',
    );
    verifyRemoteWithLibraryTool(fake.filesAtHead());

    // Star Q1 -> remote starred true.
    await page.locator('[data-testid="library-list"] button[aria-label="加星标"]').first().click();
    await page.getByRole('button', {name: '立即同步', exact: true}).click();
    await waitUntil(
      () => (fake.readFileAtHead('records/question/Q1.md') || '').includes('starred: true'),
      20000,
      'star toggle pushed to GitHub',
    );

    // 2. Multi-device conflict: turn OFF auto-sync, edit Q1 title locally, external remote edit same field.
    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '设置' }).click();
    await page.getByText('设置与连接').waitFor({ timeout: 8000 });
    const autoBox = page.getByLabel(/启用自动同步/);
    await autoBox.click();
    assert.equal(await autoBox.isChecked(), false, 'auto-sync disabled');

    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '正式库' }).click();
    await page.getByTestId('library-list').waitFor({ timeout: 8000 });
    await page.locator('[data-testid="library-list"]').getByRole('button', { name: /研究问题：本机编辑后标题/ }).first().click();
    await page.getByText('编辑正式库记录').waitFor({ timeout: 8000 });
    await titleInput.fill('本机冲突标题');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.waitForTimeout(800);

    // Simulate external device commit modifying the SAME field title on GitHub.
    const remoteQ1 = {
      ...q1,
      title: '远端冲突标题',
      starred: true,
      body: '核心研究问题描述',
      updatedAt: new Date(Date.now() + 60000).toISOString(),
    };
    const remoteEntries = [remoteQ1];
    const remoteDesk = { version: 1, entries: remoteEntries, dismissed: [] };
    await fake.externalCommit({
      'records/question/Q1.md': formatRecord(remoteQ1),
      'data/desk.json': indexText(viewOf(remoteDesk)),
      'data/state.json': stateText(remoteDesk),
    }, 'external device title edit');

    // Manual sync pulls and detects field conflict -> banner + conflicts badge appear.
    await page.getByRole('button', { name: '立即同步', exact: true }).click();
    const banner = page.getByText(/处多设备改动冲突待裁决/);
    await banner.waitFor({ timeout: 20000 });
    await banner.click();
    await page.getByText('冲突审阅').waitFor({ timeout: 8000 });
    await page.getByText('本机冲突标题').waitFor({ timeout: 5000 });
    assert.ok(await page.getByText('远端冲突标题').isVisible(), 'both local and remote versions shown');

    // Mobile horizontal overflow check on conflicts view.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `conflicts mobile overflow: ${overflow}px`);

    // Resolve keeping local version -> conflict list clears -> manual sync pushes resolved title to GitHub.
    const beforeChoice = fake.head();
    await page.getByText(/裁决先保存在本机/).waitFor();
    await page.getByRole('button', { name: '采用本机版本', exact: true }).first().click();
    await page.getByText('当前没有待解决的冲突').waitFor({ timeout: 8000 });
    const pending = page.getByRole('button', { name: /^待同步\s*1$/ });
    await pending.waitFor({ timeout: 8000 });
    assert.equal(fake.head(), beforeChoice);
    await pending.click();
    await waitUntil(
      () => (fake.readFileAtHead('records/question/Q1.md') || '').includes('本机冲突标题'),
      20000,
      'resolved local choice pushed to GitHub',
    );
    assert.ok(!(fake.readFileAtHead('records/question/Q1.md') || '').includes('远端冲突标题'));
    verifyRemoteWithLibraryTool(fake.filesAtHead());

    assert.deepEqual(errors, [], 'no page errors in edit/conflict flow: ' + errors.join('; '));
    await context.close();
    console.log('E2E Library edit + conflict resolution PASSED');
  } finally {
    await browser.close();
  }
}

async function runExternalIntegrationsFlow({ chromium, siteUrl, verifyRemoteWithLibraryTool }) {
  console.log('\n=== E2E Zotero & Obsidian direct push [Chromium] ===');
  const { fake } = makeSeedFakeWithRecords(1);
  const vaultFake = createFakeGitHub({ ownerRepo: 'owner/vault', repoId: 777777, privateRepo: true, initialFiles: {} });

  const zState = {
    failAuth: false,
    nextKey: 1,
    collections: [
      { key: 'COLL0001', data: { name: 'RL Papers' } },
      { key: 'COLL0002', data: { name: 'Agents' } },
    ],
    items: [],
    requests: [],
  };

  const handleZotero = async (route) => {
    const req = route.request();
    const method = req.method();
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-allow-headers': '*',
      'access-control-expose-headers': 'Location, Backoff, Retry-After',
      'content-type': 'application/json',
    };
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers, body: '' });
      return;
    }
    const u = new URL(req.url());
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    const apiKeyHeader = req.headers()['zotero-api-key'] || '';
    zState.requests.push({ method, url: req.url(), apiKey: apiKeyHeader, body });
    if (zState.failAuth || apiKeyHeader !== 'zotero-key-1234567890abcdef') {
      await route.fulfill({ status: 401, headers, body: JSON.stringify({ message: 'Invalid API key' }) });
      return;
    }
    if (u.pathname.endsWith('/collections')) {
      await route.fulfill({ status: 200, headers, body: JSON.stringify(zState.collections) });
      return;
    }
    if (u.pathname.endsWith('/items') && method === 'GET') {
      const q = decodeURIComponent(u.searchParams.get('q') || '');
      const rows = zState.items.filter((it) => (it.data.extra || '').includes(q) || (it.data.DOI || '').toLowerCase() === q.toLowerCase() || (it.data.url || '') === q);
      await route.fulfill({ status: 200, headers, body: JSON.stringify(rows) });
      return;
    }
    const singleItemMatch = /\/items\/([A-Z0-9]{8})$/.exec(u.pathname);
    if (singleItemMatch && method === 'GET') {
      const found = zState.items.find((it) => it.key === singleItemMatch[1]);
      await route.fulfill({ status: found ? 200 : 404, headers, body: JSON.stringify(found ? { key: found.key, version: found.version, data: found.data } : { message: 'Not Found' }) });
      return;
    }
    if (singleItemMatch && method === 'PUT') {
      const found = zState.items.find((it) => it.key === singleItemMatch[1]);
      if (found) { found.data = body; found.version++; }
      await route.fulfill({ status: 200, headers, body: JSON.stringify({}) });
      return;
    }
    if (u.pathname.endsWith('/items') && method === 'POST') {
      const successful = {};
      for (let i = 0; i < body.length; i++) {
        const key = 'ZKEY' + String(zState.nextKey++).padStart(4, '0');
        zState.items.push({ key, version: 1, data: body[i] });
        successful[i] = { key };
      }
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ successful }) });
      return;
    }
    await route.fulfill({ status: 404, headers, body: JSON.stringify({ message: 'Unhandled zotero mock route ' + u.pathname }) });
  };

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

    await page.route('https://api.github.com/**', (route) => bridgeGithubMulti(route, fake, vaultFake));
    await page.route('https://api.zotero.org/**', handleZotero);

    await connectViaPat(page, siteUrl, fake);

    // Configure Zotero credentials via settings UI.
    await page.getByPlaceholder('12345678').fill('12345');
    await page.locator('input[placeholder="API Key"]').fill('zotero-key-1234567890abcdef');
    await page.getByRole('button', { name: '验证并保存 Zotero 配置' }).click();
    await page.getByText(/Zotero 连接成功（读取到 2 个收藏夹/).waitFor({ timeout: 10000 });

    // Select collection in dropdown and enable autoPush.
    const colSelect = page.locator('select').filter({ has: page.locator('option[value="COLL0001"]') });
    await colSelect.selectOption('COLL0001');
    await page.getByLabel('Zotero 推送方式').selectOption('immediate');

    // Configure Obsidian private vault (repoId auto-fetched from vaultFake) + dedicated vault token.
    await page.getByPlaceholder('your-name/obsidian-vault').fill('owner/vault');
    await page.getByPlaceholder('Research', { exact: true }).fill('VaultNotes');
    await page.getByPlaceholder('MyVault').fill('MyVaultE2E');
    await page.getByPlaceholder('可选', { exact: true }).fill('github_pat_vault_e2e_token_123');
    await page.getByRole('button', { name: /保存 Obsidian 配置/ }).click();
    await page.getByText('Obsidian 配置已保存。').waitFor({ timeout: 10000 });

    // Go inbox and accept first candidate -> autoPush pushes to Zotero with collection key.
    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '收件箱' }).click();
    await page.getByTestId('candidate-list').waitFor({ timeout: 10000 });
    await page.locator('[data-action="accept"]').first().click();

    await page.getByRole('button', { name: /^待同步\s/ }).waitFor();
    await page.getByRole('button', {name: '立即同步', exact: true}).click();
    await waitUntil(
      () => zState.requests.some((r) => r.method === 'POST' && r.url.endsWith('/items')),
      20000,
      'autoPush POST to Zotero items after accepting candidate',
    );
    const postItem = zState.requests.find((r) => r.method === 'POST' && r.url.endsWith('/items'));
    assert.equal(postItem.apiKey, 'zotero-key-1234567890abcdef');
    assert.ok(Array.isArray(postItem.body) && postItem.body[0].collections.includes('COLL0001'), 'Zotero payload targets selected collection COLL0001');

    // External notice for Zotero push and links mapping in library.
    await page.goto(siteUrl + '#library', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('library-list').waitFor({ timeout: 10000 });
    await waitUntil(async () => {
      const txt = await page.getByTestId('library-list').innerText();
      return txt.includes('已关联 Zotero') || txt.includes('Zotero');
    }, 10000, 'library Zotero push button rendered');

    // Push accepted record to Obsidian vault -> vault repo receives non-force commit with yanjian_id.
    await page.getByRole('button', { name: '推 Obsidian' }).first().click();
    await page.getByTestId('external-notice').getByText(/Obsidian 已创建/).waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: '打开笔记' }).waitFor({ timeout: 5000 });
    const vaultFiles = vaultFake.filesAtHead();
    const vaultNotePath = Object.keys(vaultFiles).find((p) => p.startsWith('VaultNotes/') && p.endsWith('.md'));
    assert.ok(vaultNotePath, 'note written inside configured vault directory VaultNotes/');
    assert.ok(vaultFiles[vaultNotePath].includes('yanjian_id:'), 'vault note carries yanjian_id ownership frontmatter');

    // In Zotero failure (401) push must NOT roll back Yanjian record and shows error notice.
    zState.failAuth = true;
    const beforeRows = await page.locator('[data-testid="library-list"] > li').count();
    await page.getByRole('button', { name: /推 Zotero|已关联 Zotero/ }).first().click();
    await page.getByTestId('external-notice').getByText(/Zotero：/).waitFor({ timeout: 15000 });
    const noticeText = await page.getByTestId('external-notice').innerText();
    assert.ok(/无效|权限不足|错误/.test(noticeText), 'Zotero error notice text shown: ' + noticeText);
    assert.equal(await page.locator('[data-testid="library-list"] > li').count(), beforeRows, 'Zotero push failure never removes Yanjian record');

    // Check mobile overflow on settings and library too.
    await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    await page.getByText('设置与连接').waitFor({ timeout: 8000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `settings mobile overflow: ${overflow}px`);

    verifyRemoteWithLibraryTool(fake.filesAtHead());
    assert.deepEqual(errors, [], 'no page errors in external integrations flow: ' + errors.join('; '));
    await context.close();
    console.log('E2E Zotero & Obsidian direct push PASSED');
  } finally {
    await browser.close();
  }
}

async function runDeepLinkPaginationAndOverflowFlow({ chromium, siteUrl }) {
  console.log('\n=== E2E deep link, pagination & narrow viewports [Chromium] ===');
  const { fake } = makeSeedFakeWithRecords(55);
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await page.route('https://api.github.com/**', (route) => bridgeGithubMulti(route, fake, null));
    await connectViaPat(page, siteUrl, fake);

    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '正式库' }).click();
    await page.getByTestId('library-list').waitFor({ timeout: 10000 });
    await waitUntil(async () => (await page.locator('[data-testid="library-list"] > li').count()) === 50, 15000, 'initial 50 windowed library items');
    await page.getByRole('button', { name: /加载更多/ }).click();
    await waitUntil(async () => (await page.locator('[data-testid="library-list"] > li').count()) === 55, 10000, 'load-more shows all 55 items');

    // Deep link #library?record=Q1 opens record editor directly on fresh load.
    await page.goto(siteUrl + '#library?record=Q1', { waitUntil: 'domcontentloaded' });
    await page.getByText('编辑正式库记录').waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: '关闭弹窗' }).click();
    await page.waitForFunction(() => window.location.hash === '#library', null, { timeout: 5000 });

    // Check 320px narrow phone viewport has no horizontal overflow on all tabs.
    await page.setViewportSize({ width: 320, height: 720 });
    for (const tab of ['#inbox', '#library', '#stats', '#conflicts', '#settings']) {
      await page.goto(siteUrl + tab, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(600);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `320px horizontal overflow on ${tab}: ${overflow}px`);
    }

    await context.close();
    console.log('E2E deep link, pagination & 320px overflow PASSED');
  } finally {
    await browser.close();
  }
}

async function runOfflineServiceWorkerFlow({ chromium, siteUrl }) {
  console.log('\n=== E2E offline Service Worker cold reload & tab switch [Chromium] ===');
  const browser = await chromium.launch({ headless: true });
  let context = null;
  try {
    context = await browser.newContext({
      viewport: { width: 390, height: 844 }, locale: 'zh-CN', serviceWorkers: 'allow',
    });
    const page = await context.newPage();
    await page.goto(siteUrl + '#inbox', { waitUntil: 'networkidle' });
    await page.getByTestId('inbox-stats').waitFor({ state: 'visible', timeout: 15000 });

    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
      }
    });

    // Visit all 5 tabs online under SW control so lazy chunks are cached by SW.
    for (const hash of ['#library', '#stats', '#conflicts', '#settings', '#inbox']) {
      await page.evaluate((h) => { window.location.hash = h; }, hash);
      await page.waitForTimeout(500);
    }
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('inbox-stats').waitFor({ state: 'visible', timeout: 15000 });

    // Disable network completely and cold-reload.
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('inbox-stats').waitFor({ state: 'visible', timeout: 15000 });

    // Switch tabs offline -> lazy workspaces served from SW asset cache.
    const nav = page.getByRole('navigation', { name: '移动端主导航' });
    await nav.getByRole('link', { name: '正式库' }).click();
    await page.getByRole('heading', { name: '正式库' }).waitFor({ timeout: 8000 });
    await nav.getByRole('link', { name: '设置' }).click();
    await page.getByText('设置与连接').waitFor({ timeout: 8000 });
    await nav.getByRole('link', { name: '冲突' }).click();
    await page.getByText('冲突审阅').waitFor({ timeout: 8000 });
    await nav.getByRole('link', { name: '统计' }).click();
    await page.getByTestId('stats-overview').waitFor({ timeout: 8000 });
    await nav.getByRole('link', { name: '收件箱' }).click();
    await page.getByTestId('inbox-stats').waitFor({ timeout: 8000 });

    await context.setOffline(false);
    await context.close();
    console.log('E2E offline SW reload + offline tab switching PASSED');
  } finally {
    if (context) await context.setOffline(false).catch(() => {});
    await browser.close();
  }
}

export async function runExtraJourneys({ chromium, siteUrl, verifyRemoteWithLibraryTool, only = [] }) {
  const want = (k) => !only.length || only.includes(k) || only.includes('journeys');
  if (want('edit-conflict')) await runLibraryEditAndConflictFlow({ chromium, siteUrl, verifyRemoteWithLibraryTool });
  if (want('external-push')) await runExternalIntegrationsFlow({ chromium, siteUrl, verifyRemoteWithLibraryTool });
  if (want('deeplink')) await runDeepLinkPaginationAndOverflowFlow({ chromium, siteUrl });
  if (want('offline')) await runOfflineServiceWorkerFlow({ chromium, siteUrl });
}
