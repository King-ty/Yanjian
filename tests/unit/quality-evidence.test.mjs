import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { captureBatch, simulatorTargets } from '../../scripts/qa/native-evidence.mjs';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  existsSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeDataset, verifySample } from '../../scripts/benchmark-data.mjs';
import { parseWorkspaceFromFiles } from '../../lib/domain/workspace.ts';
import {
  compare,
  summarize,
  screenshotIndex,
  collectScreens,
  resetCaptures,
  selectSuites,
  saveReport,
  median,
  nativeShots,
} from '../../scripts/benchmark-report.mjs';
import { verificationSummary, verificationSteps } from '../../scripts/verification.mjs';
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

test('proof only includes the matching complete run, rejects replaced images and removes obsolete generated shots', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'yj-captures-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'shots'),
    names = ['a.png', 'b.png'],
    sha = 'a'.repeat(40);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xdp0AAAAASUVORK5CYII=',
    'base64',
  );
  for (const name of names) writeFileSync(join(dir, name), png);
  const screens = screenshotIndex(dir, names);
  const manifest = { sha, dirty: false, status: 'passed', screens };
  const stamp = (patch) =>
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ ...manifest, ...patch }));
  const collect = (kind = 'web') => {
    resetCaptures(out, names);
    return collectScreens(dir, names, out, sha, kind).map((s) => s.status);
  };
  stamp({});
  assert.deepEqual(collect(), ['ok', 'ok']);
  assert.deepEqual(readFileSync(join(out, 'a.png')), png);
  writeFileSync(join(out, 'keep.txt'), 'unrelated');
  for (const patch of [
    { dirty: true },
    { status: 'partial' },
    { status: 'failed' },
    { sha: 'b'.repeat(40) },
    { screens: null },
    { screens: [] },
  ]) {
    stamp(patch);
    assert.deepEqual(collect(), ['unverified', 'unverified']);
    assert.equal(existsSync(join(out, 'a.png')), false);
  }
  stamp({ screens: undefined });
  assert.deepEqual(collect('native'), ['ok', 'ok']);
  resetCaptures(out, names);
  assert.ok(collectScreens(dir, names, out, sha, 'native').every((row) => row.legacy));
  stamp({});
  resetCaptures(out, names);
  assert.ok(collectScreens(dir, names, out, sha, 'native').every((row) => !row.legacy));
  stamp({});
  const changed = Buffer.from(png);
  changed[39] ^= 1;
  writeFileSync(join(dir, 'a.png'), changed);
  assert.deepEqual(collect(), ['changed', 'unverified']);
  assert.equal(existsSync(join(out, 'a.png')), false);
  assert.equal(existsSync(join(out, 'b.png')), false);
  assert.equal(readFileSync(join(out, 'keep.txt'), 'utf8'), 'unrelated');
  writeFileSync(join(dir, 'a.png'), png);
  rmSync(join(dir, 'b.png'));
  assert.deepEqual(collect(), ['unverified', 'missing']);
  writeFileSync(join(dir, 'run.json'), '{');
  assert.deepEqual(collect(), ['unverified', 'missing']);
  assert.throws(() => resetCaptures(out, ['../b.png']), /Invalid screenshot/);
});
test('partial browser runs must name an actual suite, full runs keep the whole matrix', () => {
  const main = [
    ['chromium', () => {}],
    ['demo', () => {}],
  ];
  assert.deepEqual(selectSuites('', main), []);
  assert.deepEqual(selectSuites(' demo, journeys,large-repo, i18n-dark ', main), [
    'demo',
    'journeys',
    'large-repo',
    'i18n-dark',
  ]);
  assert.throws(() => selectSuites('chromium,dmeo', main), /Unknown E2E_ONLY/);
});
test('a failed or inconsistent baseline still replaces the previous report with a failure and raw measurements', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'yj-incomplete-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = {
    sha: 'a'.repeat(40),
    raw: [[{ sample: { records: 50 }, metrics: { elapsedMs: 5 } }]],
  };
  const save = (raw) => saveReport(dir, { base: { ...run, raw }, candidate: run });
  assert.equal(save(run.raw).status, 'passed');
  for (const raw of [
    [],
    [[{ sample: { records: 51 }, metrics: { elapsedMs: 5 } }]],
    [...run.raw, ...run.raw],
  ]) {
    const failed = save(raw);
    assert.equal(failed.status, 'failed');
    assert.deepEqual(failed.base.raw, raw);
    assert.match(readFileSync(join(dir, 'report.md'), 'utf8'), /verification · failed/);
    assert.equal(
      JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).status,
      'failed',
    );
  }
});

