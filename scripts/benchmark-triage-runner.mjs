import { createServer } from 'node:http';
import { chromium, webkit } from '@playwright/test';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { transactions } from './benchmark-transactions.mjs';
import { profile } from './benchmark-triage.mjs';

const tx = process.argv.includes('--transactions');
const quick = process.argv.includes('--quick');
const sizes = tx ? (quick ? [200] : [5000]) : quick ? [800] : [41, 800, 1600, 8000];
const results = [];
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const trials = process.argv.includes('--quick') ? 1 : 3;
async function measure(browser, fn) {
  for (const count of sizes)
    for (let i = 0; i < trials; i++) {
      const r = await fn(count);
      results.push({ browser, ...r });
      console.log(JSON.stringify({ browser, ...r }));
    }
}
await measure('node', (n) => (tx ? transactions(n) : profile(n)));
if (!process.argv.includes('--memory-only')) {
  const js = (
    await build({
      entryPoints: [
        tx ? 'scripts/benchmark-transactions.mjs' : 'scripts/benchmark-triage.mjs',
      ],
      bundle: true,
      format: 'iife',
      globalName: 'workload',
      platform: 'browser',
      target: 'es2022',
      write: false,
    })
  ).outputFiles[0].text;
  const server = createServer((req, res) => {
    if (req.url === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      return res.end(js);
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none';script-src 'self'",
    });
    res.end('<!doctype html><html><body><script src="/app.js"></script></body></html>');
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  try {
    for (const b of [chromium, webkit]) {
      const browser = await b.launch();
      try {
        await measure(b.name(), async (count) => {
          const page = await browser.newPage({ serviceWorkers: 'block' });
          try {
            page.on('pageerror', (e) => console.error(b.name(), e.message));
            await page.goto('http://127.0.0.1:' + server.address().port + '/');
            return await page.evaluate(
              (n) =>
                window.workload.transactions
                  ? window.workload.transactions(n, 'indexeddb')
                  : window.workload.profile(n, 3, 'indexeddb'),
              count,
            );
          } finally {
            await page.close();
          }
        });
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.close();
  }
}
mkdirSync('test-results/triage', { recursive: true });
writeFileSync(
  'test-results/triage/' + sha + (tx ? '-transactions' : '') + '.json',
  JSON.stringify({ sha, node: process.version, results }, null, 2) + '\n',
);
if (!process.argv.includes('--baseline'))
  for (const r of results) {
    if (tx) {
      assert.equal(r.copies, 1);
      assert.equal(r.batchCopies, 1);
      assert.equal(r.baseReadsBeforeSync, 0);
      if (r.device !== 'memory') {
        assert.equal(r.baseReads, 1);
        assert.equal(r.writes, r.changes);
        assert.equal(r.unrelated, 0);
      }
      continue;
    }
    assert.equal(r.coldDigests, r.candidates);
    for (const op of r.operations) {
      assert.equal(op.hashes, 0);
      assert.equal(op.refreshes, 1);
    }
  }
