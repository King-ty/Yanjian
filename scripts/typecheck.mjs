#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tscBin = path.join(root, 'node_modules/typescript/bin/tsc');

const targets = [
  ['core', 'tsconfig.core.json'],
  ['worker', 'tsconfig.worker.json'],
  ['web', 'tsconfig.web.json'],
  ['obsidian', 'tsconfig.obsidian.json'],
  ['tools', 'tsconfig.tools.json'],
];

const results = await Promise.all(
  targets.map(
    ([name, config]) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [tscBin, '--noEmit', '-p', path.join(root, config)], {
          cwd: root,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        child.stdout.on('data', (d) => { out += d.toString(); });
        child.stderr.on('data', (d) => { out += d.toString(); });
        child.on('close', (code) => resolve({ name, code: code ?? 1, out }));
      }),
  ),
);

let failed = false;
for (const r of results) {
  if (r.code !== 0) {
    failed = true;
    console.error(`[typecheck:${r.name}] FAILED\n${r.out.trim()}`);
  } else {
    console.log(`[typecheck:${r.name}] OK`);
  }
}
if (failed) process.exit(1);
console.log('All 5 environment-isolated typecheck targets passed.');
