#!/usr/bin/env node
// Cross-layer & static checks for native mobile shells (zero extra npm dependencies).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

export function stripJson5(text) {
  let out = '';
  let inStr = false, q = '', esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], nx = text[i + 1];
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === q) inStr = false;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = true; q = ch; out += ch; continue; }
    if (ch === '/' && nx === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (ch === '/' && nx === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i++; continue; }
    out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

function readJson5(p) {
  return JSON.parse(stripJson5(fs.readFileSync(p, 'utf8')));
}

export function checkHarmonyProject(projDir = path.join(root, 'apps/mobile/harmonyos')) {
  const errors = [];
  const bp = readJson5(path.join(projDir, 'build-profile.json5'));
  if (!bp.app || !Array.isArray(bp.app.signingConfigs) || bp.app.signingConfigs.length !== 0) {
    errors.push('harmony build-profile.json5 must keep signingConfigs empty in source');
  }
  const mod = readJson5(path.join(projDir, 'entry/src/main/module.json5'));
  const perms = (mod.module.requestPermissions || []).map((p) => p.name).sort();
  if (JSON.stringify(perms) !== JSON.stringify(['ohos.permission.INTERNET'])) {
    errors.push('harmony module.json5 requestPermissions must be INTERNET only, got ' + JSON.stringify(perms));
  }
  const extAbilities = mod.module.extensionAbilities || [];
  const watchExt = extAbilities.find((e) => e && e.type === 'workScheduler' && e.name === 'InboxWatchWork');
  const indexEtsSrc = fs.readFileSync(path.join(projDir, 'entry/src/main/ets/pages/Index.ets'), 'utf8');
  const debugWebDebugPattern = /if\s*\(BuildProfile\.DEBUG\)\s*\{\s*webview\.WebviewController\.setWebDebuggingAccess\(true\);?\s*\}/g;
  const debugBlocks = indexEtsSrc.match(debugWebDebugPattern) || [];
  const withoutDebugBlock = indexEtsSrc.replace(debugWebDebugPattern, '');
  if (debugBlocks.length !== 1 || withoutDebugBlock.includes('setWebDebuggingAccess')) {
    errors.push('Harmony setWebDebuggingAccess must exist exactly once inside if (BuildProfile.DEBUG) guard only');
  }
  if (!watchExt || !fs.existsSync(path.join(projDir, 'entry/src/main/ets/work/InboxWatchWork.ets')) || !fs.existsSync(path.join(projDir, 'entry/src/main/ets/host/InboxWatchRunner.ets'))) {
    errors.push('harmony InboxWatchWork WorkScheduler extensionAbility declaration or sources missing');
  }
  if (mod.module.abilities?.[0]?.bundleName || mod.module.bundleName) {
    errors.push('unexpected module-level bundle override');
  }

  const hostFile = path.join(projDir, 'entry/src/main/ets/host/MobileHost.ets');
  const indexFile = path.join(projDir, 'entry/src/main/ets/pages/Index.ets');
  const sendSkill = ((mod.module.abilities || [])[0]?.skills || []).find((s) => (s.actions || []).includes('ohos.want.action.sendData'));
  const sendUtds = sendSkill ? (sendSkill.uris || []).map((u) => u.utd).filter(Boolean) : [];
  if (!sendSkill || !sendUtds.includes('general.text') || !sendUtds.includes('general.hyperlink')) {
    errors.push('harmony sendData skill must declare utd general.text and general.hyperlink (MIME type-only is not matched by Share Kit)');
  }
  if (sendSkill && (sendSkill.uris || []).some((u) => !u.utd)) {
    errors.push('harmony sendData uris must all use utd field');
  }
  const hostSrc = fs.readFileSync(hostFile, 'utf8');
  const hostSource = (file) => fs.readFileSync(path.join(path.dirname(hostFile), file), 'utf8');
  const network = hostSource('NetworkTask.ets');
  const callers = [hostSource('NetBridge.ets'), hostSource('InboxWatchRunner.ets')];
  if (!/@Concurrent\s+async function runRequest\b/.test(network) ||
      !network.includes('taskpool.execute(runRequest,') ||
      !network.includes('client.destroy()') ||
      callers.some((source) => source.includes('http.createHttp()') || !source.includes('await requestInBackground('))) {
    errors.push('Harmony HTTP must dispatch requests to TaskPool and dispose the client there');
  }
  const backup = hostSource('BackupDocument.ets');
  if (!hostSrc.includes('await saveBackup(') || !backup.includes('new picker.DocumentViewPicker(context).save(') ||
      !backup.includes('fs.open(uris[0],') || !backup.includes('await fs.fsync(')) {
    errors.push('Harmony backup export must write the selected document through the system save picker');
  }
  const idxSrc = fs.readFileSync(indexFile, 'utf8');
  const combined = hostSrc + '\n' + idxSrc;
  if (!hostSrc.includes('systemShare.getSharedData')) errors.push('MobileHost must parse sendData via systemShare.getSharedData');

  // Commands invoked from TS must all exist as native switch cases.
  const bridgeSrc = fs.readFileSync(path.join(root, 'lib/platform/mobile/bridge.ts'), 'utf8');
  const arrMatch = bridgeSrc.match(/export const MOBILE_BRIDGE_COMMANDS\s*=\s*(\[[\s\S]*?\])\s*as const;/);
  if (!arrMatch) throw new Error('MOBILE_BRIDGE_COMMANDS array not found');
  const cmdList = [...arrMatch[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  for (const cmd of cmdList) {
    if (!hostSrc.includes(`case '${cmd}':`)) errors.push('TS bridge command missing in HarmonyOS MobileHost switch: ' + cmd);
  }
  const tsCmds = new Set(cmdList);

  const proxyName = bridgeSrc.match(/BRIDGE_PROXY_NAME\s*=\s*'([^']+)'/)?.[1];
  const evtName = bridgeSrc.match(/BRIDGE_RESULT_EVENT\s*=\s*'([^']+)'/)?.[1];
  if (!proxyName || !idxSrc.includes("name: '" + proxyName + "'")) errors.push('Native bridge proxy name mismatch');
  if (!evtName || !hostSrc.includes(evtName)) errors.push('Native bridge result event name mismatch');
  if (!idxSrc.includes('https://yanjian.local/index.html')) errors.push('HarmonyOS host missing virtual package URL');

  return { errors, checkedCommands: tsCmds.size };
}

export function readTsBridgeCommands(bridgeSrc = fs.readFileSync(path.join(root, 'lib/platform/mobile/bridge.ts'), 'utf8')) {
  const arrMatch = bridgeSrc.match(/export const MOBILE_BRIDGE_COMMANDS\s*=\s*(\[[\s\S]*?\])\s*as const;/);
  if (!arrMatch) throw new Error('MOBILE_BRIDGE_COMMANDS array not found');
  return [...arrMatch[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

export function checkAndroidProject(projDir = path.join(root, 'apps/mobile/android')) {
  const errors = [];
  const manifest = fs.readFileSync(path.join(projDir, 'app/src/main/AndroidManifest.xml'), 'utf8');
  const perms = [...manifest.matchAll(/<uses-permission\b[^>]*android:name="([^"]+)"/g)].map((m) => m[1]).sort();
  if (JSON.stringify(perms) !== JSON.stringify(['android.permission.ACCESS_NETWORK_STATE', 'android.permission.INTERNET', 'android.permission.POST_NOTIFICATIONS', 'android.permission.RECEIVE_BOOT_COMPLETED'])) {
    errors.push('Android Manifest permissions must be ACCESS_NETWORK_STATE + INTERNET + POST_NOTIFICATIONS + RECEIVE_BOOT_COMPLETED only, got ' + JSON.stringify(perms));
  }
  if (!manifest.includes('android:usesCleartextTraffic="false"') || !manifest.includes('android:allowBackup="false"')) {
    errors.push('Android Manifest must set usesCleartextTraffic=false and allowBackup=false');
  }

  const gradleFiles = [path.join(projDir, 'build.gradle'), path.join(projDir, 'app/build.gradle')];
  for (const gf of gradleFiles) {
    if (!fs.existsSync(gf)) continue;
    const src = fs.readFileSync(gf, 'utf8');
    if (/storePassword\s+['"][^'"]+['"]/.test(src) || /keyPassword\s+['"][^'"]+['"]/.test(src)) {
      errors.push('Android gradle file contains non-empty password literal: ' + path.basename(gf));
    }
  }

  const javaDir = path.join(projDir, 'app/src/main/java/app/yanjian/mobile');
  const nbSrc = fs.readFileSync(path.join(javaDir, 'NativeBridge.java'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(javaDir, 'MainActivity.java'), 'utf8');
  const cmdIdx = nbSrc.indexOf('COMMANDS.add(c)');
  const arrStart = cmdIdx >= 0 ? nbSrc.lastIndexOf('new String[]{', cmdIdx) : -1;
  const nativeCmds = arrStart >= 0 && cmdIdx > arrStart
    ? [...nbSrc.slice(arrStart, cmdIdx).matchAll(/"([^"]+)"/g)].map((m) => m[1])
    : [];
  const cmdList = readTsBridgeCommands();
  if (!nativeCmds.length) errors.push('Android NativeBridge COMMANDS list not found');
  for (const cmd of cmdList) {
    if (!nativeCmds.includes(cmd)) errors.push('TS bridge command missing in Android COMMANDS: ' + cmd);
  }
  for (const cmd of nativeCmds) {
    if (!cmdList.includes(cmd)) errors.push('Android COMMANDS has extra unknown command: ' + cmd);
  }

  const bridgeTs = fs.readFileSync(path.join(root, 'lib/platform/mobile/bridge.ts'), 'utf8');
  const proxyName = bridgeTs.match(/BRIDGE_PROXY_NAME\s*=\s*'([^']+)'/)?.[1] || '';
  const evtName = bridgeTs.match(/BRIDGE_RESULT_EVENT\s*=\s*'([^']+)'/)?.[1] || '';
  if (!proxyName || !mainSrc.includes('"' + proxyName + '"')) errors.push('Android bridge proxy name mismatch');
  if (!evtName || !nbSrc.includes("'" + evtName + "'")) errors.push('Android bridge result event name mismatch');
  if (!mainSrc.includes('https://yanjian.local')) errors.push('Android host missing virtual package URL');
  if (!mainSrc.includes('mainWebView.setWebChromeClient(new BackupChooser())') ||
      !mainSrc.includes('onShowFileChooser(') || !mainSrc.includes('Intent.ACTION_OPEN_DOCUMENT') ||
      !mainSrc.includes('DocumentsContract.isDocumentUri(') || !mainSrc.includes('onActivityResult(')) {
    errors.push('Android backup picker must open a single document in the local WebView');
  }
  if (!mainSrc.includes('Intent.ACTION_CREATE_DOCUMENT') || !mainSrc.includes('Intent.FLAG_GRANT_WRITE_URI_PERMISSION') ||
      !nbSrc.includes('openOutputStream(')) {
    errors.push('Android backup export must use the system save picker and its write grant');
  }
  if (!mainSrc.includes('setAllowFileAccess(false)') || !mainSrc.includes('setAllowContentAccess(false)') ||
      /setAllow(?:Content|File)Access\s*\(\s*true\s*\)/.test(mainSrc)) {
    errors.push('Android WebView must keep file and content URL access disabled');
  }
  if (!manifest.includes('ReminderReceiver') || !fs.existsSync(path.join(javaDir, 'ReminderReceiver.java')) || !fs.existsSync(path.join(javaDir, 'NotificationBridge.java'))) errors.push('Android ReminderReceiver or NotificationBridge missing');
  if (!manifest.includes('InboxWatchService') || !fs.existsSync(path.join(javaDir, 'InboxWatchService.java')) || !fs.existsSync(path.join(javaDir, 'InboxWatchRunner.java'))) errors.push('Android InboxWatchService/InboxWatchRunner missing');
  const receiverSrc = fs.readFileSync(path.join(javaDir, 'ReminderReceiver.java'), 'utf8');
  if (!receiverSrc.includes('scheduleSingleTimeFromPrefs')) errors.push('Android ReminderReceiver must re-arm only its own time slot via scheduleSingleTimeFromPrefs (never reset all slots on fire)');

  return { errors, checkedCommands: nativeCmds.length };
}

export function checkIosProject(projDir = path.join(root, 'apps/mobile/ios')) {
  const errors = [];
  const plistXml = fs.readFileSync(path.join(projDir, 'Info.plist'), 'utf8');
  if (!plistXml.includes('<string>app.yanjian.mobile</string>') || !plistXml.includes('<key>UIApplicationSceneManifest</key>')) {
    errors.push('iOS Info.plist missing bundle id app.yanjian.mobile or UIScene manifest');
  }
  if (plistXml.includes('<key>NSAllowsArbitraryLoads</key>\n        <true/>')) {
    errors.push('iOS Info.plist must not enable NSAllowsArbitraryLoads');
  }

  const srcDir = path.join(projDir, 'Sources');
  const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.swift'));
  const readSrc = (name) => fs.readFileSync(path.join(srcDir, name), 'utf8');
  const bridgeSrc = readSrc('NativeBridge.swift');
  const vcSrc = readSrc('ViewController.swift');
  const lbSrc = readSrc('LoopbackServer.swift');
  const combinedSrc = files.map(readSrc).join('\n');

  const cmdList = readTsBridgeCommands();
  const allowBlock = bridgeSrc.slice(bridgeSrc.indexOf('allowedCommands: Set<String>'), bridgeSrc.indexOf('weak var mainWebView'));
  const nativeCmds = [...allowBlock.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  for (const cmd of cmdList) {
    if (!nativeCmds.includes(cmd) || !bridgeSrc.includes(`case "${cmd}":`)) errors.push('TS bridge command missing in iOS NativeBridge allowedCommands or switch case: ' + cmd);
  }
  for (const nc of nativeCmds) {
    if (!cmdList.includes(nc)) errors.push('iOS allowedCommands has extra unknown command: ' + nc);
  }
  if (!vcSrc.includes('window.YanjianNative') || !vcSrc.includes('name: "yanjianNative"') || !bridgeSrc.includes('message.name == "yanjianNative"')) {
    errors.push('iOS bridge proxy name mismatch with window.YanjianNative contract');
  }
  if (!bridgeSrc.includes('yanjian-native-result')) errors.push('iOS bridge result event name mismatch');
  if (!lbSrc.includes('inet_addr("127.0.0.1")') || !lbSrc.includes('Darwin.bind(')) {
    errors.push('iOS LoopbackServer must bind explicitly to 127.0.0.1 via kernel socket bind');
  }
  if (!lbSrc.includes('#if YANJIAN_QA_DRIVER')) errors.push('iOS QA eval handler must be compile-gated by YANJIAN_QA_DRIVER');
  if (!bridgeSrc.includes('UIDocumentPickerViewController(forExporting: [source], asCopy: true)') ||
      !bridgeSrc.includes('documentPickerWasCancelled') ||
      !bridgeSrc.includes('defer { try? FileManager.default.removeItem(at: folder) }')) {
    errors.push('iOS backup export must copy through Files, handle cancellation and remove temporary data');
  }
  const nbNotifSrc = readSrc('NotificationBridge.swift');
  if (!nbNotifSrc.includes('UNUserNotificationCenter') || !nbNotifSrc.includes('unsupported-background-check')) errors.push('iOS NotificationBridge must report unsupported-background-check and support UNUserNotificationCenter');

  const pbx = fs.readFileSync(path.join(projDir, 'YanjianMobile.xcodeproj/project.pbxproj'), 'utf8');
  for (const f of files) {
    if (!pbx.includes('path = ' + f + ';') && !pbx.includes(f)) errors.push('Swift source file missing from project.pbxproj: ' + f);
  }
  if (/DEVELOPMENT_TEAM\s*=\s*[^;\s]+;/.test(pbx)) errors.push('iOS project.pbxproj must not hardcode personal DEVELOPMENT_TEAM');
  if (/\b[A-Z0-9]{10}\.app\.yanjian\.mobile\b/.test(pbx) || /@gmail\.com|@qq\.com|@outlook\.com/.test(combinedSrc + pbx)) {
    errors.push('iOS source/project contains hardcoded personal team-prefixed app id or email');
  }

  if (!pbx.includes('app.yanjian.mobile.ShareExtension') || !pbx.includes('YanjianShare.appex') || !pbx.includes('com.apple.product-type.app-extension')) {
    errors.push('iOS Share Extension target YanjianShare (.appex, app.yanjian.mobile.ShareExtension) missing from project.pbxproj');
  }
  if (!pbx.includes('Embed App Extensions') || !pbx.includes('ShareQueueStore.swift') || !pbx.includes('ShareViewController.swift')) {
    errors.push('iOS Share Extension embed phase or source build files missing from project.pbxproj');
  }
  if (!pbx.includes('CODE_SIGN_ENTITLEMENTS = YanjianMobile.entitlements;') || !pbx.includes('CODE_SIGN_ENTITLEMENTS = ShareExtension/Share.entitlements;')) {
    errors.push('iOS main app and share extension must both reference their entitlements files');
  }
  const shareDir = path.join(projDir, 'ShareExtension');
  for (const name of ['Info.plist', 'Share.entitlements', 'ShareViewController.swift']) {
    if (!fs.existsSync(path.join(shareDir, name))) errors.push('iOS ShareExtension missing file: ' + name);
  }
  for (const rel of ['YanjianMobile.entitlements', 'ShareExtension/Share.entitlements']) {
    const fp = path.join(projDir, rel);
    if (fs.existsSync(fp) && !fs.readFileSync(fp, 'utf8').includes('group.app.yanjian.mobile')) {
      errors.push('App Group group.app.yanjian.mobile missing in ' + rel);
    }
  }
  const sharePlistPath = path.join(shareDir, 'Info.plist');
  if (fs.existsSync(sharePlistPath)) {
    const sharePlist = fs.readFileSync(sharePlistPath, 'utf8');
    if (!sharePlist.includes('com.apple.share-services') || !sharePlist.includes('NSExtensionPrincipalClass') || !sharePlist.includes('NSExtensionActivationSupportsWebURLWithMaxCount')) {
      errors.push('ShareExtension Info.plist missing NSExtension activation/principal config');
    }
  }
  const shareSwiftPath = path.join(shareDir, 'ShareViewController.swift');
  if (fs.existsSync(shareSwiftPath)) {
    const shareSwift = fs.readFileSync(shareSwiftPath, 'utf8');
    if (shareSwift.includes('YANJIAN_QA_DRIVER') || shareSwift.includes('__qa_eval__') || shareSwift.includes('invalid qa eval header')) {
      errors.push('ShareExtension must never contain QA driver endpoint code');
    }
    if (shareSwift.includes('import Network') || shareSwift.includes('URLSession')) {
      errors.push('ShareExtension must only write shared queue locally (no direct network requests)');
    }
  }
  if (!fs.existsSync(path.join(srcDir, 'ShareQueueStore.swift')) || !bridgeSrc.includes('ShareQueueStore.drain()')) {
    errors.push('iOS share.consume must drain ShareQueueStore App Group queue');
  }

  return { errors, checkedCommands: nativeCmds.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const r = checkHarmonyProject();
  const ra = checkAndroidProject();
  const ri = checkIosProject();
  const allErrors = [...r.errors, ...ra.errors, ...ri.errors];
  if (allErrors.length) {
    for (const e of allErrors) console.error('mobile-project check failed:', e);
    process.exit(1);
  }
  console.log(`mobile-project check passed (harmony ${r.checkedCommands} + android ${ra.checkedCommands} + ios ${ri.checkedCommands} bridge commands aligned, minimal permissions, no source signing secrets or personal IDs).`);
}
