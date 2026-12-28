#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeHarmonyPrivacyText } from './privacy-text.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_MOBILE_DEST = {
  harmonyos: path.join(root, 'apps/mobile/harmonyos/entry/src/main/resources/rawfile/web'),
  android: path.join(root, 'apps/mobile/android/app/src/main/assets/mobile-web'),
  ios: path.join(root, 'apps/mobile/ios/Resources/web'),
};

export function assertMobileBundle(sourceDir) {
  const htmlPath = path.join(sourceDir, 'index.html');
  if (!fs.existsSync(htmlPath)) throw new Error('Missing built mobile index.html at ' + htmlPath);
  const html = fs.readFileSync(htmlPath, 'utf8');
  if (!html.includes('name="yanjian-platform"')) throw new Error('Mobile bundle missing platform meta');
  if (!html.includes('http-equiv="Content-Security-Policy"') || !html.includes("script-src 'self'")) {
    throw new Error('Mobile bundle missing strict script-src CSP');
  }
  if (html.includes("'unsafe-eval'") || /<script\b(?![^>]*\bsrc\s*=)[^>]*>/i.test(html)) {
    throw new Error('Mobile bundle must not contain inline or eval scripts');
  }
  if (!fs.existsSync(path.join(sourceDir, 'assets')) || !fs.readdirSync(path.join(sourceDir, 'assets')).some((n) => n.endsWith('.js'))) {
    throw new Error('Mobile bundle assets/ missing JS chunks');
  }
  return { htmlBytes: Buffer.byteLength(html, 'utf8') };
}

export function assertSafeMobileDest(destDir) {
  const resolved = path.resolve(destDir);
  const tmpRoot = path.resolve(os.tmpdir());
  const inTemp = resolved.startsWith(tmpRoot + path.sep);
  const base = path.basename(resolved);
  if (!inTemp && base !== 'web' && base !== 'mobile-web') {
    throw new Error('Refusing unsafe mobile resource destination: ' + resolved);
  }
  if (resolved === root || root.startsWith(resolved + path.sep) || resolved === tmpRoot) {
    throw new Error('Refusing to overwrite project or temp root directory');
  }
  return resolved;
}

export function prepareMobileBundle({ sourceDir = path.join(root, 'dist-mobile'), target = 'harmonyos', destDir } = {}) {
  const dest = assertSafeMobileDest(destDir || DEFAULT_MOBILE_DEST[target]);
  const info = assertMobileBundle(sourceDir);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(sourceDir, dest, { recursive: true });
  const assets = fs.readdirSync(path.join(dest, 'assets')).length;
  const privacyTxt = target === 'harmonyos' ? writeHarmonyPrivacyText(dest) : null;
  return { destDir: dest, assets, privacyTxt, ...info };
}

function main() {
  const args = process.argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i += 2) {
    const k = args[i];
    const v = args[i + 1];
    if (v === undefined || (k !== '--target' && k !== '--dest' && k !== '--source')) throw new Error('Usage: prepare-mobile.mjs [--target harmonyos|android|ios] [--dest dir] [--source dir]');
    if (k === '--target') opts.target = v;
    else if (k === '--dest') opts.destDir = v;
    else if (k === '--source') opts.sourceDir = v;
  }
  const r = prepareMobileBundle(opts);
  console.log(`Prepared mobile frontend (${r.assets} assets, ${(r.htmlBytes / 1024).toFixed(1)} KB html) -> ${r.destDir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error('prepare-mobile failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
