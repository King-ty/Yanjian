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
import { loadQaCoords } from '../../scripts/qa/qa-coords.mjs';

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

    const badOldRepo = path.join(tmp, 'bad-old-repo.txt');
    fs.writeFileSync(badOldRepo, ['King-ty', 'research-desk'].join('/'));
    const badNewRepo = path.join(tmp, 'bad-new-repo.txt');
    fs.writeFileSync(badNewRepo, ['King-ty', 'Yanjian-data'].join('/'));
    const badQaSlug = path.join(tmp, 'bad-qa-slug.txt');
    fs.writeFileSync(badQaSlug, 'yanjian-mobile-qa-' + '20261226');
    const badIdA = path.join(tmp, 'bad-id-a.txt');
    fs.writeFileSync(badIdA, ['151216', '0436'].join(''));
    const badIdB = path.join(tmp, 'bad-id-b.txt');
    fs.writeFileSync(badIdB, ['150883', '1249'].join(''));
    const okCoords = path.join(tmp, 'ok-coords.txt');
    fs.writeFileSync(okCoords, 'owner/private-data-repo owner/qa-test-repo yanjian-mobile-qa- ' + ['151216', '04360'].join(''));
    assert.deepEqual(scanFiles([badOldRepo, badNewRepo, badQaSlug, badIdA, badIdB]).map((f) => f.rule).sort(), [
      'maintainer-private-data-repo',
      'maintainer-private-data-repo',
      'maintainer-private-repo-id',
      'maintainer-private-repo-id',
      'maintainer-qa-repo-slug',
    ]);
    assert.deepEqual(scanFiles([okCoords]), []);

    const cfgPath = path.join(tmp, 'qa-coords.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ fullName: 'alice/qa-repo', repoId: 123456789, branch: 'main', formalRepo: 'alice/data-repo' }));
    assert.deepEqual(loadQaCoords({}, { configPath: cfgPath }), { qaRepo: 'alice/qa-repo', qaRepoId: 123456789, formalRepo: 'alice/data-repo', branch: 'main' });
    const fromEnv = loadQaCoords({ YANJIAN_QA_REPO: 'bob/qa', YANJIAN_QA_REPO_ID: '987654321', YANJIAN_FORMAL_REPO: 'bob/data' }, { configPath: path.join(tmp, 'missing.json') });
    assert.deepEqual(fromEnv, { qaRepo: 'bob/qa', qaRepoId: 987654321, formalRepo: 'bob/data', branch: 'main' });
    const envOverride = loadQaCoords({ YANJIAN_QA_REPO: 'env/qa' }, { configPath: cfgPath });
    assert.equal(envOverride.qaRepo, 'env/qa');
    assert.equal(envOverride.formalRepo, 'alice/data-repo');
    const noIdOk = loadQaCoords({ YANJIAN_QA_REPO: 'bob/qa', YANJIAN_FORMAL_REPO: 'bob/data' }, { configPath: path.join(tmp, 'missing.json'), requireQaRepoId: false });
    assert.equal(noIdOk.qaRepoId, null);
    assert.throws(() => loadQaCoords({}, { configPath: path.join(tmp, 'missing.json') }), /QA target repo is missing/);
    assert.throws(() => loadQaCoords({ YANJIAN_QA_REPO: 'bob/qa' }, { configPath: path.join(tmp, 'missing.json') }), /Formal private repo/);
    assert.throws(() => loadQaCoords({ YANJIAN_QA_REPO: 'bad', YANJIAN_FORMAL_REPO: 'bob/data', YANJIAN_QA_REPO_ID: '1' }, { configPath: path.join(tmp, 'missing.json') }), /QA target repo is missing or invalid/);
    assert.throws(() => loadQaCoords({ YANJIAN_QA_REPO: 'Bob/qa', YANJIAN_FORMAL_REPO: 'bob/QA', YANJIAN_QA_REPO_ID: '1' }, { configPath: path.join(tmp, 'missing.json') }), /must not be the same repository/);
    assert.throws(() => loadQaCoords({ YANJIAN_QA_REPO: 'bob/qa', YANJIAN_FORMAL_REPO: 'bob/data', YANJIAN_QA_REPO_ID: '0' }, { configPath: path.join(tmp, 'missing.json') }), /numeric ID is missing or invalid/);
    assert.throws(() => loadQaCoords({ YANJIAN_QA_REPO: 'bob/qa', YANJIAN_FORMAL_REPO: 'bob/data' }, { configPath: path.join(tmp, 'missing.json') }), /numeric ID is missing or invalid/);
    const badJsonPath = path.join(tmp, 'bad.json');
    fs.writeFileSync(badJsonPath, '{broken');
    assert.throws(() => loadQaCoords({}, { configPath: badJsonPath }), /Unable to read QA coordinate config/);
    const nullJsonPath = path.join(tmp, 'null.json');
    fs.writeFileSync(nullJsonPath, 'null');
    assert.throws(() => loadQaCoords({}, { configPath: nullJsonPath }), /QA target repo is missing/);
    assert.throws(() => loadQaCoords({ YANJIAN_QA_REPO: 'bob/qa' }, { configPath: tmp }), /Unable to read QA coordinate config/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkAndroidProject enforces minimal permissions, no passwords, command parity and bridge names; findGradleBin resolves candidates', async () => {
  const { checkAndroidProject, readTsBridgeCommands } = await import('../../scripts/check-mobile-project.mjs');
  const { findGradleBin, findApksigner, assertReleaseBundleHasNoQaLock } = await import('../../scripts/build-android-apk.mjs');
  const clean = checkAndroidProject();
  assert.deepEqual(clean.errors, []);
  assert.equal(clean.checkedCommands, readTsBridgeCommands().length);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-and-proj-'));
  try {
    assert.equal(findGradleBin({ GRADLE_BIN: process.execPath }, tmp), process.execPath);
    assert.equal(findGradleBin({ GRADLE_BIN: path.join(tmp, 'missing') }, tmp), 'gradle');
    const fakeBin = path.join(tmp, 'hash1/gradle-8.14.3/bin/gradle');
    fs.mkdirSync(path.dirname(fakeBin), { recursive: true });
    fs.writeFileSync(fakeBin, '');
    assert.equal(findGradleBin({}, tmp), fakeBin);
    assert.equal(findApksigner(tmp), null);
    const signerP = path.join(tmp, 'build-tools/36.0.0/apksigner');
    fs.mkdirSync(path.dirname(signerP), { recursive: true });
    fs.writeFileSync(signerP, '');
    assert.equal(findApksigner(tmp), signerP);
    const relDir = path.join(tmp, 'rel-web');
    fs.mkdirSync(path.join(relDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(relDir, 'index.html'), '<html></html>');
    fs.writeFileSync(path.join(relDir, 'assets/a.js'), 'const repo = "";');
    assert.doesNotThrow(() => assertReleaseBundleHasNoQaLock(relDir));
    fs.writeFileSync(path.join(relDir, 'assets/a.js'), 'const repo = "owner/qa-private-slug";');
    assert.throws(() => assertReleaseBundleHasNoQaLock(relDir, 'qa-private-slug'), /Refusing release build/);
    assert.doesNotThrow(() => assertReleaseBundleHasNoQaLock(relDir, ''));

    const projSrc = path.resolve(import.meta.dirname, '../../apps/mobile/android');
    const dst = path.join(tmp, 'android');
    fs.cpSync(projSrc, dst, {
      recursive: true,
      filter: (s) => !s.includes('/build/') && !s.endsWith('/build') && !s.includes('/.gradle') && !s.includes('/assets/mobile-web'),
    });
    const manifestP = path.join(dst, 'app/src/main/AndroidManifest.xml');
    const origManifest = fs.readFileSync(manifestP, 'utf8');
    fs.writeFileSync(manifestP, origManifest.replace('</manifest>', '<uses-permission android:name="android.permission.CAMERA" />\n</manifest>'));
    fs.writeFileSync(manifestP, fs.readFileSync(manifestP, 'utf8').replace('android:usesCleartextTraffic="false"', 'android:usesCleartextTraffic="true"'));
    const gradleP = path.join(dst, 'app/build.gradle');
    fs.appendFileSync(gradleP, "\nandroid { signingConfigs { release { storePassword 'pw' } } }\n");
    const nbP = path.join(dst, 'app/src/main/java/app/yanjian/mobile/NativeBridge.java');
    fs.writeFileSync(nbP, fs.readFileSync(nbP, 'utf8').replace('"exportText"', '"removedCmd"').replace('yanjian-native-result', 'wrong-event'));
    const mainP = path.join(dst, 'app/src/main/java/app/yanjian/mobile/MainActivity.java');
    fs.writeFileSync(mainP, fs.readFileSync(mainP, 'utf8').replace('"YanjianNative"', '"OtherBridge"')
      .replace('ACTION_CREATE_DOCUMENT', 'missingSave')
      .replace('onShowFileChooser(', 'noPicker(').replace('setAllowContentAccess(false)', 'setAllowContentAccess(true)'));

    const bad = checkAndroidProject(dst);
    assert.ok(bad.errors.some((e) => e.includes('permissions')));
    assert.ok(bad.errors.some((e) => e.includes('usesCleartextTraffic')));
    assert.ok(bad.errors.some((e) => e.includes('password literal')));
    assert.ok(bad.errors.some((e) => e.includes('missing in Android COMMANDS')));
    assert.ok(bad.errors.some((e) => e.includes('extra unknown command')));
    assert.ok(bad.errors.some((e) => e.includes('event name mismatch')));
    assert.ok(bad.errors.some((e) => e.includes('proxy name mismatch')));
    assert.ok(bad.errors.some((e) => e.includes('backup picker')));
    assert.ok(bad.errors.some((e) => e.includes('system save picker')));
    assert.ok(bad.errors.some((e) => e.includes('content URL access')));

    const nbClean = fs.readFileSync(path.join(projSrc, 'app/src/main/java/app/yanjian/mobile/NativeBridge.java'), 'utf8');
    const m = nbClean.replace('COMMANDS.add(c)', 'COMMANDS.add(c)').replace(/new String\[\]\{/, 'new String[]{ "extraUnknown",');
    fs.writeFileSync(nbP, m);
    assert.ok(checkAndroidProject(dst).errors.some((e) => e.includes('extra unknown command')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkHarmonyProject requires Share Kit utd sendData filter and getSharedData parsing', async () => {
  const { checkHarmonyProject } = await import('../../scripts/check-mobile-project.mjs');
  assert.deepEqual(checkHarmonyProject().errors, []);
  const projSrc = path.resolve(import.meta.dirname, '../../apps/mobile/harmonyos');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-hm-share-proj-'));
  try {
    const dst = path.join(tmp, 'harmonyos');
    fs.cpSync(projSrc, dst, { recursive: true, filter: (s) => !s.includes('/build/') && !s.includes('/rawfile/web') });
    const mp = path.join(dst, 'entry/src/main/module.json5');
    fs.writeFileSync(mp, fs.readFileSync(mp, 'utf8').replace('"utd": "general.hyperlink"', '"type": "text/plain"'));
    const bad = checkHarmonyProject(dst);
    assert.ok(bad.errors.some((e) => e.includes('sendData')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkIosProject enforces bridge command parity, loopback kernel bind, plist/scene config and no personal team IDs', async () => {
  const { checkIosProject, readTsBridgeCommands } = await import('../../scripts/check-mobile-project.mjs');
  const clean = checkIosProject();
  assert.deepEqual(clean.errors, []);
  assert.equal(clean.checkedCommands, readTsBridgeCommands().length);

  const projSrc = path.resolve(import.meta.dirname, '../../apps/mobile/ios');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-ios-proj-'));
  try {
    const dst = path.join(tmp, 'ios');
    fs.cpSync(projSrc, dst, {
      recursive: true,
      filter: (s) => !s.includes('/build') && !s.includes('DerivedData') && !s.includes('/Resources/web') && !s.includes('xcuserdata'),
    });
    const pbxP = path.join(dst, 'YanjianMobile.xcodeproj/project.pbxproj');
    fs.writeFileSync(pbxP, fs.readFileSync(pbxP, 'utf8') + '\n// DEVELOPMENT_TEAM = ABCD123456;\n');
    // Test exact DEVELOPMENT_TEAM assignment regex match
    fs.writeFileSync(pbxP, 'DEVELOPMENT_TEAM = ABCD123456;\n1234567890.app.yanjian.mobile');
    const nbP = path.join(dst, 'Sources/NativeBridge.swift');
    const nbOrig = fs.readFileSync(nbP, 'utf8');
    fs.writeFileSync(nbP, nbOrig.replace('"exportText"', '"extraCmd"').replace('case "exportText":', 'case "removedHandler":').replace('asCopy: true', 'asCopy: false').replace('yanjian-native-result', 'bad-evt'));
    const lbP = path.join(dst, 'Sources/LoopbackServer.swift');
    fs.writeFileSync(lbP, fs.readFileSync(lbP, 'utf8').replace('inet_addr("127.0.0.1")', 'INADDR_ANY'));
    const vcP = path.join(dst, 'Sources/ViewController.swift');
    fs.writeFileSync(vcP, fs.readFileSync(vcP, 'utf8').replace('window.YanjianNative', 'window.OtherNative'));
    const plP = path.join(dst, 'Info.plist');
    fs.writeFileSync(plP, fs.readFileSync(plP, 'utf8').replace('<key>NSAllowsArbitraryLoads</key>\n        <false/>', '<key>NSAllowsArbitraryLoads</key>\n        <true/>'));

    const bad = checkIosProject(dst);
    assert.ok(bad.errors.some((e) => e.includes('DEVELOPMENT_TEAM')));
    assert.ok(bad.errors.some((e) => e.includes('personal team-prefixed') || e.includes('personal')));
    assert.ok(bad.errors.some((e) => e.includes('missing in iOS NativeBridge')));
    assert.ok(bad.errors.some((e) => e.includes('iOS backup export must copy')));
    assert.ok(bad.errors.some((e) => e.includes('extra unknown command')));
    assert.ok(bad.errors.some((e) => e.includes('result event name mismatch')));
    assert.ok(bad.errors.some((e) => e.includes('bind explicitly to 127.0.0.1')));
    assert.ok(bad.errors.some((e) => e.includes('proxy name mismatch')));
    assert.ok(bad.errors.some((e) => e.includes('NSAllowsArbitraryLoads')));
    fs.writeFileSync(path.join(dst, 'Sources/UnlistedNew.swift'), 'let x = 1;\n');
    assert.ok(checkIosProject(dst).errors.some((e) => e.includes('missing from project.pbxproj')));

    const tsScripts = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf8')).scripts;
    assert.equal(tsScripts['mobile:ios:build'], 'node scripts/build-ios-sim.mjs');
    assert.equal(tsScripts['mobile:ios:ipa'], 'node scripts/build-ios-device-ipa.mjs');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('checkIosProject enforces Share Extension target, App Group and QA-free extension rules', async () => {
  const { checkIosProject } = await import('../../scripts/check-mobile-project.mjs');
  assert.deepEqual(checkIosProject().errors, []);
  const projSrc = path.resolve(import.meta.dirname, '../../apps/mobile/ios');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-ios-share-proj-'));
  try {
    const dst = path.join(tmp, 'ios');
    fs.cpSync(projSrc, dst, {
      recursive: true,
      filter: (s) => !s.includes('/build') && !s.includes('DerivedData') && !s.includes('/Resources/web') && !s.includes('xcuserdata'),
    });
    const entP = path.join(dst, 'ShareExtension/Share.entitlements');
    fs.writeFileSync(entP, fs.readFileSync(entP, 'utf8').replace('group.app.yanjian.mobile', 'group.bad'));
    const spP = path.join(dst, 'ShareExtension/ShareViewController.swift');
    fs.writeFileSync(spP, fs.readFileSync(spP, 'utf8') + '\n// YANJIAN_QA_DRIVER __qa_eval__\n// URLSession\n');
    const bad = checkIosProject(dst);
    assert.ok(bad.errors.some((e) => e.includes('App Group group.app.yanjian.mobile missing')));
    assert.ok(bad.errors.some((e) => e.includes('QA driver endpoint code')));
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
    const worker = path.join(dst, 'entry/src/main/ets/host/NetworkTask.ets');
    const cleanWorker = fs.readFileSync(worker, 'utf8');
    fs.writeFileSync(worker, cleanWorker.replace('taskpool.execute(runRequest, ', 'runRequest('));
    assert.ok(checkHarmonyProject(dst).errors.some((e) => e.includes('TaskPool')));
    fs.writeFileSync(worker, cleanWorker);
    const net = path.join(dst, 'entry/src/main/ets/host/NetBridge.ets');
    const cleanNet = fs.readFileSync(net, 'utf8');
    fs.writeFileSync(net, cleanNet.replace('await requestInBackground(url, options, true)', 'await http.createHttp().request(url, options)'));
    assert.ok(checkHarmonyProject(dst).errors.some((e) => e.includes('TaskPool')));
    fs.writeFileSync(net, cleanNet);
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
    const doc = path.join(dst, 'entry/src/main/ets/host/BackupDocument.ets');
    const cleanDoc = fs.readFileSync(doc, 'utf8');
    fs.writeFileSync(doc, cleanDoc.replace('.save(options)', '.select(options)'));
    assert.ok(checkHarmonyProject(dst).errors.some((e) => e.includes('system save picker')));
    fs.writeFileSync(doc, cleanDoc);
  const idxSrcP = path.join(dst, 'entry/src/main/ets/pages/Index.ets');
  const cleanIdx = fs.readFileSync(idxSrcP, 'utf8');
  fs.writeFileSync(idxSrcP, cleanIdx + '\nwebview.WebviewController.setWebDebuggingAccess(true);\n');
  assert.ok(checkHarmonyProject(dst).errors.some((e) => e.includes('setWebDebuggingAccess')));
  fs.writeFileSync(idxSrcP, cleanIdx.replace('if (BuildProfile.DEBUG) {', 'if (true) {'));
  assert.ok(checkHarmonyProject(dst).errors.some((e) => e.includes('setWebDebuggingAccess')));
  fs.writeFileSync(idxSrcP, cleanIdx);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('build-ios-device-ipa payload cleanup, plist normalization and bundle/IPA validators (cross-platform pure mock)', () => {
  return (async () => {
  const {
    cleanPayloadCopy,
    validateUnsignedDeviceApp,
    assertIpaZipEntries,
    buildIosUnsignedDeviceIpa,
    readPlistJson,
  } = await import('../../scripts/build-ios-device-ipa.mjs');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-ipa-unit-'));
  const plists = new Map();
  const okExec = (cmd, args, opts) => {
    if (cmd === 'plutil') {
      if (args[0] === '-convert' && args[1] === 'json') {
        const plistPath = args[args.length - 1];
        if (!plists.has(plistPath)) throw new Error('mock plutil missing entry for ' + plistPath);
        return JSON.stringify(plists.get(plistPath));
      }
      if (args[0] === '-convert' && args[1] === 'xml1') {
        const tmpJson = args[2];
        const outIdx = args.indexOf('-o');
        const dest = outIdx >= 0 ? args[outIdx + 1] : tmpJson.replace(/\.json$/, '');
        plists.set(dest, JSON.parse(fs.readFileSync(tmpJson, 'utf8')));
        return '';
      }
      throw new Error('unexpected plutil args: ' + args.join(' '));
    }
    if (cmd === 'file') return 'Mach-O 64-bit executable arm64\n';
    if (cmd === 'xcrun') return 'cmd LC_BUILD_VERSION\n platform IOS\n';
    if (cmd === 'unzip') {
      return [
        'Payload/YanjianMobile.app/YanjianMobile',
        'Payload/YanjianMobile.app/PlugIns/YanjianShare.appex/YanjianShare',
        'Payload/YanjianMobile.app/Assets.car',
        'Payload/YanjianMobile.app/PlugIns/YanjianShare.appex/Assets.car',
      ].join('\n');
    }
    return '';
  };

  try {
    const srcApp = path.join(tmp, 'src', 'YanjianMobile.app');
    const shareApp = path.join(srcApp, 'PlugIns', 'YanjianShare.appex');
    fs.mkdirSync(path.join(srcApp, '_CodeSignature'), { recursive: true });
    fs.mkdirSync(path.join(shareApp, '_CodeSignature'), { recursive: true });
    fs.writeFileSync(path.join(srcApp, '_CodeSignature', 'CodeResources'), 'x');
    fs.writeFileSync(path.join(srcApp, 'embedded.mobileprovision'), 'profile');
    fs.writeFileSync(path.join(shareApp, 'embedded.mobileprovision'), 'profile');
    fs.writeFileSync(path.join(srcApp, 'Assets.car'), 'car');
    fs.writeFileSync(path.join(shareApp, 'Assets.car'), 'car');
    fs.writeFileSync(path.join(srcApp, 'YanjianMobile'), 'binary-main');
    fs.writeFileSync(path.join(shareApp, 'YanjianShare'), 'binary-ext');

    for (const dir of [srcApp, shareApp]) {
      fs.writeFileSync(path.join(dir, 'Info.plist'), 'xml-placeholder');
      plists.set(path.join(dir, 'Info.plist'), {
        CFBundleSupportedPlatforms: ['iPhoneSimulator'],
        DTPlatformName: 'iphonesimulator',
        CFBundleShortVersionString: '0.7.2',
      });
    }

    const stageDir = path.join(tmp, 'stage');
    const payloadApp = path.join(stageDir, 'Payload', 'YanjianMobile.app');
    plists.set(path.join(payloadApp, 'Info.plist'), { CFBundleSupportedPlatforms: ['iPhoneOS'] });
    plists.set(path.join(payloadApp, 'PlugIns/YanjianShare.appex/Info.plist'), { CFBundleSupportedPlatforms: ['iPhoneOS'] });

    cleanPayloadCopy(srcApp, stageDir, okExec);
    assert.ok(validateUnsignedDeviceApp(payloadApp, { execFileImpl: okExec }));
    assert.deepEqual(readPlistJson(path.join(payloadApp, 'Info.plist'), okExec).CFBundleSupportedPlatforms, ['iPhoneOS']);
    assert.equal(readPlistJson(path.join(payloadApp, 'PlugIns/YanjianShare.appex/Info.plist'), okExec).DTPlatformName, 'iphoneos');
    assert.ok(!fs.existsSync(path.join(payloadApp, '_CodeSignature')));
    assert.ok(!fs.existsSync(path.join(payloadApp, 'embedded.mobileprovision')));

    const execFor = (over = {}) => (cmd, args, opts) => {
      if (over.file && cmd === 'file') return over.file;
      if (over.vtool && cmd === 'xcrun') return over.vtool;
      if (over.zip && cmd === 'unzip') return over.zip;
      return okExec(cmd, args, opts);
    };

    assert.throws(() => validateUnsignedDeviceApp(payloadApp, { execFileImpl: execFor({ file: 'Mach-O x86_64 arm64' }) }), /arm64/);
    assert.throws(() => validateUnsignedDeviceApp(payloadApp, { execFileImpl: execFor({ vtool: 'platform IOSSIMULATOR' }) }), /IOSSIMULATOR|IOS/);

    fs.appendFileSync(path.join(payloadApp, 'YanjianMobile'), 'invalid qa eval header');
    assert.throws(() => validateUnsignedDeviceApp(payloadApp, { execFileImpl: okExec }), /QA eval/);
    fs.writeFileSync(path.join(payloadApp, 'YanjianMobile'), 'binary-main');
    fs.appendFileSync(path.join(payloadApp, 'YanjianMobile'), 'yanjian-mobile-qa-demo');
    assert.throws(() => validateUnsignedDeviceApp(payloadApp, { execFileImpl: okExec }), /QA repo/);
    fs.writeFileSync(path.join(payloadApp, 'YanjianMobile'), 'binary-main');
    fs.appendFileSync(path.join(payloadApp, 'YanjianMobile'), '/Users' + '/builder/repo/Objects-normal/arm64/a.o');
    assert.throws(() => validateUnsignedDeviceApp(payloadApp, { execFileImpl: okExec }), /local build path/);
    fs.writeFileSync(path.join(payloadApp, 'YanjianMobile'), 'binary-main');

    fs.mkdirSync(path.join(payloadApp, '_CodeSignature'), { recursive: true });
    assert.throws(() => validateUnsignedDeviceApp(payloadApp, { execFileImpl: okExec }), /_CodeSignature|must not exist/);
    fs.rmSync(path.join(payloadApp, '_CodeSignature'), { recursive: true, force: true });
    fs.writeFileSync(path.join(payloadApp, 'embedded.mobileprovision'), 'p');
    assert.throws(() => validateUnsignedDeviceApp(payloadApp, { execFileImpl: okExec }), /must not exist/);
    fs.rmSync(path.join(payloadApp, 'embedded.mobileprovision'));

    const plistMain = path.join(payloadApp, 'Info.plist');
    const badPlist = { ...plists.get(plistMain), CFBundleSupportedPlatforms: ['iPhoneSimulator'] };
    plists.set(plistMain, badPlist);
    assert.throws(() => validateUnsignedDeviceApp(payloadApp, { execFileImpl: okExec }), /CFBundleSupportedPlatforms/);
    plists.set(plistMain, { ...plists.get(plistMain), CFBundleSupportedPlatforms: ['iPhoneOS'] });

    assert.throws(() => assertIpaZipEntries('/nonexistent.ipa', okExec), /not produced/);
    const dummyIpa = path.join(tmp, 'dummy.ipa');
    fs.writeFileSync(dummyIpa, 'zip');
    assert.throws(() => assertIpaZipEntries(dummyIpa, execFor({ zip: 'Payload/other' })), /missing required/);
    assert.throws(() => assertIpaZipEntries(dummyIpa, execFor({ zip: okExec('unzip', ['-l', dummyIpa]) + '\nPayload/YanjianMobile.app/_CodeSignature/CodeResources' })), /must not contain signing/);
    assert.ok(assertIpaZipEntries(dummyIpa, okExec));

    assert.throws(() => buildIosUnsignedDeviceIpa({ qa: true }), /QA driver/);
    const badPlistDir = path.join(tmp, 'no-plist-app');
    fs.mkdirSync(badPlistDir, { recursive: true });
    assert.throws(() => cleanPayloadCopy(badPlistDir, path.join(tmp, 'stage2'), okExec), /Missing Info.plist/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  })();
});

test('ShareQueueStore.swift compiles with swiftc and handles both App Group and missing-container fallback on macOS', { timeout: 90000, skip: process.platform !== 'darwin' ? 'requires macOS swiftc toolchain' : false }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-swift-store-'));
  try {
    const root = path.resolve(import.meta.dirname, '../..');
    const storeSwift = path.join(root, 'apps/mobile/ios/Sources/ShareQueueStore.swift');
    const driverPath = path.join(tmp, 'main.swift');
    const exe = path.join(tmp, 'store-test');
    const dataDir = path.join(tmp, 'queue-data');
    fs.mkdirSync(dataDir, { recursive: true });
    const swift = [
      'import Foundation',
      'func fail(_ m: String) -> Never { FileHandle.standardError.write((m + "\\n").data(using: .utf8)!); exit(1) }',
      'let u = URL(fileURLWithPath: CommandLine.arguments[1])',
      'ShareQueueStore.containerURLProvider = { u }',
      'if !ShareQueueStore.isAvailable { fail("expected available") }',
      'let a1 = ShareQueueStore.append(urls: ["Read https://example.org/a, and http://ignored.test/b", "https://example.org/a"])',
      'if a1 != 1 { fail("expected 1 new unique https url, got \\(a1)") }',
      'let a2 = ShareQueueStore.append(urls: ["https://example.org/c."])',
      'if a2 != 1 { fail("expected trailing dot stripped, got \\(a2)") }',
      'if ShareQueueStore.pendingCount() != 2 { fail("expected pending 2") }',
      'let d = ShareQueueStore.drain()',
      'if d.count != 2 || ShareQueueStore.pendingCount() != 0 { fail("drain mismatch") }',
      'ShareQueueStore.containerURLProvider = { nil }',
      'if ShareQueueStore.isAvailable { fail("expected unavailable when nil") }',
      'if ShareQueueStore.append(urls: ["https://example.org/x"]) != 0 { fail("append must be 0 without container") }',
      'if ShareQueueStore.pendingCount() != 0 { fail("pending must be 0 without container") }',
      'if !ShareQueueStore.drain().isEmpty { fail("drain must be empty without container") }',
      'print("SWIFT_STORE_TEST_OK")',
      '',
    ].join('\n');
    fs.writeFileSync(driverPath, swift);
    execFileSync('xcrun', ['swiftc', storeSwift, driverPath, '-o', exe], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 80000 });
    const out = execFileSync(exe, [dataDir], { encoding: 'utf8', timeout: 10000 });
    assert.ok(String(out).includes('SWIFT_STORE_TEST_OK'));
    assert.equal(fs.readdirSync(dataDir).filter((f) => f.endsWith('.json')).length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
