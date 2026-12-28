#!/usr/bin/env node
// Use one workload driver for both committed revisions, independent of the working tree.
import { verificationSummary } from './verification.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  browserShots,
  nativeShots,
  saveReport,
  collectScreens,
  resetCaptures,
} from './benchmark-report.mjs';

const args = process.argv.slice(2);
function option(key, fallback) {
  const i = args.indexOf(key);
  if (i < 0) return fallback;
  if (!args[i + 1] || args[i + 1].startsWith('--'))
    throw new Error('Missing value for ' + key);
  return args[i + 1];
}
const quick = args.includes('--quick');
const web = args.includes('--web');
const native = option('--native', '');
const n = Number(option('--samples', '3'));
if (!Number.isInteger(n) || n < 1 || n > 20) throw new Error('Use 1 to 20 samples');
const git = (...opts) => execFileSync('git', opts, { maxBuffer: 64 * 1024 * 1024 });
const revision = (rev) =>
  git('rev-parse', '--verify', '--end-of-options', rev + '^{commit}')
    .toString()
    .trim();
const candidate = { sha: revision(option('--candidate', 'HEAD')), raw: [] };
const base = { sha: revision(option('--base', 'HEAD^')), raw: [] };
// CI uses a fresh directory outside the checkout. Never upload unrelated files
// left in the workspace by other checks or inherited from an earlier run.
const output = option('--new-output', '');
const dir = resolve(output || 'test-results/evidence');
if (output) mkdirSync(dir);
const temp = mkdtempSync(join(tmpdir(), 'yj-bench-'));
const shots = join(dir, 'shots');
const screens = [];
let receipt;
try {
  receipt = JSON.parse(readFileSync('test-results/verify.json', 'utf8'));
} catch {
  /* no current verification */
}
const verification = verificationSummary(receipt, candidate.sha, process.env.YJ_VERIFY);
const checks = {
  verify: verification.status,
  web: web ? 'failed' : 'not-run',
  native: native ? 'failed' : 'not-run',
};
let error = '';
function prepare(sha, which) {
  const cwd = join(temp, which);
  mkdirSync(join(cwd, 'scripts'), { recursive: true });
  const tar = git(
    'archive',
    '--format=tar',
    sha,
    'lib',
    'tests/helpers/fake-github.mjs',
    'package.json',
  );
  execFileSync('tar', ['-x', '-C', cwd], { input: tar });
  // Use the same simulated server on both revisions, including its memory costs.
  const fake = 'tests/helpers/fake-github.mjs';
  copyFileSync(fake, join(cwd, fake));
  for (const script of ['benchmark.mjs', 'benchmark-data.mjs'])
    copyFileSync(join('scripts', script), join(cwd, 'scripts', script));
  return cwd;
}
function measure(cwd, baseline) {
  const file = join(cwd, 'sample.json');
  execFileSync(
    process.execPath,
    [
      '--expose-gc',
      'scripts/benchmark.mjs',
      '--json',
      file,
      ...(quick ? ['--quick'] : []),
      ...(baseline ? ['--measure-baseline'] : []),
    ],
    {
      cwd,
      stdio: 'inherit',
      timeout: 600000,
    },
  );
  return JSON.parse(readFileSync(file, 'utf8'));
}
function includeScreens(source, names, kind) {
  const rows = collectScreens(source, names, shots, candidate.sha, kind);
  screens.push(...rows);
  checks[kind] = rows.every((r) => r.status === 'ok') ? 'passed' : 'failed';
}
try {
  // Only the named synthetic captures in this run are published by CI.
  resetCaptures(shots, [...browserShots, ...nativeShots]);
  if (web) includeScreens('test-results/screenshots', browserShots, 'web');
  if (native) includeScreens(native, nativeShots, 'native');
  const a = prepare(base.sha, 'base'),
    b = prepare(candidate.sha, 'candidate');
  for (let i = 0; i < n; i++) {
    // Alternate order to limit warm-cache and thermal bias.
    for (const [cwd, run] of i % 2
      ? [
          [b, candidate],
          [a, base],
        ]
      : [
          [a, base],
          [b, candidate],
        ])
      run.raw.push(measure(cwd, run === base));
  }
} catch (e) {
  error = 'Benchmark or evidence collection failed';
  console.error(error, e.message);
} finally {
  rmSync(temp, { recursive: true, force: true });
  const report = saveReport(dir, {
    base,
    candidate,
    checks,
    screens,
    error,
    verification,
  });
  console.log(
    (output ? 'report.md' : 'test-results/evidence/report.md') + ' · ' + report.status,
  );
  if (report.status === 'failed') process.exitCode = 1;
}
