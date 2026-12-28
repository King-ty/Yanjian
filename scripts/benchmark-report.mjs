import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  unlinkSync,
  existsSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  lstatSync,
} from 'node:fs';
import { join } from 'node:path';
import { arch, platform, release } from 'node:os';

export function median(values) {
  assert.ok(values.length && values.every(Number.isFinite), 'Invalid metric samples');
  const sorted = values.slice().sort((a, b) => a - b);
  return (
    (sorted[Math.floor((sorted.length - 1) / 2)] +
      sorted[Math.floor(sorted.length / 2)]) /
    2
  );
}
function sameShape(a, b) {
  assert.deepEqual(
    a.map((x) => x.sample),
    b.map((x) => x.sample),
    'Mismatched sample sizes or fixture revisions',
  );
  a.forEach(({ metrics }, i) =>
    assert.deepEqual(
      Object.keys(metrics).sort(),
      Object.keys(b[i].metrics).sort(),
      'Mismatched metrics',
    ),
  );
}
export function summarize(raw) {
  assert.ok(raw.length && raw[0].length, 'Empty benchmark');
  for (const run of raw) sameShape(raw[0], run);
  return raw[0].map(({ sample, metrics }, i) => ({
    sample,
    metrics: Object.fromEntries(
      Object.keys(metrics).map((k) => [k, median(raw.map((r) => r[i].metrics[k]))]),
    ),
  }));
}
const counts = new Set([
  'extraBlobPaths',
  'pushedFiles',
  'initialRequests',
  'unchangedRequests',
  'unchangedWrites',
  'incrementalRequests',
  'treeCalls',
]);
export function compare(a, b) {
  sameShape(a, b);
  const rows = [];
  a.forEach(({ sample, metrics }, i) => {
    for (const [metric, base] of Object.entries(metrics)) {
      const candidate = b[i].metrics[metric],
        delta = candidate - base;
      let status = 'ok';
      if (counts.has(metric) && delta > 0) status = 'failed';
      else if (
        !counts.has(metric) &&
        delta >
          Math.max(Math.abs(base) * 0.25, metric.endsWith('Bytes') ? 1024 * 1024 : 1)
      )
        status = 'review';
      rows.push({ records: sample.records, metric, base, candidate, delta, status });
    }
  });
  return rows;
}

export const browserShots = [
  'inbox-chromium.png',
  'inbox-webkit.png',
  'demo-320.png',
  'demo-390.png',
  'demo-1280.png',
  'demo-library-1280.png',
  'question-320.png',
  'question-390.png',
  'question-1280.png',
  'setup-retry-320.png',
  'setup-retry-390.png',
  'setup-retry-1280.png',
  'source-stats-320.png',
  'source-stats-390.png',
  'source-stats-1280.png',
  'timeline-320.png',
  'timeline-390.png',
  'timeline-1280.png',
  'compact-320-en.png',
  'compact-390-zh.png',
  'compact-320-en-undo.png',
  'compact-390-zh-undo.png',
  'a11y-settings-mobile.png',
  'layout-narrow-320-settings.png',
  'layout-mobile-390-settings.png',
  'layout-desktop-1280-settings.png',
  'dialog-long-content-mobile.png',
  'i18n-dark-en-settings-390.png',
];
export const nativeShots = ['android.png', 'ios.png', 'harmony.png'];
function screenshotName(name) {
  if (!/^[a-z0-9-]+\.png$/.test(name)) throw Error('Invalid screenshot name');
}
const fingerprint = (data) => createHash('sha256').update(data).digest('hex');

export function screenshotIndex(dir, names) {
  return names.map((name) => {
    screenshotName(name);
    const path = join(dir, name);
    if (!existsSync(path)) return { name, status: 'missing' };
    const file = lstatSync(path);
    if (!file.isFile() || file.size < 45 || file.size > 20 * 1024 * 1024)
      return { name, status: 'invalid' };
    const data = readFileSync(path);
    const valid =
      data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      data.toString('ascii', 12, 16) === 'IHDR' &&
      data.readUInt32BE(16) > 0 &&
      data.readUInt32BE(20) > 0 &&
      data.toString('ascii', data.length - 8, data.length - 4) === 'IEND';
    return valid
      ? {
          name,
          status: 'ok',
          width: data.readUInt32BE(16),
          height: data.readUInt32BE(20),
          bytes: data.length,
          sha256: fingerprint(data),
        }
      : { name, status: 'invalid' };
  });
}
// Only replace known generated artifacts. Never remove a user-supplied directory.
export function resetCaptures(dir, names) {
  mkdirSync(dir, { recursive: true });
  if (!lstatSync(dir).isDirectory()) throw Error('Expected a screenshot directory');
  for (const name of names) {
    screenshotName(name);
    const path = join(dir, name);
    if (lstatSync(path, { throwIfNoEntry: false })) unlinkSync(path);
  }
}

