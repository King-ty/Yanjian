import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeDataset, verifySample } from '../../scripts/benchmark-data.mjs';
import { parseWorkspaceFromFiles } from '../../lib/domain/workspace.ts';
import {
  compare,
  summarize,
  screenshotIndex,
  saveReport,
  median,
} from '../../scripts/benchmark-report.mjs';
import { installBrowsers } from '../../scripts/ci-browsers.mjs';

test('real benchmark includes links, nested replies, duplicate sources, months and Chinese text', async () => {
  const files = await makeDataset(80, 6);
  const { state, warnings } = parseWorkspaceFromFiles(files);
  assert.deepEqual(warnings, []);
  const summary = await verifySample(state, 80, 6);
  assert.equal(summary.candidates, 48);
  assert.ok(
    summary.links > 0 &&
      summary.months > 1 &&
      summary.duplicateSources > 1 &&
      summary.longNotes > 0 &&
      summary.depth >= 2,
  );
  for (const r of Object.values(state.records)) r.links = [];
  await assert.rejects(verifySample(state, 80, 6), /links/);
});

test('compare uses medians, flags extra downloads and timing changes, rejects mismatched sizes', () => {
  const data = (n, extra = 0, records = 5000) => [
    {
      sample: { records, candidates: 8000 },
      metrics: { elapsedMs: n, extraBlobPaths: extra, heapBytes: n * 100 },
    },
  ];
  assert.equal(median([1, 5, 2, 6]), 3.5);
  const a = summarize([data(5), data(500), data(6)]);
  const b = summarize([data(12, 1), data(13, 1), data(9, 1)]);
  assert.equal(a[0].metrics.elapsedMs, 6);
  const diff = compare(a, b);
  assert.ok(diff.some((x) => x.metric === 'extraBlobPaths' && x.status === 'failed'));
  assert.ok(diff.some((x) => x.metric === 'elapsedMs' && x.status === 'review'));
  assert.ok(compare(a, a).every((x) => x.status === 'ok'));
  assert.throws(() => compare(a, data(5, 0, 300)), /sample/);
  assert.throws(() => summarize([data(4), data(4, 0, 300)]), /sample/);
  assert.throws(() => median([]));
});
test('report keeps raw measurements, missing screenshots and failing test outcomes visible', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'yj-report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'shots'));
  const old = screenshotIndex(join(dir, 'shots'), ['a.png', 'b.png']);
  assert.equal(old[0].status, 'missing');
  writeFileSync(
    join(dir, 'shots', 'a.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xdp0AAAAASUVORK5CYII=',
      'base64',
    ),
  );
  writeFileSync(join(dir, 'shots', 'b.png'), 'not a picture');
  const screens = screenshotIndex(join(dir, 'shots'), ['a.png', 'b.png', 'c.png']);
  assert.deepEqual(
    screens.map((r) => r.status),
    ['ok', 'invalid', 'missing'],
  );
  const run = {
    sha: 'a'.repeat(40),
    raw: [[{ sample: { records: 2 }, metrics: { elapsedMs: 3 } }]],
  };
  const report = saveReport(dir, {
    base: run,
    candidate: run,
    screens,
    checks: { verify: 'failed' },
  });
  assert.equal(report.status, 'failed');
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).base.raw,
    run.raw,
  );
  const md = readFileSync(join(dir, 'report.md'), 'utf8');
  for (const s of ['failed', 'missing', 'invalid', run.sha, 'elapsedMs'])
    assert.ok(md.includes(s));
  assert.equal(
    saveReport(dir, { candidate: run, checks: { verify: 'failed' } }).status,
    'failed',
  );
  assert.equal(
    saveReport(dir, { candidate: run, checks: { verify: 'passed' } }).status,
    'passed',
  );
});
test('Playwright installer limits time and attempts, keeps permanent failures visible', async () => {
  let calls = 0;
  await installBrowsers({
    run: (opts) => {
      calls++;
      assert.ok(opts.timeout > 0 && opts.timeout <= 180000);
      return { status: calls === 2 ? 0 : 1 };
    },
    pause: async () => {},
  });
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(
    installBrowsers({
      run: () => {
        calls++;
        return { status: null, error: new Error('timeout') };
      },
      pause: async () => {},
    }),
    /failed/,
  );
  assert.equal(calls, 3);
});

test('CI waits for the Linux package manager to finish before retrying browser downloads', async () => {
  const { installSystemDependencies, browserArguments } =
    await import('../../scripts/ci-browsers.mjs');
  assert.equal(browserArguments.includes('--with-deps'), false);
  let attempts = 0;
  await installSystemDependencies({
    run: (args, opts) => {
      assert.deepEqual(args, ['install-deps', 'chromium', 'webkit']);
      assert.equal(opts.timeout, undefined);
      assert.equal(opts.killSignal, undefined);
      return { status: ++attempts === 2 ? 0 : 100 };
    },
    pause: async () => {},
  });
  assert.equal(attempts, 2);
  attempts = 0;
  await assert.rejects(
    installSystemDependencies({
      run: () => {
        attempts++;
        return { status: 100 };
      },
      pause: async () => {},
    }),
    /dependencies failed/,
  );
  assert.equal(attempts, 2);
});
