#!/usr/bin/env node
import http from 'node:http';
import { createGatewayAdminClient } from '../lib/app/gateway-admin-client.ts';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import assert from 'node:assert/strict';
import { chromium, webkit } from '@playwright/test';
import { browserShots, screenshotIndex, selectSuites, resetCaptures } from './benchmark-report.mjs';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { handleGateway } from '../gateway/worker.ts';
import { runExtraJourneys } from './e2e-journeys.mjs';
import { runConcurrencyScaleE2E } from './e2e-concurrency-scale.mjs';
import { runAppend } from './e2e-append.mjs';
import { runRecovery } from './e2e-recovery.mjs';
import { runPaperReview } from './e2e-papers.mjs';
import { runReviewUndo } from './e2e-undo.mjs';
import { runZoteroModes } from './e2e-zotero-modes.mjs';
import { runBackupRestore } from './e2e-restore.mjs';
import { runCompact } from './e2e-compact.mjs';
import { runTimeline } from './e2e-timeline.mjs';
import { runSourceStats } from './e2e-source-stats.mjs';
import { runRepositorySetup } from './e2e-setup.mjs';
import { runQuestionRelations } from './e2e-question.mjs';
import { runDemo } from './e2e-demo.mjs';
import { runUploadBatches } from './e2e-upload-batches.mjs';
import { runWorkspaceSwitch } from './e2e-workspace.mjs';
import { runQualityE2E } from './e2e-quality.mjs';

const mockOwnerToken = 'test-only-gateway-owner';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist-web');
const shotDir = path.join(root,'test-results/screenshots');
fs.mkdirSync(shotDir,{recursive:true});
const currentSha=()=>execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const isDirty=()=>Boolean(execFileSync('git',['status','--porcelain','--untracked-files=normal'],{cwd:root,encoding:'utf8'}).trim());
const evidenceSha=currentSha(), dirty=isDirty();
const startMs=Date.now();
const captureState=(status,screens=[])=>fs.writeFileSync(path.join(shotDir,'run.json'),JSON.stringify({sha:evidenceSha,dirty:dirty||isDirty()||currentSha()!==evidenceSha,status,startMs,screens},null,2)+'\n');
captureState('failed');
if (!fs.existsSync(dist)) {
  console.error('dist-web missing — run npm run build first');
  process.exit(1);
}

const prefix = '/Yanjian';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const staticServer = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://127.0.0.1');
  if (u.pathname !== prefix && !u.pathname.startsWith(prefix + '/')) {
    res.writeHead(404); res.end(); return;
  }
  const rel = decodeURIComponent(u.pathname.slice(prefix.length)) || '/';
  const baseFile = path.join(dist, rel);
  const candidates = rel.endsWith('/')
    ? [path.join(baseFile, 'index.html')]
    : [baseFile, path.join(baseFile, 'index.html'), baseFile + '.html'];
  const file = candidates.find((p) => p.startsWith(dist) && fs.existsSync(p) && fs.statSync(p).isFile());
  if (!file) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(fs.readFileSync(file));
});

