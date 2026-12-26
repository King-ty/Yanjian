#!/usr/bin/env node
// Build Android APK via Gradle without creating local.properties in the repo.
// Release signing is loaded by app/build.gradle ONLY from an external properties file outside the repo
// (default ~/.config/yanjian-signing/android/keystore.properties, override via YANJIAN_ANDROID_SIGNING_PROPS).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { prepareMobileBundle } from './prepare-mobile.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const DEFAULT_QA_REPO_SLUG = 'yanjian-mobile-qa-';

export function findGradleBin(
  env = process.env,
  distRoot = path.join(os.homedir(), '.gradle/wrapper/dists/gradle-8.14.3-bin'),
) {
  if (env.GRADLE_BIN && fs.existsSync(env.GRADLE_BIN)) return env.GRADLE_BIN;
  if (fs.existsSync(distRoot)) {
    for (const entry of fs.readdirSync(distRoot)) {
      const bin = path.join(distRoot, entry, 'gradle-8.14.3/bin/gradle');
      if (fs.existsSync(bin)) return bin;
    }
  }
  return 'gradle';
}

export function findApksigner(sdkDir, buildToolsDirName) {
  const btRoot = path.join(sdkDir, 'build-tools');
  const dirs = buildToolsDirName ? [buildToolsDirName] : (fs.existsSync(btRoot) ? fs.readdirSync(btRoot).sort().reverse() : []);
  for (const d of dirs) {
    const p = path.join(btRoot, d, 'apksigner');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function assertReleaseBundleHasNoQaLock(sourceDir, qaSlug = DEFAULT_QA_REPO_SLUG) {
  if (!qaSlug) return;
  const stack = [sourceDir];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (/\.(js|html|mjs)$/.test(entry.name)) {
        if (fs.readFileSync(full, 'utf8').includes(qaSlug)) {
          throw new Error('Refusing release build: dist-mobile bundle contains QA test repo lock slug (' + qaSlug + '). Rebuild with npm run mobile:web:build WITHOUT YANJIAN_QA_REPO / YANJIAN_QA_REPO_ID.');
        }
      }
    }
  }
}

export function buildAndroidApk(opts = {}) {
  const release = opts.release === true;
  const sourceDir = opts.sourceDir || path.join(root, 'dist-mobile');
  prepareMobileBundle({ sourceDir, target: 'android' });
  if (release) {
    assertReleaseBundleHasNoQaLock(sourceDir, opts.qaSlug || (process.env.YANJIAN_QA_REPO ? path.basename(process.env.YANJIAN_QA_REPO) : DEFAULT_QA_REPO_SLUG));
  }
  const proj = path.join(root, 'apps/mobile/android');
  const sdkDir =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    path.join(os.homedir(), 'Library/Android/sdk');
  const env = {
    ...process.env,
    ANDROID_HOME: sdkDir,
    ANDROID_SDK_ROOT: sdkDir,
  };
  const gradle = findGradleBin(env);
  execFileSync(gradle, (release ? [':app:assembleRelease', '-x', 'lintVitalRelease'] : [':app:assembleDebug']).concat(['--no-daemon']), { cwd: proj, env, stdio: opts.quiet ? 'pipe' : 'inherit' });
  const apk = path.join(proj, release ? 'app/build/outputs/apk/release/app-release.apk' : 'app/build/outputs/apk/debug/app-debug.apk');
  if (!fs.existsSync(apk)) throw new Error('APK not produced at ' + apk);
  if (release) {
    const apksigner = findApksigner(sdkDir);
    if (!apksigner) throw new Error('apksigner not found under SDK build-tools');
    execFileSync(apksigner, ['verify', '--verbose', apk], { env, stdio: opts.quiet ? 'pipe' : 'inherit' });
  }
  return apk;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  try {
    const release = process.argv.includes('--release');
    const apk = buildAndroidApk({ release });
    console.log('Built Android ' + (release ? 'signed release' : 'debug') + ' APK:', apk);
  } catch (err) {
    console.error('build-android-apk failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
