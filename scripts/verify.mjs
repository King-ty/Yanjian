#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const steps = [
  ['privacy:check'],
  ['arch:check'],
  ['lint'],
  ['format:check'],
  ['check'],
  ['test:coverage'],
  ['build'],
  ['build:check'],
  ['mobile:web:build'],
  ['mobile:smoke'],
  ['mobile:project:check'],
  ['build:obsidian'],
  ['check:worker'],
];

for (const args of steps) {
  console.log(`\nYanjian verify: npm run ${args.join(' ')}`);
  const r = spawnSync('npm', ['run', ...args], {
    stdio: 'inherit',
    env: { ...process.env, YANJIAN_WEB_BASE: process.env.YANJIAN_WEB_BASE || '/Yanjian/' },
  });
  if (r.status !== 0) process.exit(r.status || 1);
}
console.log('\nAll Yanjian verification checks passed.');
