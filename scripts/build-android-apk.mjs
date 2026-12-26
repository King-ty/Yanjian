#!/usr/bin/env node
// Build Android debug APK via Gradle without creating local.properties in the repo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { prepareMobileBundle } from './prepare-mobile.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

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

export function buildAndroidApk(opts = {}) {
  const sourceDir = opts.sourceDir || path.join(root, 'dist-mobile');
  prepareMobileBundle({ sourceDir, target: 'android' });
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
  execFileSync(gradle, [':app:assembleDebug', '--no-daemon'], { cwd: proj, env, stdio: 'inherit' });
  const apk = path.join(proj, 'app/build/outputs/apk/debug/app-debug.apk');
  if (!fs.existsSync(apk)) throw new Error('Debug APK not produced at ' + apk);
  return apk;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  try {
    const apk = buildAndroidApk();
    console.log('Built Android debug APK:', apk);
  } catch (err) {
    console.error('build-android-apk failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