export function collectScreens(source, names, out, sha, kind) {
  let stamp;
  const manifest = join(source, 'run.json');
  try {
    const info = lstatSync(manifest);
    if (info.isFile() && info.size <= 1024 * 1024)
      stamp = JSON.parse(readFileSync(manifest, 'utf8'));
  } catch {
    /* Missing and malformed receipts both invalidate the run. */
  }
  const rows = screenshotIndex(source, names);
  const expected = stamp?.screens;
  // Earlier simulator receipts contain only the build identity. Check hashes
  // whenever present. Full browser runs always have a content manifest.
  const plainNative = kind === 'native' && expected === undefined;
  const verified =
    stamp?.sha === sha &&
    stamp.dirty === false &&
    stamp.status === 'passed' &&
    (plainNative || (Array.isArray(expected) && expected.length === rows.length));
  if (verified && !plainNative) {
    for (const row of rows) {
      if (row.status !== 'ok') continue;
      const entry = expected.find((s) => s?.name === row.name);
      if (entry?.status !== 'ok' || entry.sha256 !== row.sha256) row.status = 'changed';
    }
  }
  if (!verified || rows.some((r) => r.status !== 'ok')) {
    for (const row of rows) if (row.status === 'ok') row.status = 'unverified';
    return rows;
  }
  for (const row of rows) {
    if (plainNative) row.legacy = true;
    const data = readFileSync(join(source, row.name));
    if (fingerprint(data) !== row.sha256)
      throw Error('Screenshot changed while collecting evidence');
    writeFileSync(join(out, row.name), data, { flag: 'wx' });
  }
  return rows;
}

export function selectSuites(value, primary) {
  const only = (value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const supported = new Set([
    ...primary.map(([key]) => key),
    'journeys',
    'offline',
    'edit-conflict',
    'external-push',
    'deeplink',
    'two-tabs',
    'large-repo',
    'a11y-keyboard',
    'visual-layout',
    'i18n-dark',
  ]);
  if (only.some((key) => !supported.has(key)))
    throw Error('Unknown E2E_ONLY selection. See docs/testing.md.');
  return only;
}

const formatNumber = (n) => Number(n.toFixed(2)).toString();

export function saveReport(
  dir,
  { base = null, candidate, screens = [], checks = {}, error = '', verification },
) {
  mkdirSync(dir, { recursive: true });
  let baseline = [],
    results = [],
    rows = [];
  try {
    if (candidate.raw.length) results = summarize(candidate.raw);
    if (base) {
      if (base.raw.length) baseline = summarize(base.raw);
      if (!baseline.length || base.raw.length !== candidate.raw.length)
        throw Error('Incomplete comparison');
      rows = compare(baseline, results);
    }
  } catch {
    // Preserve evidence after an interrupted pair or incompatible workloads.
    error ||= 'Incomplete or inconsistent benchmark samples';
  }
  const failed =
    Boolean(error) ||
    results.length === 0 ||
    screens.some((s) => s.status !== 'ok') ||
    Object.values(checks).some((v) => v === 'failed') ||
    rows.some((r) => r.status === 'failed');
  const status = failed
    ? 'failed'
    : rows.some((r) => r.status === 'review')
      ? 'review'
      : 'passed';
  const environment = {
    node: process.version,
    os: platform(),
    release: release(),
    arch: arch(),
  };
  const report = {
    status,
    environment,
    at: new Date().toISOString(),
    checks,
    verification,
    base,
    candidate,
    baseline,
    results,
    rows,
    screens,
    error,
  };
  const { tests, coverage } = verification ?? {};
  const body = [
    '# Yanjian verification · ' + status,
    '',
    '- Base `' + (base?.sha || 'not selected') + '`',
    '- Candidate `' + candidate.sha + '`',
    '- ' + Object.values(environment).join(' · ') + ' · ' + report.at,
    '- Samples · base ' +
      (base?.raw.length ?? 0) +
      ' · candidate ' +
      candidate.raw.length,
    ...Object.entries(checks).map(([k, v]) => '- ' + k + ' · ' + v),
    ...(tests
      ? [
          '- Node tests · ' +
            tests.pass +
            ' passed · ' +
            tests.fail +
            ' failed · ' +
            tests.skipped +
            ' skipped',
        ]
      : []),
    ...(coverage
      ? [
          '- Coverage · lines ' +
            coverage.hitLines +
            '/' +
            coverage.totalLines +
            ' · functions ' +
            coverage.hitFuncs +
            '/' +
            coverage.totalFuncs,
        ]
      : []),
    ...(error ? ['', 'Failure · ' + error] : []),
    ...(verification?.results
      ? [
          '',
          '## Verification',
          '',
          ...Object.entries(verification.results).map(
            ([step, outcome]) => '- ' + step + ' · ' + outcome,
          ),
        ]
      : []),
    '',
    '## Workloads',
    '',
    ...results.map(
      (x) =>
        '- ' +
        Object.entries(x.sample)
          .map(([k, v]) => k + ' ' + v)
          .join(' · '),
    ),
    '',
    '## Medians',
    '',
    '| Records | Metric | Base | Candidate | Change | Result |',
    '|---:|---|---:|---:|---:|---|',
    ...(rows.length
      ? rows.map(
          (r) =>
            '| ' +
            [
              r.records,
              r.metric,
              formatNumber(r.base),
              formatNumber(r.candidate),
              formatNumber(r.delta),
              r.status,
            ].join(' | ') +
            ' |',
        )
      : results.flatMap((s) =>
          Object.entries(s.metrics).map(
            ([k, v]) =>
              '| ' +
              [s.sample.records, k, '—', formatNumber(v), '—', 'measured'].join(' | ') +
              ' |',
          ),
        )),
    '',
    'Request and write increases fail the comparison. Timing and memory changes over 25% and 1 ms or 1 MiB require review. See report.json for all raw samples.',
    '',
    '## Screenshots',
    '',
    ...screens.map((s) =>
      s.status === 'ok'
        ? '- [' +
          s.name +
          '](shots/' +
          s.name +
          ') · ' +
          s.width +
          '×' +
          s.height +
          (s.legacy ? ' · legacy simulator receipt, no prior checksum' : '')
        : '- ' + s.name + ' · ' + s.status,
    ),
    ...(screens.length ? [] : ['No screenshots requested.']),
    '',
  ];
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(join(dir, 'report.md'), body.join('\n'));
  return report;
}
