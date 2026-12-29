import assert from 'node:assert/strict';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import {
  formatRecord, indexText, viewOf, stateText, recordPath,
} from '../lib/domain/records.ts';

async function bridge(route, fake) {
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
  const fullHeaders = await req.allHeaders();
  const res = await fake.fetch(req.url(), {
    method, headers: fullHeaders, body: req.postData() ?? undefined,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const headers = { ...corsHeaders };
  res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  await route.fulfill({ status: res.status, headers, body: buf });
}

async function waitUntil(fn, timeoutMs = 30000, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error('Timed out waiting for ' + label);
    await new Promise((r) => setTimeout(r, 300));
  }
}

function seedMultiCandidateFake() {
  const q1 = {
    id: 'Q1', kind: 'question', title: 'Multi-tab Q1', topic: 'Agents',
    url: 'https://example.com/q1', starred: false, updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: 'q1 body',
  };
  const q2 = {
    id: 'Q2', kind: 'question', title: 'Multi-tab Q2', topic: 'Agents',
    url: 'https://example.com/q2', starred: false, updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: 'q2 body',
  };
  const desk = { version: 1, entries: [q1, q2], dismissed: [] };
  const r1 = {
    date: '2026-12-25', task: 'daily',
    items: [
      { title: 'Daily Paper A', category: '论文', url: 'https://arxiv.org/abs/2601.90001', topic: 'RL', body: 'a1' },
      { title: 'Daily Paper B', category: '论文', url: 'https://arxiv.org/abs/2601.90002', topic: 'RL', body: 'a2' },
      { title: 'Daily Paper C', category: '论文', url: 'https://arxiv.org/abs/2601.90003', topic: 'RL', body: 'a3' },
    ],
  };
  const r2 = {
    date: '2026-12-25', task: 'agent-radar',
    items: [
      { title: 'Agent Item D', category: '研究', url: 'https://example.com/d', topic: 'Tools', body: 'd' },
      { title: 'Agent Item E', category: '研究', url: 'https://example.com/e', topic: 'Tools', body: 'e' },
    ],
  };
  return createFakeGitHub({
    initialFiles: {
      'records/question/Q1.md': formatRecord(q1),
      'records/question/Q2.md': formatRecord(q2),
      'data/desk.json': indexText(viewOf(desk)),
      'data/state.json': stateText(desk),
      'data/aliases.json': '{}\n',
      'interests.md': '# Interests\n',
      'inbox/2026-12-25-daily.json': JSON.stringify(r1, null, 2) + '\n',
      'inbox/2026-12-25-agent-radar.json': JSON.stringify(r2, null, 2) + '\n',
    },
  });
}

function dismissedIdsOnRemote(fake) {
  const files = fake.filesAtHead();
  const out = new Set();
  for (const [p, text] of Object.entries(files)) {
    if (p.startsWith('data/decisions/') && p.endsWith('.json')) {
      try {
        const j = JSON.parse(text);
        for (const [cid, d] of Object.entries(j.items || {})) {
          if (d && d.status === 'dismissed') out.add(cid);
        }
      } catch {}
    }
  }
  return out;
}

export async function runTwoTabsFlow({ chromium, siteUrl, verifyRemoteWithLibraryTool }) {
  console.log('\n=== E2E two-tab same-context concurrency & BroadcastChannel sync [Chromium] ===');
  const fake = seedMultiCandidateFake();
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block',
    });
    await context.route('https://api.github.com/**', (route) => bridge(route, fake));
    const pageA = await context.newPage();
    const errorsA = [];
    const errorsB = [];
    pageA.on('pageerror', (e) => errorsA.push('A: ' + e.message));

    await pageA.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    await pageA.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await pageA.getByPlaceholder('github_pat_…').fill('github_pat_fake_e2e_token_1234567890');
    await pageA.getByRole('button', { name: /验证并保存连接/ }).click();
    await pageA.getByText('已验证仓库权限并连接成功！').waitFor({ timeout: 20000 });

    await pageA.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '收件箱' }).click();
    await pageA.getByTestId('candidate-list').waitFor({ timeout: 10000 });

    // Open Tab B in SAME context (shares localStorage, IndexedDB, BroadcastChannel, Web Locks).
    const pageB = await context.newPage();
    pageB.on('pageerror', (e) => errorsB.push('B: ' + e.message));
    await pageB.goto(siteUrl + '#inbox', { waitUntil: 'domcontentloaded' });
    await pageB.getByTestId('candidate-list').waitFor({ timeout: 15000 });
    await pageA.locator('[data-candidate-id]').first().waitFor();

    const initialCountB = await pageB.locator('[data-candidate-id]').count();
    assert.ok(initialCountB >= 4, 'tab B sees synced candidates via shared IndexedDB');

    // 1. Cross-tab BroadcastChannel live propagation: dismiss on A -> card disappears on B without touching B.
    const firstCardA = pageA.locator('[data-candidate-id]').first();
    const targetCid = await firstCardA.getAttribute('data-candidate-id');
    await firstCardA.locator('[data-action="dismiss"]').click();
    await pageA.waitForFunction((id) => !document.querySelector(`[data-candidate-id="${id}"]`), targetCid, { timeout: 3000 });
    // Tab B should react via cross-window events (BroadcastChannel -> IndexedDB reload)
    await pageB.waitForFunction((id) => !document.querySelector(`[data-candidate-id="${id}"]`), targetCid, { timeout: 10000 });
    console.log('  cross-tab live propagation OK (card dismissed in A disappeared in idle B)');

    // 2. Concurrent disjoint dismissals in both tabs simultaneously -> both persist on GitHub.
    await pageA.getByRole('button', {name: '立即同步', exact: true}).click();
    await waitUntil(() => dismissedIdsOnRemote(fake).has(targetCid), 25000, 'first dismissal synced to GitHub');
    const deskBefore = fake.readFileAtHead('data/desk.json');

    const pendingA = await pageA.locator('[data-candidate-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-candidate-id')));
    const pendingB = await pageB.locator('[data-candidate-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-candidate-id')));
    const shared = pendingA.filter((id) => pendingB.includes(id));
    assert.ok(shared.length >= 2, 'both tabs have >=2 common pending candidates to dismiss concurrently (got ' + shared.length + ')');
    const [cid1, cid2] = shared;

    await Promise.all([
      pageA.locator(`[data-candidate-id="${cid1}"] [data-action="dismiss"]`).click(),
      pageB.locator(`[data-candidate-id="${cid2}"] [data-action="dismiss"]`).click(),
    ]);

    await pageA.getByRole('button',{name:/^待同步\s*2$/}).waitFor();
    await pageA.getByRole('button', {name: '立即同步', exact: true}).click();
    await waitUntil(() => {
      const d = dismissedIdsOnRemote(fake);
      return d.has(cid1) && d.has(cid2);
    }, 35000, 'both concurrent tab dismissals persisted to GitHub remote');

    assert.equal(fake.readFileAtHead('data/desk.json'), deskBefore, 'concurrent tab dismissals never rewrite desk.json');
    verifyRemoteWithLibraryTool(fake.filesAtHead());

    // 3. Concurrent edits on DIFFERENT records in two tabs -> both remote Markdown files updated.
    for (const [p, recId, newTitle] of [[pageA, 'Q1', 'Edit from Tab A'], [pageB, 'Q2', 'Edit from Tab B']]) {
      await p.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '正式库' }).click();
      await p.getByTestId('library-list').waitFor({ timeout: 10000 });
      await p.locator(`[data-testid="library-list"]`).getByText('Multi-tab ' + recId, { exact: false }).first().click();
      await p.getByText('编辑正式库记录').waitFor({ timeout: 8000 });
    }
    const titleInputA = pageA.locator('label', { hasText: '标题' }).locator('input');
    const titleInputB = pageB.locator('label', { hasText: '标题' }).locator('input');
    await titleInputA.fill('Edit from Tab A');
    await titleInputB.fill('Edit from Tab B');
    await Promise.all([
      pageA.getByRole('button', { name: '保存', exact: true }).click(),
      pageB.getByRole('button', { name: '保存', exact: true }).click(),
    ]);

    await pageA.getByRole('button',{name:/^待同步\s*2$/}).waitFor();
    await pageA.getByRole('button', {name: '立即同步', exact: true}).click();
    await waitUntil(() => {
      const f1 = fake.readFileAtHead('records/question/Q1.md') || '';
      const f2 = fake.readFileAtHead('records/question/Q2.md') || '';
      return f1.includes('Edit from Tab A') && f2.includes('Edit from Tab B');
    }, 35000, 'both concurrent tab record edits land on remote GitHub');

    verifyRemoteWithLibraryTool(fake.filesAtHead());
    assert.deepEqual(errorsA, [], 'Tab A page errors: ' + errorsA.join('; '));
    assert.deepEqual(errorsB, [], 'Tab B page errors: ' + errorsB.join('; '));
    await context.close();
    console.log('E2E two-tab concurrency PASSED');
  } finally {
    await browser.close();
  }
}

