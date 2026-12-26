import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  assertMobileBundle,
  assertSafeMobileDest,
  prepareMobileBundle,
  DEFAULT_MOBILE_DEST,
} from '../../scripts/prepare-mobile.mjs';
import {
  hasForbiddenSigningExt,
  containsSigningPassword,
  scanFiles,
} from '../../scripts/check-source-privacy.mjs';

test('prepare-mobile validates bundles, blocks unsafe destinations and copies to target dirs', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  assert.equal(typeof DEFAULT_MOBILE_DEST.harmonyos, 'string');
  assert.equal(typeof DEFAULT_MOBILE_DEST.android, 'string');
  assert.equal(typeof DEFAULT_MOBILE_DEST.ios, 'string');
  assert.ok(DEFAULT_MOBILE_DEST.harmonyos.endsWith('rawfile/web'));
  assert.ok(DEFAULT_MOBILE_DEST.android.endsWith('mobile-web'));

  assert.throws(() => assertSafeMobileDest(root), /Refusing/);
  assert.throws(() => assertSafeMobileDest(path.dirname(root)), /Refusing/);
  assert.throws(() => assertSafeMobileDest(os.tmpdir()), /Refusing/);
  assert.throws(() => assertSafeMobileDest(path.join(root, 'build-output')), /unsafe mobile resource/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-prep-test-'));
  try {
    const src = path.join(tmp, 'src');
    fs.mkdirSync(path.join(src, 'assets'), { recursive: true });
    assert.throws(() => assertMobileBundle(path.join(tmp, 'missing')), /Missing built mobile/);
    const goodHtml = '<html><head><meta name="yanjian-platform" content="mobile"><meta http-equiv="Content-Security-Policy" content="script-src \'self\'"></head><body><script type="module" src="./assets/a.js"></script></body></html>';
    fs.writeFileSync(path.join(src, 'index.html'), goodHtml);
    assert.throws(() => assertMobileBundle(src), /missing JS chunks/);
    fs.writeFileSync(path.join(src, 'assets', 'a.js'), 'console.log(1);');
    assert.ok(assertMobileBundle(src).htmlBytes > 0);

    fs.writeFileSync(path.join(src, 'index.html'), goodHtml.replace('name="yanjian-platform" content="mobile"', ''));
    assert.throws(() => assertMobileBundle(src), /platform meta/);
    fs.writeFileSync(path.join(src, 'index.html'), '<meta name="yanjian-platform">');
    assert.throws(() => assertMobileBundle(src), /strict script-src/);
    fs.writeFileSync(path.join(src, 'index.html'), goodHtml.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'"));
    assert.throws(() => assertMobileBundle(src), /inline or eval/);
    fs.writeFileSync(path.join(src, 'index.html'), goodHtml.replace('<script type="module"', '<script>'));
    assert.throws(() => assertMobileBundle(src), /inline or eval/);

    fs.writeFileSync(path.join(src, 'index.html'), goodHtml);
    // stale sentinel file must be removed on clean copy
    const dest = path.join(tmp, 'web');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'stale.txt'), 'old');
    const r = prepareMobileBundle({ sourceDir: src, destDir: dest });
    assert.equal(fs.existsSync(path.join(dest, 'stale.txt')), false);
    assert.equal(r.assets, 1);
    assert.equal(fs.existsSync(path.join(dest, 'assets', 'a.js')), true);

    // CLI valid & invalid args
    const out = execFileSync(process.execPath, ['scripts/prepare-mobile.mjs', '--source', src, '--dest', path.join(tmp, 'mobile-web')], { cwd: root, encoding: 'utf8' });
    assert.ok(out.includes('Prepared mobile frontend'));
    assert.throws(() => execFileSync(process.execPath, ['scripts/prepare-mobile.mjs', '--bogus', 'x'], { cwd: root, stdio: 'pipe' }), /Command failed/);
    assert.throws(() => execFileSync(process.execPath, ['scripts/prepare-mobile.mjs', '--target'], { cwd: root, stdio: 'pipe' }), /Command failed/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('privacy scanner blocks signing extensions even for binary files and non-empty passwords in json5', () => {
  for (const ext of ['.p12', '.P7B', '.jks', '.keystore', '.mobileprovision', '.p8', '.pfx']) {
    assert.equal(hasForbiddenSigningExt('certs/device' + ext), true);
  }
  assert.equal(hasForbiddenSigningExt('apps/mobile/android/build.gradle.kts'), false);
  assert.equal(hasForbiddenSigningExt(''), false);

  assert.equal(containsSigningPassword('{ "storePassword": "secret123" }'), true);
  assert.equal(containsSigningPassword('keyPassword: "abc"'), true);
  assert.equal(containsSigningPassword('storePassword: ""'), false);
  assert.equal(containsSigningPassword('storePassword: \'  \''), true); // whitespace-only literal password still forbidden
  assert.equal(containsSigningPassword('keyPassword: ""\nstorePassword: ""'), false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-priv-test-'));
  try {
    // scanFiles resolves relative paths against repo root; pass absolute path via join bypass? scanFiles uses path.join(root, rel) which handles absolute paths!
    const binP12 = path.join(tmp, 'fake.p12');
    fs.writeFileSync(binP12, Buffer.from([0, 1, 2, 0]));
    const badJson5 = path.join(tmp, 'build-profile.json5');
    fs.writeFileSync(badJson5, '{ signingConfigs: [{ storePassword: "pw123" }] }');
    const okJson5 = path.join(tmp, 'ok.json5');
    fs.writeFileSync(okJson5, '{ storePassword: "" }');
    const findings = scanFiles([binP12, badJson5, okJson5]);
    assert.deepEqual(findings.map((f) => f.rule).sort(), ['signing-artifact-file', 'signing-password-in-json5']);

    const clean = execFileSync(process.execPath, ['scripts/check-source-privacy.mjs'], { cwd: path.resolve(import.meta.dirname, '../..'), encoding: 'utf8' });
    assert.ok(clean.includes('Source privacy check passed'));
    assert.throws(() => execFileSync(process.execPath, ['scripts/check-source-privacy.mjs', '--nope'], { stdio: 'pipe' }), /Command failed/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('check-mobile-project enforces Harmony minimal permissions, empty signingConfigs and TS/native command parity', async () => {
  const { checkHarmonyProject, stripJson5 } = await import('../../scripts/check-mobile-project.mjs');
  const clean = checkHarmonyProject();
  assert.deepEqual(clean.errors, []);
  assert.ok(clean.checkedCommands >= 10);
  assert.deepEqual(JSON.parse(stripJson5('{ // comment\n "a": 1, /* block */ }')), { a: 1 });

  const projSrc = path.resolve(import.meta.dirname, '../../apps/mobile/harmonyos');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-hm-proj-'));
  try {
    const dst = path.join(tmp, 'harmonyos');
    fs.cpSync(projSrc, dst, { recursive: true, filter: (s) => !s.includes('/build/') && !s.endsWith('/rawfile/web') && !s.includes('/rawfile/web/') });
    // Inject extra sensitive permission & signing config into temp copy.
    let mod = fs.readFileSync(path.join(dst, 'entry/src/main/module.json5'), 'utf8');
    mod = mod.replace('{ "name": "ohos.permission.INTERNET" }', '{ "name": "ohos.permission.INTERNET" }, { "name": "ohos.permission.CAMERA" }');
    fs.writeFileSync(path.join(dst, 'entry/src/main/module.json5'), mod);
    let bp = fs.readFileSync(path.join(dst, 'build-profile.json5'), 'utf8');
    bp = bp.replace('"signingConfigs": []', '"signingConfigs": [{ "name": "bad" }]');
    fs.writeFileSync(path.join(dst, 'build-profile.json5'), bp);
    const bad = checkHarmonyProject(dst);
    assert.ok(bad.errors.some((e) => e.includes('requestPermissions')));
    assert.ok(bad.errors.some((e) => e.includes('signingConfigs')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
