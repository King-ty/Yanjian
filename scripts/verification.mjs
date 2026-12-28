import { spawnSync } from 'node:child_process';
export const verificationSteps = [
  'privacy:check',
  'arch:check',
  'lint',
  'format:check',
  'check',
  'test:coverage',
  'build',
  'build:check',
  'mobile:web:build',
  'mobile:smoke',
  'mobile:project:check',
  'build:obsidian',
  'check:worker',
];

export function checkout() {
  const git = (args) => spawnSync('git', args, { encoding: 'utf8' });
  const rev = git(['rev-parse', 'HEAD']);
  const changes = git(['status', '--porcelain', '--untracked-files=normal']);
  return {
    sha: rev.stdout?.trim() || '',
    dirty: rev.status !== 0 || changes.status !== 0 || Boolean(changes.stdout?.trim()),
  };
}

// Whitelist all fields sent to artifacts. A missing Actions step, a stale
// local run and a successful full verification are distinct outcomes.
export function verificationSummary(receipt, sha, ciOutcome = '') {
  if (receipt?.sha !== sha || receipt.dirty !== false)
    return { status: ciOutcome ? 'failed' : 'not-run' };
  const results = Object.fromEntries(
    verificationSteps.map((key) => {
      const status = receipt.results?.[key];
      return [key, ['passed', 'failed'].includes(status) ? status : 'not-run'];
    }),
  );
  let valid =
    (!ciOutcome || ciOutcome === 'success') &&
    Object.values(results).every((s) => s === 'passed');
  const pick = (data, keys) =>
    data && keys.every((k) => Number.isSafeInteger(data[k]) && data[k] >= 0)
      ? Object.fromEntries(keys.map((k) => [k, data[k]]))
      : undefined;
  const tests = pick(receipt.tests, ['pass', 'fail', 'skipped']);
  const coverage = pick(receipt.coverage, [
    'hitLines',
    'totalLines',
    'hitFuncs',
    'totalFuncs',
  ]);
  if (
    !tests?.pass ||
    tests.fail ||
    !coverage?.totalLines ||
    !coverage.totalFuncs ||
    coverage.hitLines > coverage.totalLines ||
    coverage.hitFuncs > coverage.totalFuncs ||
    coverage.hitLines / coverage.totalLines < 0.995 ||
    coverage.hitFuncs / coverage.totalFuncs < 0.96
  )
    valid = false;
  return { status: valid ? 'passed' : 'failed', results, tests, coverage };
}