test('full verification receipts distinguish skipped, failed, missing and stale steps, and never publish logs', () => {
  const sha = 'f'.repeat(40);
  const receipt = {
    sha,
    dirty: false,
    results: Object.fromEntries(verificationSteps.map((s) => [s, 'passed'])),
    tests: { pass: 12, fail: 0, skipped: 1, detail: 'private text' },
    coverage: { hitLines: 995, totalLines: 1000, hitFuncs: 96, totalFuncs: 100 },
    log: 'private text',
  };
  const valid = verificationSummary(receipt, sha);
  assert.equal(valid.status, 'passed');
  assert.deepEqual(valid.tests, { pass: 12, fail: 0, skipped: 1 });
  assert.equal(valid.coverage.hitFuncs, 96);
  assert.ok(!JSON.stringify(valid).includes('private text'));
  assert.equal(verificationSummary({ ...receipt, dirty: true }, sha).status, 'not-run');
  assert.equal(verificationSummary(receipt, 'a'.repeat(40)).status, 'not-run');
  assert.equal(verificationSummary({}, sha, 'success').status, 'failed');
  assert.equal(verificationSummary(receipt, sha, 'failure').status, 'failed');
  assert.equal(verificationSummary(undefined, sha).status, 'not-run');
  for (const bad of [
    { tests: { pass: 1, fail: 1, skipped: 0 } },
    { tests: null },
    { coverage: { ...receipt.coverage, hitLines: 994 } },
    { coverage: { ...receipt.coverage, hitFuncs: 95 } },
    { coverage: { ...receipt.coverage, totalFuncs: 0 } },
    { results: { lint: 'failed' } },
    { results: { lint: 'passed' } },
    { results: { ...receipt.results, check: 'not-run' } },
  ])
    assert.equal(verificationSummary({ ...receipt, ...bad }, sha).status, 'failed');
  const failedTests = verificationSummary(
    {
      sha,
      dirty: false,
      results: { 'test:coverage': 'failed' },
      tests: { pass: 4, fail: 1, skipped: 0 },
    },
    sha,
  );
  assert.equal(failedTests.status, 'failed');
  assert.equal(failedTests.tests.fail, 1);
  assert.equal(failedTests.coverage, undefined);
  const fail = verificationSummary(
    { sha, dirty: false, results: { lint: 'failed' } },
    sha,
  );
  assert.equal(fail.results.lint, 'failed');
  assert.equal(fail.results.build, 'not-run');
});

test('simulator captures require explicit local targets and a clean verified build before using any SDK', (t) => {
  const env = {
    QA_ANDROID_SERIAL: 'emulator-5554',
    QA_IOS_UDID: randomUUID(),
    YANJIAN_HM_SIM_TARGET: '127.0.0.1:15555',
  };
  const root = mkdtempSync(join(tmpdir(), 'yj-native-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sha = 'a'.repeat(40),
    state = () => ({ sha, dirty: false });
  const receipt = {
    ...state(),
    results: Object.fromEntries(verificationSteps.map((s) => [s, 'passed'])),
    tests: { pass: 6, fail: 0, skipped: 0 },
    coverage: { hitLines: 100, totalLines: 100, hitFuncs: 10, totalFuncs: 10 },
  };
  let calls = 0;
  const grab = ({ android, ios, harmony }, dir) => {
    calls++;
    assert.deepEqual([android, ios, harmony], Object.values(env));
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xdp0AAAAASUVORK5CYII=',
      'base64',
    );
    for (const n of nativeShots) writeFileSync(join(dir, n), png);
  };
  const opts = { env, root, receipt, state, grab };
  for (const patch of [
    { QA_ANDROID_SERIAL: 'physical' },
    { QA_ANDROID_SERIAL: 'emulator-70000' },
    { QA_IOS_UDID: 'booted' },
    { QA_IOS_UDID: '' },
    { YANJIAN_HM_SIM_TARGET: '192.0.2.1:15555' },
    { YANJIAN_HM_SIM_TARGET: '127.0.0.1:70000' },
  ])
    assert.throws(
      () => captureBatch({ ...opts, env: { ...env, ...patch } }),
      /dedicated simulators/,
    );
  assert.throws(() => simulatorTargets({}), /dedicated simulators/);
  for (const patch of [
    { receipt: undefined },
    { receipt: { ...receipt, sha: 'old' } },
    { state: () => ({ sha, dirty: true }) },
  ])
    assert.throws(() => captureBatch({ ...opts, ...patch }), /Verify/);
  assert.equal(calls, 0);
  let failed;
  const saveDir = (_, dir) => {
    failed = dir;
  };
  assert.throws(() => captureBatch({ ...opts, grab: saveDir }), /Incomplete/);
  const manifest = (dir) => JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
  assert.equal(manifest(failed).status, 'failed');
  assert.throws(
    () =>
      captureBatch({
        ...opts,
        grab: () => {
          throw Error('private SDK output');
        },
      }),
    (e) => /Capture failed/.test(e.message) && !e.message.includes('private'),
  );
  let observations = 0;
  assert.throws(
    () => captureBatch({ ...opts, state: () => ({ sha, dirty: ++observations > 1 }) }),
    /checkout changed/,
  );
  const first = captureBatch(opts),
    second = captureBatch(opts);
  assert.notEqual(first, second);
  assert.equal(manifest(first).status, 'passed');
  assert.equal(manifest(first).screens.length, 3);
  assert.ok(!JSON.stringify(manifest(first)).includes(env.QA_IOS_UDID));
  const out = join(root, 'evidence');
  resetCaptures(out, nativeShots);
  assert.ok(
    collectScreens(first, nativeShots, out, sha, 'native').every(
      (s) => s.status === 'ok' && !s.legacy,
    ),
  );
});
