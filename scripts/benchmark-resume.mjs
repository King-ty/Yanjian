import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { makeDataset } from './benchmark-data.mjs';
import { formatRecord } from '../lib/domain/records.ts';
import { gitBlobSha } from '../lib/sync/git-sha.ts';

const before = Object.fromEntries(
  Object.entries(await makeDataset(5000, 1000)).filter(
    ([p]) => p.startsWith('inbox/') || p.startsWith('records/'),
  ),
);
const after = { ...before };
after['records/paper/R000001.md'] += '\nupdated before resume\n';
delete after['records/note/R000002.md'];
after['records/note/RECENT.md'] = formatRecord({
  id: 'RECENT',
  kind: 'note',
  title: 'Late arrival',
  url: '',
  body: 'recent',
  topic: 'Research',
  links: [],
  starred: false,
  updatedAt: '2026-12-25T00:00:00.000Z',
});
const files = { before, after };
const manifests = {};
for (const [key, rows] of Object.entries(files)) {
  assert.equal(Object.keys(rows).length, 6000);
  manifests[key] = JSON.stringify(
    await Promise.all(
      Object.entries(rows).map(async ([p, v]) => [p, await gitBlobSha(v)]),
    ),
  );
}
const js = (
  await build({
    entryPoints: ['scripts/resume-workload.mjs'],
    bundle: true,
    format: 'iife',
    globalName: 'workload',
    platform: 'browser',
    target: 'es2022',
    write: false,
  })
).outputFiles[0].text;
const server = createServer(async (req, res) => {
  const path = req.url.slice(1);
  const send = (type, body) => {
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Security-Policy': "default-src 'self'",
      'Cache-Control': 'no-store',
    });
    res.end(body);
  };
  if (path === 'app.js') return send('application/javascript', js);
  if (path === 'before' || path === 'after')
    return send('application/json', manifests[path]);
  if (path === 'batch/before' || path === 'batch/after') {
    try {
      let data = '';
      for await (const chunk of req) {
        data += chunk;
        if (data.length > 16000) throw Error('request too long');
      }
      const rows = files[path.slice(6)];
      const paths = JSON.parse(data);
      if (
        !Array.isArray(paths) ||
        paths.length > 20 ||
        !paths.every((p) => Object.hasOwn(rows, p))
      )
        throw Error('invalid batch');
      return send('application/json', JSON.stringify(paths.map((p) => [p, rows[p]])));
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
  }
  send(
    'text/html',
    '<!doctype html><html><body><script src="/app.js"></script></body></html>',
  );
});
await new Promise((yes, no) => server.once('error', no).listen(0, '127.0.0.1', yes));
const origin = 'http://127.0.0.1:' + server.address().port;
const profile = mkdtempSync(join(tmpdir(), 'yj-resume-'));
async function attempt(mode, resume) {
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    serviceWorkers: 'block',
  });
  try {
    const page = await context.newPage();
    await page.goto(origin);
    if (mode === 'exit' && !resume) {
      const untilClosed = page
        .evaluate(() => window.workload.run('exit', false))
        .catch(() => null);
      await page.waitForSelector('body[data-phase=durable]', {
        state: 'attached',
        timeout: 90000,
      });
      await context.close();
      await untilClosed;
      console.log(
        'Chromium exited while the next batch was pending after 4,800 verified files.',
      );
      return;
    }
    const r = await page.evaluate(
      ([m, b]) => window.workload.run(m, b),
      [mode, resume],
    );
    console.log(JSON.stringify(r));
    assert.equal(r.read, resume ? 6000 : 4800);
    assert.equal(r.requested, resume ? 1202 : 4800);
    assert.equal(r.cached, resume ? 0 : 4800);
    assert.equal(r.records, resume ? 5000 : 0);
    assert.equal(r.reports, resume ? 1000 : 0);
    assert.equal(r.commits, resume ? 1 : 0);
    assert.equal(r.discussionReports, r.reports);
    if (resume) assert.ok(r.indexParts > 1);
    else assert.equal(r.indexParts, 0);
    if (resume) {
      assert.equal(r.reused, 4798);
      assert.ok(r.changed && r.removed && r.added);
    }
  } finally {
    await context.close();
  }
}
try {
  for (const mode of ['offline', 'limit', 'exit']) {
    await attempt(mode, false);
    await attempt(mode, true);
  }
} finally {
  server.close();
  rmSync(profile, { recursive: true, force: true });
}
