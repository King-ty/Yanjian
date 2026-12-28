#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareMobileBundle } from './prepare-mobile.mjs';
import { assertReleaseBundleHasNoQaLock, DEFAULT_QA_REPO_SLUG } from './build-android-apk.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const iosDir = path.join(root, 'apps/mobile/ios');

export function readPlistJson(plistPath, execFileImpl = execFileSync) {
  const out = execFileImpl('plutil', ['-convert', 'json', '-o', '-', plistPath], { encoding: 'utf8' });
  return JSON.parse(String(out));
}

export function writePlistJson(plistPath, obj, execFileImpl = execFileSync) {
  const tmpJson = `${plistPath}.json`;
  fs.writeFileSync(tmpJson, JSON.stringify(obj));
  try {
    execFileImpl('plutil', ['-convert', 'xml1', tmpJson, '-o', plistPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  } finally {
    fs.rmSync(tmpJson, { force: true });
  }
}

function walkEntries(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    out.push({ path: full, name: entry.name, isDirectory: entry.isDirectory() });
    if (entry.isDirectory()) walkEntries(full, out);
  }
  return out;
}

function stripSigningArtifacts(bundleDir) {
  for (const item of walkEntries(bundleDir).reverse()) {
    if (item.name === '_CodeSignature' || item.name === 'embedded.mobileprovision') {
      fs.rmSync(item.path, { recursive: true, force: true });
    }
  }
}

export function cleanPayloadCopy(srcAppDir, stagingDir, execFileImpl = execFileSync) {
  const payloadApp = path.join(stagingDir, 'Payload', 'YanjianMobile.app');
  const shareApp = path.join(payloadApp, 'PlugIns', 'YanjianShare.appex');
  fs.mkdirSync(path.dirname(payloadApp), { recursive: true });
  fs.cpSync(srcAppDir, payloadApp, { recursive: true, verbatimSymlinks: true });
  stripSigningArtifacts(payloadApp);
  for (const binPath of [path.join(payloadApp, 'YanjianMobile'), path.join(shareApp, 'YanjianShare')]) {
    execFileImpl('xcrun', ['strip', '-S', binPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  }
  for (const plistPath of [path.join(payloadApp, 'Info.plist'), path.join(shareApp, 'Info.plist')]) {
    if (!fs.existsSync(plistPath)) throw new Error('Missing Info.plist in payload bundle: ' + plistPath);
    const obj = readPlistJson(plistPath, execFileImpl);
    obj.CFBundleSupportedPlatforms = ['iPhoneOS'];
    obj.DTPlatformName = 'iphoneos';
    writePlistJson(plistPath, obj, execFileImpl);
  }
  return payloadApp;
}

export function validateUnsignedDeviceApp(appDir, opts = {}) {
  const execFileImpl = opts.execFileImpl || execFileSync;
  const qaSlug = opts.qaSlug || DEFAULT_QA_REPO_SLUG;
  const shareApp = path.join(appDir, 'PlugIns', 'YanjianShare.appex');
  const bins = [path.join(appDir, 'YanjianMobile'), path.join(shareApp, 'YanjianShare')];
  for (const p of bins) {
    if (!fs.existsSync(p)) throw new Error('Missing expected binary in bundle: ' + p);
  }
  for (const rel of ['Assets.car', path.join('PlugIns', 'YanjianShare.appex', 'Assets.car')]) {
    if (!fs.existsSync(path.join(appDir, rel))) throw new Error('Missing compiled icon asset in bundle: ' + rel);
  }
  for (const item of walkEntries(appDir)) {
    if (item.name === '_CodeSignature' || item.name === 'embedded.mobileprovision') {
      throw new Error('Signed/provisioned artifact must not exist in unsigned IPA: ' + item.name);
    }
  }
  for (const p of bins) {
    const bin = fs.readFileSync(p);
    if (bin.includes(Buffer.from('invalid qa eval header'))) {
      throw new Error('Binary contains QA eval endpoint marker: ' + path.basename(p));
    }
    if (bin.includes(Buffer.from(qaSlug))) {
      throw new Error('Binary contains QA repo lock slug: ' + path.basename(p));
    }
    if (bin.includes(Buffer.from('/Users/')) || bin.includes(Buffer.from('/home/')) || bin.includes(Buffer.from('Objects-normal/'))) {
      throw new Error('Binary contains local build path strings (debug symbols not stripped): ' + path.basename(p));
    }
    const fileOut = String(execFileImpl('file', [p], { encoding: 'utf8' }));
    if (!fileOut.includes('arm64') || fileOut.includes('x86_64')) {
      throw new Error('Expected device-only arm64 Mach-O binary, got: ' + fileOut.trim());
    }
    const vtoolOut = String(execFileImpl('xcrun', ['vtool', '-show-build', p], { encoding: 'utf8' }));
    if (!/platform\s+IOS\b/.test(vtoolOut) || vtoolOut.includes('IOSSIMULATOR')) {
      throw new Error('Expected device platform IOS (not IOSSIMULATOR) in Mach-O build version, got: ' + vtoolOut.trim());
    }
  }
  for (const plistPath of [path.join(appDir, 'Info.plist'), path.join(shareApp, 'Info.plist')]) {
    const obj = readPlistJson(plistPath, execFileImpl);
    if (!Array.isArray(obj.CFBundleSupportedPlatforms) || obj.CFBundleSupportedPlatforms[0] !== 'iPhoneOS') {
      throw new Error('CFBundleSupportedPlatforms must be [iPhoneOS] in ' + plistPath);
    }
  }
  return true;
}

export function assertIpaZipEntries(ipaPath, execFileImpl = execFileSync) {
  if (!fs.existsSync(ipaPath)) throw new Error('IPA not produced at ' + ipaPath);
  const listing = String(execFileImpl('unzip', ['-l', ipaPath], { encoding: 'utf8' }));
  for (const required of [
    'Payload/YanjianMobile.app/YanjianMobile',
    'Payload/YanjianMobile.app/PlugIns/YanjianShare.appex/YanjianShare',
    'Payload/YanjianMobile.app/Assets.car',
    'Payload/YanjianMobile.app/PlugIns/YanjianShare.appex/Assets.car',
  ]) {
    if (!listing.includes(required)) throw new Error('IPA zip missing required entry: ' + required);
  }
  for (const forbidden of ['embedded.mobileprovision', '_CodeSignature/']) {
    if (listing.includes(forbidden)) throw new Error('IPA zip must not contain signing entry: ' + forbidden);
  }
  return true;
}

export function buildIosUnsignedDeviceIpa(opts = {}) {
  if (opts.qa === true) throw new Error('Refusing device IPA with QA driver enabled');
  const sourceDir = opts.sourceDir || path.join(root, 'dist-mobile');
  prepareMobileBundle({ sourceDir, target: 'ios' });
  assertReleaseBundleHasNoQaLock(sourceDir, opts.qaSlug || DEFAULT_QA_REPO_SLUG);

  const env = {
    ...process.env,
    DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Applications/Xcode.app/Contents/Developer',
  };
  const buildDir = opts.buildDir || path.join(iosDir, 'build');
  const derivedData = path.join(buildDir, 'DerivedData-device');
  const pkgVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

  try {
    execFileSync('xcodebuild', [
      '-project', path.join(iosDir, 'YanjianMobile.xcodeproj'),
      '-scheme', 'YanjianMobile',
      '-sdk', 'iphoneos',
      '-destination', 'generic/platform=iOS',
      '-derivedDataPath', derivedData,
      '-configuration', 'Release',
      'build',
      'SWIFT_ACTIVE_COMPILATION_CONDITIONS=',
      'CODE_SIGNING_ALLOWED=NO',
      'CODE_SIGNING_REQUIRED=NO',
      'CODE_SIGN_IDENTITY=',
      'ARCHS=arm64',
      'ONLY_ACTIVE_ARCH=NO',
    ], { env, cwd: iosDir, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    if (!opts.quiet) {
      const lines = String(err?.stdout || '').split('\n').concat(String(err?.stderr || '').split('\n'));
      const errs = lines.filter((l) => l.includes('error:'));
      console.error((errs.length ? errs.slice(0, 20) : lines.slice(-30)).join('\n'));
    }
    throw err;
  }

  const builtApp = path.join(derivedData, 'Build/Products/Release-iphoneos/YanjianMobile.app');
  if (!fs.existsSync(builtApp)) throw new Error('Built iphoneos .app not found at ' + builtApp);

  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-ipa-stage-'));
  try {
    const payloadApp = cleanPayloadCopy(builtApp, staging);
    validateUnsignedDeviceApp(payloadApp, { qaSlug: opts.qaSlug || DEFAULT_QA_REPO_SLUG });
    const mainPlist = readPlistJson(path.join(payloadApp, 'Info.plist'));
    if (mainPlist.CFBundleShortVersionString !== pkgVersion) {
      throw new Error(`Device IPA version mismatch: plist=${mainPlist.CFBundleShortVersionString}, package.json=${pkgVersion}`);
    }
    const outPath = opts.outPath || path.join(buildDir, 'YanjianMobile-device-unsigned.ipa');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.rmSync(outPath, { force: true });
    execFileSync('zip', ['-qry', outPath, 'Payload'], { cwd: staging, stdio: ['ignore', 'pipe', 'pipe'] });
    assertIpaZipEntries(outPath);
    return { ipaPath: outPath, sizeBytes: fs.statSync(outPath).size, version: pkgVersion };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const outIdx = process.argv.indexOf('--out');
    const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : undefined;
    const r = buildIosUnsignedDeviceIpa({ outPath, quiet: true });
    console.log('Built unsigned iOS device IPA:', r.ipaPath, 'bytes=' + r.sizeBytes, 'version=' + r.version);
  } catch (err) {
    console.error('build-ios-device-ipa failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
