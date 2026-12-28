#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { checkout, verificationSteps } from './verification.mjs';

const start = checkout();
const results = {};
const receipt = { ...start, results };
mkdirSync('test-results', { recursive: true });
function record() {
  writeFileSync('test-results/verify.json', JSON.stringify(receipt, null, 2) + '\n');
}
record();
for (const step of verificationSteps) {
  if (step === 'test:coverage') {
    mkdirSync('coverage', { recursive: true });
    writeFileSync('coverage/summary.json', '{}\n');
  }
  const args = [step];
  console.log(`\nYanjian verify: npm run ${args.join(' ')}`);
  const r = spawnSync('npm', ['run', ...args], {
    stdio: 'inherit',
    env: {
      ...process.env,
      YANJIAN_WEB_BASE: process.env.YANJIAN_WEB_BASE || '/Yanjian/',
    },
  });
  results[step] = r.status === 0 ? 'passed' : 'failed';
  if (step === 'test:coverage') {
    try {
      const { tests, totalLines, hitLines, totalFuncs, hitFuncs } = JSON.parse(
        readFileSync('coverage/summary.json', 'utf8'),
      );
      if (tests) receipt.tests = tests;
      if (totalLines && totalFuncs) {
        receipt.coverage = { totalLines, hitLines, totalFuncs, hitFuncs };
      }
      if (
        !tests?.pass ||
        tests.fail !== 0 ||
        !Number.isSafeInteger(tests.skipped) ||
        !receipt.coverage
      )
        results[step] = 'failed';
    } catch {
      results[step] = 'failed';
    }
  }
  if (results[step] === 'failed' || step === verificationSteps.at(-1)) {
    const end = checkout();
    receipt.dirty ||= end.dirty || start.sha !== end.sha;
  }
  record();
  if (results[step] === 'failed') process.exit(r.status || 1);
}
console.log('\nAll Yanjian verification checks passed.');
