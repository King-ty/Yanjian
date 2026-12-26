#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepareMobileBundle, assertMobileBundle } from './prepare-mobile.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dist = path.join(root, 'dist-mobile');
assertMobileBundle(dist);
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
if (html.includes('src="/assets/') || html.includes('src="/main')) throw new Error('Mobile bundle must use relative asset URLs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yanjian-mobile-smoke-'));
try {
  const r = prepareMobileBundle({ sourceDir: dist, destDir: path.join(tmp, 'web') });
  assertMobileBundle(r.destDir);
  assertMobileBundle(path.join(tmp, 'web'));
  if (fs.readFileSync(path.join(r.destDir, 'index.html'), 'utf8') !== html) throw new Error('Prepared index.html mismatch');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('smoke-mobile passed: strict CSP, no inline scripts, relative assets, safe prepare copy');
