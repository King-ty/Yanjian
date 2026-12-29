import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractPrivacyText, readPrivacyHtmlText, writeHarmonyPrivacyText } from '../../scripts/privacy-text.mjs';
import { prepareMobileBundle } from '../../scripts/prepare-mobile.mjs';
import { PRIVACY_POLICY_URL, PRIVACY_POLICY_VERSION } from '../../lib/app/privacy-policy.ts';

test('extractPrivacyText converts policy HTML blocks cleanly without HTML tags or broken Chinese lines', () => {
  const html = fs.readFileSync('web/public/privacy.html', 'utf8');
  const text = extractPrivacyText(html);
  assert.ok(text.includes('研笺（Yanjian）隐私政策'));
  assert.ok(text.includes('生效日期：' + PRIVACY_POLICY_VERSION));
  assert.ok(text.includes('• 本机演示模式数据（可选）'));
  assert.ok(text.includes('• GitHub 登录令牌'));
  assert.ok(text.includes('断开并清除本机 Token'));
  assert.ok(text.includes('删除个人令牌'));
  assert.ok(!text.includes('<li') && !text.includes('<p>'));
  assert.ok(text.length > 800);

  const custom = extractPrivacyText('<body><p>A &amp; B</p><ul><li>one</li><li>two</li></ul></body>');
  assert.equal(custom, 'A & B\n\n• one\n• two\n');
});

test('privacy version and URL constants align across policy HTML and HarmonyOS Index.ets', () => {
  const html = fs.readFileSync('web/public/privacy.html', 'utf8');
  const m = /生效日期：(\d{4}-\d{2}-\d{2})/.exec(html);
  assert.ok(m);
  assert.equal(PRIVACY_POLICY_VERSION, m[1]);
  assert.equal(PRIVACY_POLICY_URL, 'https://king-ty.github.io/Yanjian/privacy.html');

  const ets = fs.readFileSync('apps/mobile/harmonyos/entry/src/main/ets/pages/Index.ets', 'utf8');
  assert.ok(ets.includes(`const PRIVACY_VERSION: string = '${PRIVACY_POLICY_VERSION}';`));
  assert.ok(ets.includes(`const PRIVACY_URL: string = '${PRIVACY_POLICY_URL}';`));
  const appear = ets.slice(ets.indexOf('aboutToAppear(): void {'), ets.indexOf('private abilityContext():'));
  assert.ok(!appear.includes('MobileHost.initialize'), 'MobileHost not initialized before consent');
  assert.ok(!appear.includes('Web({'), 'no WebView built in aboutToAppear');
  const enter = ets.slice(ets.indexOf('private enterApp('), ets.indexOf('private openPrivacyWeb('));
  assert.ok(enter.includes('MobileHost.initialize(ctx)') && enter.indexOf('MobileHost.initialize(ctx)') < enter.indexOf('this.privacyAccepted = true'));
  assert.ok(ets.includes('if (this.privacyAccepted) {'));
  assert.ok(ets.includes('terminateSelf()'));
  assert.ok(ets.includes("getRawFileContentSync('privacy.txt')"));
  assert.ok(ets.includes('PRIVACY_SUMMARY'));
  assert.ok(ets.includes('新连接请填写个人令牌、私有仓库和分支'));
});

test('prepareMobileBundle and writeHarmonyPrivacyText produce rawfile/privacy.txt for HarmonyOS only', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-privacy-test-'));
  try {
    const src = path.join(tmp, 'dist');
    fs.mkdirSync(path.join(src, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(src, 'index.html'), '<html><head><meta name="yanjian-platform" content="mobile"><meta http-equiv="Content-Security-Policy" content="script-src \'self\'"></head><body><script src="./assets/a.js"></script></body></html>');
    fs.writeFileSync(path.join(src, 'assets/a.js'), 'console.log(1)');

    const destHm = path.join(tmp, 'hm', 'rawfile', 'web');
    const rHm = prepareMobileBundle({ sourceDir: src, target: 'harmonyos', destDir: destHm });
    assert.ok(rHm.privacyTxt.endsWith('rawfile/privacy.txt'));
    const txt = fs.readFileSync(path.join(tmp, 'hm', 'rawfile', 'privacy.txt'), 'utf8');
    assert.ok(txt.includes('隐私政策') && txt.length > 1000);

    const destAndroid = path.join(tmp, 'android', 'assets', 'mobile-web');
    // android target with custom dest name mobile-web must pass assertSafeMobileDest
    const rAn = prepareMobileBundle({ sourceDir: src, target: 'android', destDir: destAndroid });
    assert.equal(rAn.privacyTxt, null);

    const customHtml = path.join(tmp, 'small.html');
    fs.writeFileSync(customHtml, '<body><p>短</p></body>');
    assert.throws(() => writeHarmonyPrivacyText(path.join(tmp, 'x', 'web'), customHtml), /unexpectedly short/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  assert.ok(readPrivacyHtmlText().length > 1000);
});