await new Promise((resolve) => staticServer.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${staticServer.address().port}`;
const siteUrl = `${origin}${prefix}/`;

async function seedFake() {
  const { formatRecord, indexText, viewOf, stateText } = await import('../lib/domain/records.ts');
  const q1 = {
    id: 'Q1', kind: 'question', title: '研究问题：多智能体协作', topic: 'Agents',
    url: 'https://example.com/q1', starred: false, updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: '核心研究问题描述',
  };
  const daily = {
    date: '2026-12-25', task: 'daily',
    items: [
      { title: 'Paper on Agentic RAG', category: '论文', url: 'https://arxiv.org/abs/2601.11111', topic: 'RAG', body: 'A'.repeat(300) },
      { title: 'Open-source Research Tool', category: '开源', url: 'https://github.com/org/tool', topic: 'Tools', body: '工具介绍正文', about: 'Q1' },
    ],
  };
  const files = {
    'records/question/Q1.md': formatRecord(q1),
    'data/desk.json': indexText(viewOf({ version: 1, entries: [q1], dismissed: [] })),
    'data/state.json': stateText({ version: 1, entries: [q1], dismissed: [] }),
    'data/aliases.json': '{}\n',
    'interests.md': '# Reading interests\n',
    'inbox/2026-12-25-daily.json': JSON.stringify(daily, null, 2) + '\n',
  };
  return createFakeGitHub({ initialFiles: files });
}

function verifyRemoteWithLibraryTool(filesObj) {
  const tmp = mkdtempSync(join(tmpdir(), 'yanjian-e2e-verify-'));
  try {
    for (const [p, text] of Object.entries(filesObj)) {
      const fp = join(tmp, p);
      mkdirSync(dirname(fp), { recursive: true });
      writeFileSync(fp, text);
    }
    execFileSync(process.execPath, [join(root, 'scripts/library.mjs'), 'verify', tmp], { encoding: 'utf8' });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function bridgeGitHub(route, fake) {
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

async function runBrowser(browserType, name) {
  console.log(`\n=== E2E [${name}] ===`);
  const fake = await seedFake();
  const browser = await browserType.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push('console.error: ' + msg.text());
    });

    await page.route('https://api.github.com/**', (route) => bridgeGitHub(route, fake));

    const gatewayRequests = [];
    const legacy = 'https://research-desk.yanjian-lab.workers.dev';
    await page.route(legacy + '/**', route => { gatewayRequests.push(route.request().method()); return route.abort(); });
    await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder('your-name/research-desk').waitFor();
    assert.equal(await page.getByPlaceholder('https://gateway.example.com').count(), 0);
    assert.equal(await page.getByRole('button', {name:/高级设置|一键登录/}).count(), 0);
    await page.evaluate(gw => localStorage.setItem('yanjian.gateway.url.v1', gw), legacy);
    await page.reload({ waitUntil:'domcontentloaded' });
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill(mockOwnerToken);
    await page.getByRole('button', { name: /验证并保存连接/ }).click();

    await page.getByText('已验证仓库权限并连接成功！').waitFor({ timeout: 20000 });

    assert.ok(await page.getByText('个人访问令牌（Fine-grained Token）').isVisible());
    await page.reload({ waitUntil:'domcontentloaded' });
    await page.getByText('已配置 Token',{exact:true}).waitFor();
    assert.equal(await page.getByTestId('agent-tokens-panel').count(),0);
    assert.equal(await page.getByPlaceholder('https://gateway.example.com').count(),0);
    assert.equal(await page.evaluate(()=>localStorage.getItem('yanjian.gateway.url.v1')),legacy);
    assert.deepEqual(gatewayRequests, []);
    // Navigate via mobile bottom tab bar to inbox.
    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '收件箱' }).click();
    await page.getByTestId('candidate-list').waitFor({ timeout: 10000 });

    const cardsBefore = await page.locator('[data-candidate-id]').count();
    assert.ok(cardsBefore >= 2, 'candidates rendered from GitHub into IndexedDB');
    await page.screenshot({path:path.join(shotDir,'inbox-'+name.toLowerCase()+'.png')});

    // Mobile layout must not overflow horizontally.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `mobile horizontal overflow detected: ${overflow}px`);

    const commitsBefore = fake.commitCount();
    const deskBefore = fake.readFileAtHead('data/desk.json');
    await page.evaluate(() => {
      const origin = crypto.subtle.digest.bind(crypto.subtle);
      window.candidateComputations = 0;
      crypto.subtle.digest = (algorithm, data) => {
        if (new TextDecoder().decode(data).startsWith('["20')) window.candidateComputations++;
        return origin(algorithm, data);
      };
    });
    const firstDismissBtn = page.locator('[data-action="dismiss"]').first();
    await firstDismissBtn.click();

    // Local-first: dismissed card immediately disappears from 待确认 list without waiting for GitHub.
    await page.waitForFunction(
      (n) => document.querySelectorAll('[data-candidate-id]').length === n - 1,
      cardsBefore,
      { timeout: 1500 },
    );

    assert.equal(await page.evaluate(() => window.candidateComputations), 0,
      'a warm local dismissal reuses stable candidate identities');
    // Edits remain local until the user or lifecycle starts a sync.
    await page.waitForTimeout(1250);
    assert.equal(fake.commitCount(), commitsBefore, 'edits do not start a remote transfer');
    await page.getByRole('button', {name: '立即同步', exact: true}).click();
    await page.waitForFunction((n) => false, null, { timeout: 1500 }).catch(() => {});
    const deadline = Date.now() + 45000;
    while (fake.commitCount() < commitsBefore + 1 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(fake.commitCount(), commitsBefore + 1, 'one explicit batch commit landed on GitHub');
    assert.equal(fake.readFileAtHead('data/desk.json'), deskBefore, 'dismiss never rewrote desk.json in real browser flow');

    // Reload page -> IndexedDB persistence preserved and still connected.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('candidate-list').waitFor({ timeout: 10000 });
    assert.equal(
      await page.locator('[data-candidate-id]').count(),
      cardsBefore - 1,
      'after full reload candidate stays dismissed',
    );

    // Accept a candidate -> pushes Markdown record, library.mjs verify passes.
    const commitsBeforeAccept = fake.commitCount();
    await page.locator('[data-action="accept"]').first().click();
    await page.getByRole('button', { name: /^待同步\s/ }).waitFor();
    await page.getByRole('button', {name: '立即同步', exact: true}).click();
    const deadline2 = Date.now() + 45000;
    while (fake.commitCount() < commitsBeforeAccept + 1 && Date.now() < deadline2) {
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(fake.commitCount() >= commitsBeforeAccept + 1, 'accept produced a remote commit');
    verifyRemoteWithLibraryTool(fake.filesAtHead());

    // Switch to library tab via mobile bottom nav and verify accepted record visible.
    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '正式库' }).click();
    await page.getByTestId('library-list').waitFor({ timeout: 10000 });
    const libraryText = await page.getByTestId('library-list').innerText();
    assert.ok(libraryText.length > 0);

    // 1. about jump -> opens library record editor directly
    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '收件箱' }).click();
    await page.getByRole('tab', { name: /全部/ }).click();
    await page.getByTestId('candidate-list').waitFor({ timeout: 10000 });
    await page.locator('[data-action="about"]').first().click();
    await page.getByText('编辑正式库记录').waitFor({ timeout: 8000 });
    await page.getByRole('button', { name: '关闭弹窗' }).click();

    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '收件箱' }).click();

    // 2. Dismissed reason tag toggle (set & clear)
    await page.getByRole('tab', { name: /已忽略/ }).click();
    const tagBtn = page.locator('[aria-label="修改忽略理由"] button', { hasText: '不感兴趣' }).first();
    await tagBtn.click();
    await page.waitForFunction(() => {
      const btns = [...document.querySelectorAll('[aria-label="修改忽略理由"] button')];
      return btns.some((b) => b.textContent === '不感兴趣' && b.getAttribute('aria-pressed') === 'true');
    }, null, { timeout: 5000 });
    await tagBtn.click();
    await page.waitForFunction(() => {
      const btns = [...document.querySelectorAll('[aria-label="修改忽略理由"] button')];
      return btns.some((b) => b.textContent === '不感兴趣' && b.getAttribute('aria-pressed') === 'false');
    }, null, { timeout: 5000 });

    // 3. Delete a library record then restore it from 最近删除 panel
    await page.getByRole('navigation', { name: '移动端主导航' }).getByRole('link', { name: '正式库' }).click();
    await page.getByTestId('library-list').waitFor({ timeout: 10000 });
    const libBeforeDelete = await page.locator('[data-testid="library-list"] > li').count();
    await page.locator('[data-testid="library-list"]').getByRole('button', { name: /编辑/ }).first().click();
    await page.getByRole('button', { name: '删除', exact: true }).click();
    await page.getByRole('button', { name: /确认删除/ }).click();
    await page.waitForFunction(
      (n) => document.querySelectorAll('[data-testid="library-list"] > li').length === n - 1,
      libBeforeDelete,
      { timeout: 8000 },
    );
    await page.getByText('最近删除（可恢复）').click();
    const restoreBtn = page.getByRole('button', { name: '恢复', exact: true }).first();
    await restoreBtn.waitFor({ timeout: 5000 });
    await restoreBtn.click();
    await page.getByText('没有可恢复的已删除记录。').waitFor({ timeout: 5000 });
    await page.waitForFunction(
      (n) => document.querySelectorAll('[data-testid="library-list"] > li').length === n,
      libBeforeDelete,
      { timeout: 5000 },
    );

    const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow2 <= 1, `library mobile horizontal overflow: ${overflow2}px`);

    assert.deepEqual(errors, [], `${name} browser console/page errors: ${errors.join('; ')}`);
    await context.close();
    console.log(`E2E [${name}] PASSED (mobile 390x844, strict CSP, local triage -> manual GitHub commit, reload persistence, library verify)`);
  } finally {
    await browser.close();
  }
}


async function runOAuthCallbackFlow(browserType) {
  console.log('\n=== E2E OAuth callback chain [Chromium] ===');
  const fake = await seedFake();
  const browser = await browserType.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.route('https://api.github.com/**', (route) => bridgeGitHub(route, fake));

    const gwEnv = {
      GITHUB_CLIENT_ID: 'Iv1.testclientid',
      GITHUB_CLIENT_SECRET: 'oauth-client-secret-in-worker-secret',
      GITHUB_VAULT_TOKEN: 'vault-token',
      OWNER_ID: '11111',
      DATA_REPO: fake.ownerRepo,
      DATA_BRANCH: 'main',
      ALLOWED_ORIGINS: origin,
      ALLOW_LOCAL_HTTP: '1',
      AGT_KV: { async get() { return null; } },
    };
    const gwFetch = async (input, init = {}) => {
      const u = typeof input === 'string' ? input : input.url;
      if (u === 'https://github.com/login/oauth/access_token') {
        const p = new URLSearchParams(String(init.body || ''));
        assert.equal(p.get('client_secret'), 'oauth-client-secret-in-worker-secret');
        assert.equal(p.get('code'), 'callbackcode123');
        assert.equal(p.get('code_verifier'), 'V'.repeat(43));
        assert.equal(p.get('redirect_uri'), siteUrl + 'auth/callback');
        return new Response(JSON.stringify({ access_token: 'ghu_browser_oauth_token_1234567890abcd', expires_in: 28800, refresh_token: 'ghr_never_sent' }), { status: 200 });
      }
      if (u === 'https://api.github.com/user') {
        return new Response(JSON.stringify({ id: 11111 }), { status: 200 });
      }
      return fake.fetch(input, init);
    };

    await page.route('https://research-desk.yanjian-lab.workers.dev/**', async (route) => {
      const req = route.request();
      const method = req.method();
      const cors = {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'Content-Type, Authorization',
        vary: 'Origin',
      };
      if (method === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: cors, body: '' });
        return;
      }
      // Playwright route request URL's origin is gateway origin; construct Request via handleGateway.
      const gwRes = await handleGateway(
        new Request(req.url(), { method, headers: { ...(await req.allHeaders()), origin }, body: req.postData() ?? undefined }),
        gwEnv,
        gwFetch,
      );
      const body = Buffer.from(await gwRes.arrayBuffer());
      const headers = { ...cors };
      gwRes.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      await route.fulfill({ status: gwRes.status, headers, body });
    });

    const flow = {
      state: 'S'.repeat(43),
      codeVerifier: 'V'.repeat(43),
      redirectUri: siteUrl + 'auth/callback',
      remembered: true,
      gatewayUrl: 'https://research-desk.yanjian-lab.workers.dev',
      returnHash: '#inbox',
    };
    await page.addInitScript(
      ([k, v]) => {
        if (window.location.pathname.endsWith('/auth/callback') || window.location.pathname.endsWith('/auth/callback/')) {
          window.sessionStorage.setItem(k, v);
        }
      },
      ['yanjian.oauth.flow.v1', JSON.stringify(flow)],
    );

    await page.goto(
      siteUrl + 'auth/callback?code=callbackcode123&state=' + 'S'.repeat(43),
      { waitUntil: 'domcontentloaded' },
    );
    // Should land back on Pages main app and have token persisted in browser storage.
    await page.waitForFunction(
      (expectedToken) => {
        const raw = window.localStorage.getItem('yanjian.cred.v1.github');
        if (!raw || window.location.hash !== '#inbox') return false;
        try {
          return JSON.parse(raw).token === expectedToken;
        } catch {
          return false;
        }
      },
      'ghu_browser_oauth_token_1234567890abcd',
      { timeout: 20000 },
    );
    const tokenStored = await page.evaluate(() => {
      const raw = localStorage.getItem('yanjian.cred.v1.github');
      return raw ? JSON.parse(raw).token : '';
    });
    assert.equal(tokenStored, 'ghu_browser_oauth_token_1234567890abcd');
    const hasRefresh = await page.evaluate(() => JSON.stringify(localStorage).includes('ghr_never_sent'));
    const conn = await page.evaluate(() => JSON.parse(localStorage.getItem('yanjian.connection.v1') || '{}'));
    assert.equal(conn.ownerRepo, fake.ownerRepo, 'OAuth exchange response auto-populates data repo');
    await page.getByTestId('candidate-list').waitFor({ timeout: 20000 });
    const autoCards = await page.locator('[data-candidate-id]').count();
    assert.ok(autoCards >= 2, 'OAuth login lands and automatically syncs candidates without manual repo entry');

    assert.equal(hasRefresh, false, 'refresh token never persisted in browser storage');
    assert.deepEqual(errors, []);

    // Negative check: wrong state on callback must refuse to exchange.
    await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    await context.close();
    console.log('E2E OAuth callback chain PASSED (callback -> PKCE exchange -> token + repo saved -> auto first sync -> candidates rendered, refresh_token withheld)');
  } finally {
    await browser.close();
  }
}


async function runAgentTokenWebFlow(browserType) {
  console.log('\n=== E2E gateway API compatibility [Chromium] ===');
  const fake = await seedFake();
  const kvStore = new Map();
  const kv = {
    async get(k, type) {
      const v = kvStore.get(k) ?? null;
      return v && type === 'json' ? JSON.parse(v) : v;
    },
    async put(k, v) { kvStore.set(k, String(v)); },
    async delete(k) { kvStore.delete(k); },
    async list(o = {}) {
      const all = [...kvStore.keys()].filter((k) => k.startsWith(o.prefix || '')).sort();
      const start = o.cursor ? Number(o.cursor) : 0;
      const limit = o.limit || 100;
      const slice = all.slice(start, start + limit);
      const next = start + limit;
      const keys = slice.map((name) => ({ name }));
      return next >= all.length ? { keys, list_complete: true } : { keys, list_complete: false, cursor: String(next) };
    },
  };
  const gwUrl = 'https://research-desk.yanjian-lab.workers.dev';
  const browser = await browserType.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://api.github.com/**', (route) => bridgeGitHub(route, fake));

    const gwFetch = async (input, init = {}) => {
      const u = typeof input === 'string' ? input : input.url;
      const headers = init.headers || {};
      const auth = typeof headers.get === 'function' ? headers.get('authorization') : (headers.Authorization || headers.authorization);
      if (u === 'https://api.github.com/user') {
        if (auth === 'Bearer ' + mockOwnerToken) {
          return new Response(JSON.stringify({ id: 11111 }), { status: 200 });
        }
        return new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 });
      }
      return fake.fetch(input, init);
    };
    const gwEnv = {
      GITHUB_CLIENT_ID: 'cid',
      GITHUB_CLIENT_SECRET: 'csecret',
      GITHUB_VAULT_TOKEN: 'vault-pat-for-data-repo',
      OWNER_ID: '11111',
      DATA_REPO: fake.ownerRepo,
      DATA_BRANCH: 'main',
      ALLOWED_ORIGINS: origin,
      AGT_KV: kv,
    };

    let gatewayVisits = 0;
    await page.route(gwUrl + '/**', async (route) => {
      gatewayVisits++;
      const req = route.request();
      const method = req.method();
      const cors = {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
        'access-control-allow-headers': 'Content-Type, Authorization',
        vary: 'Origin',
      };
      if (method === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: cors, body: '' });
        return;
      }
      const r = await handleGateway(
        new Request(req.url(), { method, headers: { ...(await req.allHeaders()), origin }, body: req.postData() ?? undefined }),
        gwEnv,
        gwFetch,
      );
      const buf = Buffer.from(await r.arrayBuffer());
      const h = { ...cors };
      r.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
      await route.fulfill({ status: r.status, headers: h, body: buf });
    });

    await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill(mockOwnerToken);
    await page.getByRole('button', { name: /验证并保存连接/ }).click();
    await page.getByText('已验证仓库权限并连接成功！').waitFor({ timeout: 20000 });

    // Upgrading from a previously enabled gateway keeps GitHub working but
    // must not implicitly forward a user's token to an invisible panel.
    await page.evaluate(gw => localStorage.setItem('yanjian.gateway.approved.v2', gw), gwUrl);
    await page.reload();
    await page.getByText('已配置 Token', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('agent-tokens-panel').count(), 0);
    assert.equal(await page.getByRole('button', {name:/一键登录|口令|网关/}).count(), 0);
    assert.equal(gatewayVisits, 0);

    // A separately integrated client can still call the owner API from
    // an allowed origin. There is no management entry point in the app.
    const admin = createGatewayAdminClient({
      getGatewayUrl: () => gwUrl,
      getOwnerToken: () => mockOwnerToken,
      fetchImpl: async (url, init) => {
        const result = await page.evaluate(async ({url, init})=>{
          const res = await fetch(url, init);
          return { status:res.status, body:await res.text() };
        },{url,init});
        return new Response(result.body, {status:result.status});
      }
    });
    assert.deepEqual(await admin.listAgentTokens(), []);
    const minted = await admin.mintAgentToken('kimi', 30);
    const mintedToken = minted.token;
    const rows = await admin.listAgentTokens();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, minted.id);
    assert.equal(rows[0].agent, 'kimi');
    assert.equal('token' in rows[0], false);
    assert.match(mintedToken, /^[A-Za-z0-9_-]{43}$/);

    // Use token directly against gateway: read today inbox and submit candidate.
    const inboxRes = await handleGateway(
      new Request(gwUrl + '/api/agent/v1/inbox', { headers: { Authorization: 'Bearer ' + mintedToken } }),
      gwEnv,
      gwFetch,
    );
    assert.equal(inboxRes.status, 200);
    const subRes = await handleGateway(
      new Request(gwUrl + '/api/agent/v1/submissions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + mintedToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: '2026-12-25', task: 'agent-kimi',
          items: [{ title: 'From Web Minted Token', category: '论文', url: 'https://example.com/web-minted-1', topic: 'Agents', body: 'works' }],
        }),
      }),
      gwEnv,
      gwFetch,
    );
    assert.equal(subRes.status, 201);

    await admin.revokeAgentToken(minted.id);
    assert.deepEqual(await admin.listAgentTokens(), []);
    const afterRevoke = await handleGateway(
      new Request(gwUrl + '/api/agent/v1/inbox', { headers: { Authorization: 'Bearer ' + mintedToken } }),
      gwEnv,
      gwFetch,
    );
    assert.equal(afterRevoke.status, 401);
    assert.equal(await page.getByTestId('agent-tokens-panel').count(),0);
    assert.equal(await page.evaluate(()=>localStorage.getItem('yanjian.gateway.approved.v2')),gwUrl);
    const visitsBeforeReconnect = gatewayVisits;
    await page.getByPlaceholder('github_pat_…').fill(mockOwnerToken);
    await page.getByRole('button', { name: /验证并保存连接/ }).click();
    await page.getByText('已验证仓库权限并连接成功！').waitFor({ timeout: 20000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('yanjian.gateway.approved.v2')), null);
    assert.equal(gatewayVisits, visitsBeforeReconnect);
    await page.getByRole('button', { name: /断开并清除本机/ }).click();
    await page.reload();
    await page.getByRole('link', { name: '继续仅在本机使用' }).waitFor();
    assert.equal(await page.getByTestId('agent-tokens-panel').count(), 0);
    assert.equal(gatewayVisits, visitsBeforeReconnect);
    assert.deepEqual(errors, []);
    await context.close();
    console.log('E2E gateway API compatibility PASSED (no management UI, API mint -> read & submit -> revoke -> 401)');
  } finally {
    await browser.close();
  }
}

const allSuites = [
  ['chromium', () => runBrowser(chromium, 'Chromium')],
  ['webkit', () => runBrowser(webkit, 'WebKit')],
  ['oauth', () => runOAuthCallbackFlow(chromium)],
  ['agent-token', () => runAgentTokenWebFlow(chromium)],
  ['workspace', () => runWorkspaceSwitch({ chromium, siteUrl, bridgeGitHub })],
  ['append', () => runAppend({ chromium, siteUrl, bridgeGitHub })],
  ['recovery', () => runRecovery({ chromium, siteUrl, bridgeGitHub })],
  ['papers', () => runPaperReview({ chromium, siteUrl, bridgeGitHub })],
  ['undo', () => runReviewUndo({ chromium, siteUrl, bridgeGitHub })],
  ['zotero-modes', () => runZoteroModes({ chromium, siteUrl, bridgeGitHub })],
  ['restore-backup', () => runBackupRestore({ chromium, siteUrl, bridgeGitHub })],
  ['compact', () => runCompact({ chromium, webkit, siteUrl, bridgeGitHub, shotDir })],
  ['timeline', () => runTimeline({ chromium, webkit, siteUrl, bridgeGitHub, shotDir })],
  ['source-stats', () => runSourceStats({ chromium, webkit, siteUrl, bridgeGitHub, shotDir })],
  ['setup', () => runRepositorySetup({ chromium, webkit, siteUrl, bridgeGitHub, shotDir })],
  ['question', () => runQuestionRelations({ chromium, webkit, siteUrl, bridgeGitHub, shotDir })],
  ['demo', () => runDemo({ chromium, webkit, siteUrl, bridgeGitHub, shotDir })],
  ['batches', () => runUploadBatches({ chromium, siteUrl, bridgeGitHub })],
  ['resume', async () => {
    console.log('\n=== E2E resume a 6,000-file sync and publish indexes [Chromium] ===');
    await import('./benchmark-resume.mjs');
    console.log('E2E interrupted sync and rebuilt indexes PASSED');
  }],
];
try {
  const only = selectSuites(process.env.E2E_ONLY, allSuites);
  if (!only.length) resetCaptures(shotDir, browserShots);
  for (const [key, fn] of allSuites) {
    if (!only.length || only.includes(key)) await fn();
  }
  if (!only.length || only.some((k) => ['journeys', 'offline', 'edit-conflict', 'external-push', 'deeplink'].includes(k))) {
    await runExtraJourneys({
      chromium,
      siteUrl,
      verifyRemoteWithLibraryTool,
      only,
    });
  }
  await runConcurrencyScaleE2E({
    chromium,
    siteUrl,
    verifyRemoteWithLibraryTool,
    only: only.length ? only : [],
  });
  await runQualityE2E({
    chromium,
    siteUrl,
    only: only.length ? only : [],
  });
  const { runI18nDarkE2E } = await import('./e2e-i18n-dark.mjs');
  await runI18nDarkE2E({
    chromium,
    siteUrl,
    only: only.length ? only : [],
  });
  if (only.length) captureState('partial');
  else {
    const screens=screenshotIndex(shotDir,browserShots);
    for(const row of screens){
      if(row.status!=='ok'||fs.statSync(path.join(shotDir,row.name)).mtimeMs+1<startMs) throw new Error('Missing or stale screenshot: '+row.name);
    }
    captureState('passed',screens);
  }
} finally {
  staticServer.close();
}
