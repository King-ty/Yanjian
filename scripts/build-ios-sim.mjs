#!/usr/bin/env node
// Build iOS simulator .app via xcodebuild on the committed YanjianMobile.xcodeproj (zero third-party npm deps).
// Xcode's "Sign to Run Locally" ad-hoc simulator flow generates app-Simulated.xcent with application-identifier
// and links __entitlements + __ents_der sections; do NOT re-sign or pass custom --entitlements afterwards.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { prepareMobileBundle } from './prepare-mobile.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const iosDir = path.join(root, 'apps/mobile/ios');
export const IOS_BUNDLE_ID = 'app.yanjian.mobile';

export function buildIosSimulatorApp(opts = {}) {
  const sourceDir = opts.sourceDir || path.join(root, 'dist-mobile');
  prepareMobileBundle({ sourceDir, target: 'ios' });
  const env = {
    ...process.env,
    DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Applications/Xcode.app/Contents/Developer',
  };
  const buildDir = opts.buildDir || path.join(iosDir, 'build');
  const derivedData = path.join(buildDir, 'DerivedData');
  const qa = opts.qa === true;
  let res = '';
  try {
    res = execFileSync('xcodebuild', [
    '-project', path.join(iosDir, 'YanjianMobile.xcodeproj'),
    '-scheme', 'YanjianMobile',
    '-sdk', 'iphonesimulator',
    '-destination', 'generic/platform=iOS Simulator',
    '-derivedDataPath', derivedData,
    '-configuration', 'Debug',
    'clean', 'build',
    'SWIFT_ACTIVE_COMPILATION_CONDITIONS=' + (qa ? 'DEBUG YANJIAN_QA_DRIVER' : 'DEBUG'),
    'CODE_SIGNING_ALLOWED=YES',
  ], { env, cwd: iosDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).toString();
  } catch (err) {
    const tail = (s) => { const ls = String(s || '').trim().split('\n'); const es = ls.filter((l) => l.includes('error:')); return (es.length ? es.slice(0, 15) : ls.slice(-30)).join('\n'); };
    if (err && typeof err === 'object') {
      const e = err;
      console.error('xcodebuild failed. Last stdout lines:\n' + tail(e.stdout));
      console.error('Last stderr lines:\n' + tail(e.stderr));
    }
    throw err;
  }
  if (opts.verbose) console.log(res.trim().split('\n').slice(-25).join('\n'));

  const appDir = path.join(derivedData, 'Build/Products/Debug-iphonesimulator/YanjianMobile.app');
  const binPath = path.join(appDir, 'YanjianMobile');
  if (!fs.existsSync(binPath)) throw new Error('Built binary not found at ' + binPath);
  if (!fs.existsSync(path.join(appDir, 'web/index.html'))) {
    throw new Error('Bundled web/index.html missing inside .app/web');
  }
  const bin = fs.readFileSync(binPath);
  const hasQaEndpoint = bin.includes('invalid qa eval header');
  if (hasQaEndpoint !== qa) {
    throw new Error(`QA driver compilation check failed: binary has __qa_eval__=${hasQaEndpoint}, expected ${qa}`);
  }
  const shareExtensionPath = path.join(appDir, 'PlugIns', 'YanjianShare.appex');
  const shareBinPath = path.join(shareExtensionPath, 'YanjianShare');
  if (!fs.existsSync(shareBinPath)) {
    throw new Error('Share Extension binary not embedded at ' + shareBinPath);
  }
  const shareBin = fs.readFileSync(shareBinPath);
  if (shareBin.includes('invalid qa eval header')) {
    throw new Error('Share Extension binary must never contain QA eval endpoint');
  }
  return { appDir, qa, hasQaEndpoint, shareExtensionPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  try {
    const qa = process.argv.slice(2).includes('--qa');
    const r = buildIosSimulatorApp({ qa, verbose: true });
    console.log('Built iOS simulator .app (qa=' + r.qa + ', qaEndpointCompiledIn=' + r.hasQaEndpoint + '):', r.appDir);
  } catch (err) {
    console.error('build-ios-sim failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