function seedLargeFake(recordCount = 2000) {
  const entries = [];
  for (let i = 0; i < recordCount; i++) {
    const kind = ['question', 'paper', 'note', 'idea'][i % 4];
    entries.push({
      id: 'R' + String(i).padStart(5, '0'), kind,
      title: i === recordCount - 1 ? 'ScaleUniqueLastRecord' : `ScaleRec ${i} topic ${i % 10}`,
      topic: 'T' + (i % 10), url: `https://example.com/r/${i}`, starred: false,
      updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: 'scale body ' + i,
    });
  }
  const desk = { version: 1, entries, dismissed: [] };
  return createFakeGitHub({
    initialFiles: {
      ...Object.fromEntries(entries.map((r) => [recordPath(r), formatRecord(r)])),
      'data/desk.json': indexText(viewOf(desk)),
      'data/state.json': stateText(desk),
      'data/aliases.json': '{}\n',
      'interests.md': '# Interests\n',
    },
  });
}

export async function runLargeRepoFlow({ chromium, siteUrl }) {
  console.log('\n=== E2E large-repo windowed DOM rendering (2,000 records) [Chromium] ===');
  const fake = seedLargeFake(2000);
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://api.github.com/**', (route) => bridge(route, fake));

    const t0 = Date.now();
    await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_fake_e2e_token_1234567890');
    await page.getByRole('button', { name: /验证并保存连接/ }).click();
    await page.getByText('已验证仓库权限并连接成功！').waitFor({ timeout: 120000 });
    console.log('  initial sync + connect wall time:', ((Date.now() - t0) / 1000).toFixed(1) + 's');

    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '正式库' }).click();
    await page.getByTestId('library-list').waitFor({ timeout: 15000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="library-list"] > li').length === 50, null, { timeout: 10000 });

    // DOM must stay windowed (50 rows), never render all 2,000 nodes.
    assert.equal(await page.locator('[data-testid="library-list"] > li').count(), 50, 'windowed DOM renders exactly 50 <li> rows');
    assert.ok((await page.locator('body').innerText()).includes('共 2000 条'), 'header reports full 2,000 count while DOM windowed');

    await page.getByRole('button', { name: /加载更多/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="library-list"] > li').length === 100, null, { timeout: 8000 });
    assert.equal(await page.locator('[data-testid="library-list"] > li').count(), 100, 'load-more grows window to 100 (still bounded)');

    // Search filters locally on 2,000 records and resets window to small result.
    const search = page.getByLabel('搜索正式库');
    const ts = Date.now();
    await search.fill('ScaleUniqueLastRecord');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="library-list"] > li').length === 1, null, { timeout: 8000 });
    const filterMs = Date.now() - ts;
    assert.ok((await page.locator('[data-testid="library-list"]').innerText()).includes('ScaleUniqueLastRecord'));
    console.log('  2,000-record search filter UI update:', filterMs + 'ms');

    await search.fill('');
    // Returning to the previous filterKey restores its prior load-more window (100), never full 2,000.
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="library-list"] > li').length === 100, null, { timeout: 8000 });
    // Switching to a fresh filterKey resets window to pageSize 50.
    await page.getByRole('button', { name: '论文', exact: true }).click();
    await page.waitForFunction(() => {
      const rows = document.querySelectorAll('[data-testid="library-list"] > li');
      return rows.length === 50 && rows.length < 500;
    }, null, { timeout: 8000 });

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, 'no mobile horizontal overflow on large library');
    assert.deepEqual(errors, [], 'no page errors in large repo flow: ' + errors.join('; '));
    await context.close();
    console.log('E2E large-repo windowed rendering PASSED');
  } finally {
    await browser.close();
  }
}

export async function runConcurrencyScaleE2E({ chromium, siteUrl, verifyRemoteWithLibraryTool, only = [] }) {
  const want = (k) => !only.length || only.includes(k);
  if (want('two-tabs')) await runTwoTabsFlow({ chromium, siteUrl, verifyRemoteWithLibraryTool });
  if (want('large-repo')) await runLargeRepoFlow({ chromium, siteUrl });
}
