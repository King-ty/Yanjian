// Synthetic browser clients share only their dedicated remote branch.
import { chromium, webkit, expect } from '@playwright/test';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { isolatedBranch } from './live-repo.mjs';

const site = 'https://yanjian.test';
export async function browserClient(run, opts = {}) {
  const engine = opts.webkit ? webkit : chromium;
  const browser = await engine.launch({ headless: true });
  const context = await browser.newContext({
    serviceWorkers: 'block',
    locale: 'zh-CN',
    viewport: opts.viewport || { width: 1180, height: 852 },
  });
  const errors = [];
  const methods = [];
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', () => errors.push('application'));
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    try {
      if (url.origin === site) {
        const file = url.pathname.replace(/^\/(?:Yanjian\/)?/, '') || 'index.html';
        if (!/^[\w.\/-]+$/.test(file) || file.includes('..') || file.startsWith('/'))
          return route.abort();
        const path = resolve('dist-web', file);
        if (!existsSync(path)) return route.fulfill({ status: 404 });
        return route.fulfill({ path });
      }
      const method = req.method();
      methods.push(method);
      const body = method === 'POST' ? req.postDataJSON() : undefined;
      const next = () => run.forward(url, method, body);
      const response = opts.intercept
        ? await opts.intercept({ url, method, body, next })
        : await next();
      const headers = {
        'access-control-allow-origin': site,
        'access-control-expose-headers':
          'retry-after,x-ratelimit-remaining,x-ratelimit-reset',
      };
      for (const k of [
        'content-type',
        'retry-after',
        'x-ratelimit-remaining',
        'x-ratelimit-reset',
      ]) {
        const value = response.headers.get(k);
        if (value !== null) headers[k] = value;
      }
      return await route.fulfill({
        status: response.status,
        headers,
        body: Buffer.from(await response.arrayBuffer()),
      });
    } catch {
      errors.push('network scope or transfer');
      return route.abort().catch(() => {});
    }
  });
  const nav = async (hash) =>
    page.evaluate((v) => {
      location.hash = v;
    }, hash);
  const test = (id) => page.getByTestId(id);
  async function login() {
    await page.goto(site + '/Yanjian/#settings');
    await page.locator('input[placeholder="your-name/research-desk"]').fill(run.repo);
    const github = page
      .locator('section')
      .filter({ has: page.locator('input[placeholder="your-name/research-desk"]') })
      .last();
    await github.locator('input[placeholder="main"]').fill(run.branch);
    // GitHub authentication is added in the guarded Node transport, never in page JS.
    await page.locator('input[placeholder^="github_pat_"]').fill('qa-local-only');
    await page.getByRole('button', { name: '验证并保存连接', exact: true }).click();
    await expect(test('setup-status')).toContainText('首次同步已完成', {
      timeout: opts.loginTimeout ?? 120000,
    });
    await expect(test('setup-status')).toContainText(run.branch);
    await page
      .locator('label')
      .filter({ hasText: '启用自动同步' })
      .locator('input')
      .uncheck();
  }
  async function checkCounts(pending, dismissed) {
    await nav('inbox');
    await expect(test('inbox-stats')).toHaveText(
      '待确认 ' + pending + ' · 已收录 0 · 已忽略 ' + dismissed,
      { timeout: 35000 },
    );
  }
  async function capture(file) {
    await page.evaluate(() => document.fonts.ready);
    const unsafe = await page.evaluate(
      (values) => {
        const text = document.body.innerText.toLowerCase();
        return values.some((s) => text.includes(s.toLowerCase()));
      },
      [run.repo, ...run.repo.split('/'), run.branch, 'qa-local-only'],
    );
    if (unsafe) throw Error('Unexpected private text');
    await page.screenshot({
      path: file,
      animations: 'disabled',
      mask: [page.locator('input[type="password"]')],
    });
  }
  async function sync() {
    await nav('settings');
    const prior = run.tip();
    await test('retry-or-sync').click();
    await expect.poll(() => run.tip() !== prior, { timeout: 90000 }).toBe(true);
    await expect(test('retry-or-sync')).toBeEnabled({ timeout: 30000 });
  }
  return {
    page,
    nav,
    test,
    login,
    capture,
    checkCounts,
    sync,
    methods,
    errors,
    close: () => browser.close(),
  };
}

export async function reviewRoundTrip(run, output) {
  const first = await browserClient(run);
  const ids = [];
  try {
    await first.login();
    await first.checkCounts(100, 0);
    const base = await run.head();
    for (let i = 0; i < 20; i++) {
      const card = first.page
        .locator('[data-candidate-id]:has([data-action=dismiss])')
        .first();
      ids.push(await card.getAttribute('data-candidate-id'));
      await card.locator('[data-action=dismiss]').click();
      await first.checkCounts(99 - i, i + 1);
    }
    await first.capture(join(output, 'pending.png'));
    if ((await run.head()) !== base || new Set(ids).size !== 20)
      throw Error('Manual boundary');
    await first.sync();
    const commit = await run.commit();
    if (
      commit.parents.length !== 1 ||
      commit.parents[0].sha !== base ||
      (await run.head()) !== commit.sha
    )
      throw Error('Batch acknowledgement');
    const { items } = JSON.parse(await run.read('data/decisions/2026-01.json'));
    if (
      Object.keys(items).length !== 20 ||
      !ids.every((id) => items[id]?.status === 'dismissed')
    )
      throw Error('Unexpected remote decisions');
    await first.nav('inbox');
    await first.page.reload();
    await first.checkCounts(80, 20);
    if (first.errors.length) throw Error('Unsuccessful browser request');
  } finally {
    await first.close();
  }
  const second = await browserClient(run, { webkit: true });
  try {
    const head = await run.head();
    await second.login();
    await second.checkCounts(80, 20);
    await second.capture(join(output, 'readback.png'));
    if (head !== (await run.head()) || second.errors.length)
      throw Error('Readback modified the remote');
    return { reviewed: ids.length, commits: 1, coldReadback: true };
  } finally {
    await second.close();
  }
}

export async function liveWeb() {
  process.umask(0o077);
  const version = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  const dir = join('test-results', 'qa-live', version, String(Date.now()));
  mkdirSync(dir, { recursive: true });
  const result = await isolatedBranch((run) => reviewRoundTrip(run, dir));
  const { readFileSync } = await import('node:fs');
  const evidence = ['pending.png', 'readback.png'].map((file) => ({
    file: basename(file),
    sha256: createHash('sha256')
      .update(readFileSync(join(dir, file)))
      .digest('hex'),
  }));
  writeFileSync(
    join(dir, 'receipt.json'),
    JSON.stringify({ version, ...result, evidence, cleanup: true }, null, 2),
  );
  console.log('Isolated round trip passed:', dir);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  liveWeb().catch((e) => {
    // Browser assertion errors may contain test-repository coordinates.
    console.error(
      'Live browser check failed.',
      (e.stack || '')
        .split('\n')
        .flatMap((line) =>
          [...line.matchAll(/live-(?:repo|browser)\.mjs:\d+:\d+/g)].map((m) => m[0]),
        )
        .join(' '),
    );
    process.exitCode = 1;
  });
