#!/usr/bin/env node
// Build HarmonyOS HAP via official hvigorw with explicit DevEco SDK tool paths.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { prepareMobileBundle } from './prepare-mobile.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SDK = process.env.DEVECO_SDK_HOME || '/Applications/DevEco-Studio.app/Contents/sdk';
const toolsRoot = path.resolve(SDK, '../tools');
const hvigorw = path.join(toolsRoot, 'hvigor/bin/hvigorw');
const proj = path.join(root, 'apps/mobile/harmonyos');

export function buildHarmonyHap(opts = {}) {
  const sourceDir = opts.sourceDir || path.join(root, 'dist-mobile');
  prepareMobileBundle({ sourceDir, target: 'harmonyos' });
  const env = {
    ...process.env,
    DEVECO_SDK_HOME: SDK,
    PATH: [path.join(toolsRoot, 'hvigor/bin'), path.join(toolsRoot, 'ohpm/bin'), path.join(toolsRoot, 'node/bin'), process.env.PATH || ''].join(':'),
  };
  execFileSync(hvigorw, ['--mode', 'module', '-p', 'product=default', '-p', 'buildMode=debug', 'assembleHap', '--no-daemon'], { cwd: proj, env, stdio: 'inherit' });
  const unsigned = path.join(proj, 'entry/build/default/outputs/default/entry-default-unsigned.hap');
  if (!fs.existsSync(unsigned)) throw new Error('Unsigned HAP not produced at ' + unsigned);
  return unsigned;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  try {
    const p = buildHarmonyHap();
    console.log('Built unsigned HarmonyOS HAP:', p);
  } catch (err) {
    console.error('build-harmony-hap failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
