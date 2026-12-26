#!/usr/bin/env node
// Android local-notification QA on explicit emulator only (never physical devices, zero Mac mouse/keyboard events).
// Uses CDP inside WebView + device-internal `adb shell input tap` / uiautomator on emulator only.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { connectWebView, adb, getAdbPath } from './android-cdp.mjs';
import { buildShareCandidate } from '../../lib/app/share-submit.ts';

const SERIAL = process.env.QA_ANDROID_SERIAL || 'emulator-5562';
if (!/^emulator-\d+$/.test(SERIAL)) throw new Error('QA_ANDROID_SERIAL must be emulator-<port>');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT_DIR = path.join(ROOT, 'test-results/mobile-qa');
fs.mkdirSync(OUT_DIR, { recursive: true });

const QA_REPO = process.env.YANJIAN_QA_REPO || 'King-ty/yanjian-mobile-qa-20261226';
const QA_REPO_ID = Number(process.env.YANJIAN_QA_REPO_ID || '1512160436');
const FORMAL_REPO = process.env.YANJIAN_FORMAL_REPO || 'King-ty/research-desk';
const PKG = 'app.yanjian.mobile';
const APK = path.join(ROOT, 'apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function ghApi(p, args = []) {
  return execFileSync('gh', ['api', p, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trim();
}
function shot(name) {
  const buf = execFileSync(getAdbPath(), ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 32 * 1024 * 1024 });
  const p = path.join(OUT_DIR, name + '.png');
  fs.writeFileSync(p, buf);
  return p;
}
function uiDump() {
  try {
    adb(SERIAL, ['shell', 'uiautomator', 'dump', '/sdcard/yj-ui.xml']);
    const xml = execFileSync(getAdbPath(), ['-s', SERIAL, 'exec-out', 'cat', '/sdcard/yj-ui.xml'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    return xml;
  } catch {
    return '';
  }
}
function boundsCenter(xml, predicate) {
  const nodes = xml.split('<node');
  for (const n of nodes) {
    if (!predicate(n)) continue;
    const m = n.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (m) {
      const x1 = Number(m[1]), y1 = Number(m[2]), x2 = Number(m[3]), y2 = Number(m[4]);
      return [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)];
    }
  }
  return null;
}
function dumpsysNotification() {
  return adb(SERIAL, ['shell', 'dumpsys', 'notification', '--noredact']);
}
function hasActiveDailyAlarm() {
  const dump = adb(SERIAL, ['shell', 'dumpsys', 'alarm']);
  return dump.split('\n').some((l) => l.includes('Alarm{') && l.includes(PKG));
}
function saveRes(r) {
  fs.writeFileSync(path.join(OUT_DIR, 'android-notif-results.json'), JSON.stringify(r, null, 2));
}
function notificationBlockWith(needle) {
  const all = dumpsysNotification();
  const records = all.split(/NotificationRecord\(/);
  for (const r of records) {
    if (r.includes(PKG) && r.includes(needle)) return r.slice(0, 1800);
  }
  return all.includes(PKG) && all.includes(needle) ? all.slice(Math.max(0, all.indexOf(needle) - 600), all.indexOf(needle) + 1200) : null;
}
async function bridge(c, command, args = {}) {
  return c.evaluate(`new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const to = setTimeout(() => { window.removeEventListener('yanjian-native-result', h); reject(new Error('bridge timeout')); }, 30000);
    const h = (e) => {
      const d = e.detail;
      if (d && d.id === id) {
        clearTimeout(to);
        window.removeEventListener('yanjian-native-result', h);
        if (d.ok) resolve(d.data); else reject(new Error('bridge fail ' + d.code + ': ' + d.message));
      }
    };
    window.addEventListener('yanjian-native-result', h);
    window.YanjianNative.postMessage(JSON.stringify({ v: 1, id, command: ${JSON.stringify(command)}, args: ${JSON.stringify(args)} }));
  })`);
}
async function clickBtnByText(c, text) {
  return c.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === ${JSON.stringify(text)} || x.textContent.includes(${JSON.stringify(text)}));
    if (!b || b.disabled) return false;
    b.click();
    return true;
  })()`);
}

let c = null;
const res = { serial: SERIAL, qaRepo: QA_REPO };
res.qemuFlag = adb(SERIAL, ['shell', 'getprop', 'ro.kernel.qemu']).trim();
if (res.qemuFlag !== '1') throw new Error('Refusing non-emulator target (ro.kernel.qemu=' + res.qemuFlag + ')');
res.formalHeadBefore = ghApi(`repos/${FORMAL_REPO}/commits/main`, ['--jq', '.sha']);
res.qaHeadBefore = ghApi(`repos/${QA_REPO}/commits/main`, ['--jq', '.sha']);

try {
  try { adb(SERIAL, ['shell', 'pm', 'uninstall', PKG]); } catch (_) {}
  adb(SERIAL, ['install', APK], { timeoutMs: 180000 });
  adb(SERIAL, ['shell', 'am', 'start', '-n', `${PKG}/.MainActivity`]);
  await sleep(7000);

  c = await connectWebView(SERIAL, 19341);
  const st0 = await bridge(c, 'notifications.status');
  res.initialStatus = st0;
  if (st0.permissionEnabled) {
    // Ensure clean permission state baseline check recorded (fresh AVD normally false).
    res.permissionInitiallyEnabled = true;
  } else {
    res.permissionInitiallyEnabled = false;
  }

  // 1. Settings card renders on mobile and requestPermission via real OS dialog
  await c.evaluate(`location.hash = '#settings'; true;`);
  await sleep(1800);
  const cardText = await c.evaluate(`document.querySelector('[data-testid="notifications-section"]')?.textContent || ''`);
  res.settingsCardRendered = cardText.includes('通知与提醒') && cardText.includes('开启通知权限');
  if (!res.settingsCardRendered) throw new Error('Notifications settings card not rendered: ' + cardText);
  shot('android-notif-01-settings-card');

  // Ensure permission not enabled before request so prompt can be tested (fresh AVD false; if already true record skip dialog)
  let permMethod = 'already_granted_before_test';
  if (!st0.permissionEnabled) {
    const clicked = await clickBtnByText(c, '开启通知权限');
    if (!clicked) throw new Error('Request permission button click failed');
    await sleep(2500);
    const xml = uiDump();
    // Android permission dialog allow button id or text
    const btnPt = boundsCenter(xml, (n) =>
      n.includes('permission_allow_button') ||
      n.includes('text="允许"') || n.includes('text="ALLOW"') || n.includes('text="Allow"')
    );
    if (btnPt) {
      adb(SERIAL, ['shell', 'input', 'tap', String(btnPt[0]), String(btnPt[1])]);
      permMethod = 'os_permission_dialog_input_tap';
    } else {
      adb(SERIAL, ['shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS']);
      permMethod = 'pm_grant_fallback_no_dialog_bounds';
    }
    adb(SERIAL, ['shell', 'rm', '-f', '/sdcard/yj-ui.xml']);
    await sleep(3000);
  }
  res.permissionGrantMethod = permMethod;
  let stPerm = await bridge(c, 'notifications.status');
  for (let i = 0; i < 10 && !stPerm.permissionEnabled; i++) {
    await sleep(1500);
    stPerm = await bridge(c, 'notifications.status');
  }
  res.statusAfterPermission = stPerm;
  if (!stPerm.permissionEnabled) throw new Error('Notification permission still disabled after request/grant');
  saveRes(res); console.log('STEP1 OK notification permission enabled via', permMethod);

  // 2. postLocal + real notification shade screenshot + real tap -> #inbox deep link
  await c.evaluate(`location.hash = '#settings'; true;`);
  await sleep(1200);
  const postRes = await bridge(c, 'notifications.postLocal', {
    notifId: 'qa-direct-test',
    title: '研笺收件箱有新候选',
    body: '有 2 条新候选待过目（当前共 2 条待审）',
    target: '#inbox',
  });
  res.directPostResult = postRes;
  if (!postRes.posted) throw new Error('postLocal returned posted=false with permission enabled');
  await sleep(1500);
  adb(SERIAL, ['shell', 'cmd', 'statusbar', 'expand-notifications']);
  await sleep(2500);
  shot('android-notif-02-shade-notification');
  const shadeXml = uiDump();
  res.notificationVisibleInShadeXml = shadeXml.includes('有 2 条新候选待过目') || shadeXml.includes('研笺收件箱有新候选');
  res.notificationVisibleInDumpsys = Boolean(notificationBlockWith('研笺收件箱有新候选')) && Boolean(notificationBlockWith('有 2 条新候选待过目'));
  if (!res.notificationVisibleInDumpsys) throw new Error('Direct notification not found in shade/dumpsys');

  // Tap the notification card in shade via device-internal input tap
  const cardPt = boundsCenter(shadeXml, (n) => n.includes('研笺收件箱有新候选') || n.includes('有 2 条新候选待过目'));
  if (cardPt) adb(SERIAL, ['shell', 'input', 'tap', String(cardPt[0]), String(cardPt[1])]);
  else adb(SERIAL, ['shell', 'input', 'tap', '540', '520']); // center fallback only on emulator
  await sleep(3500);
  let hashAfterTap = await c.evaluate('location.hash');
  if (hashAfterTap !== '#inbox') {
    // Re-expand and tap center of row container if needed
    adb(SERIAL, ['shell', 'cmd', 'statusbar', 'collapse']);
    await sleep(800);
    await bridge(c, 'notifications.postLocal', { notifId: 'qa-direct-test2', title: '研笺收件箱有新候选', body: '有 3 条新候选待过目（当前共 3 条待审）', target: '#inbox' });
    await sleep(1000);
    adb(SERIAL, ['shell', 'cmd', 'statusbar', 'expand-notifications']);
    await sleep(1800);
    const xml2 = uiDump();
    const pt2 = boundsCenter(xml2, (n) => n.includes('有 3 条新候选待过目'));
    if (pt2) adb(SERIAL, ['shell', 'input', 'tap', String(pt2[0]), String(pt2[1])]);
    await sleep(3500);
    hashAfterTap = await c.evaluate('location.hash');
  }
  adb(SERIAL, ['shell', 'cmd', 'statusbar', 'collapse']);
  res.notificationTapTargetHash = hashAfterTap;
  if (hashAfterTap !== '#inbox') throw new Error('Notification tap did not route to #inbox, got ' + hashAfterTap);
  shot('android-notif-03-tap-opened-inbox');
  saveRes(res); console.log('STEP2 OK postLocal visible in shade and tap routed to #inbox');

  // 3. Daily AlarmManager schedule, persistence across force-stop, receiver notification, cancel
  const dailySet = await bridge(c, 'notifications.setDailyReminder', { enabled: true, hour: 7, minute: 30 });
  res.dailySetResult = dailySet;
  if (!dailySet.scheduled || dailySet.reminderMode !== 'alarm') throw new Error('Daily reminder not scheduled: ' + JSON.stringify(dailySet));
  res.alarmInDumpsysOnSet = hasActiveDailyAlarm();
  if (!res.alarmInDumpsysOnSet) throw new Error('AlarmManager dumpsys missing our daily alarm action');

  // 3a. Background process trim via HOME + am kill (killBackgroundProcesses, not force-stop): system AlarmManager keeps alarms
  const safePidof = () => { try { return adb(SERIAL, ['shell', 'pidof', PKG]).trim(); } catch (_) { return ''; } };
  const pidBeforeKill = safePidof();
  adb(SERIAL, ['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
  await sleep(1200);
  adb(SERIAL, ['shell', 'am', 'kill', PKG]);
  await sleep(1500);
  const pidGoneCheck = safePidof();
  res.backgroundAmKillRemovedProcess = pidGoneCheck !== pidBeforeKill;
  c.close();
  adb(SERIAL, ['shell', 'am', 'start', '-n', `${PKG}/.MainActivity`]);
  await sleep(6000);
  c.close();
  c = await connectWebView(SERIAL, 19343);
  res.statusAfterSigkill = await bridge(c, 'notifications.status');
  res.alarmSurvivesAmKill = hasActiveDailyAlarm();
  res.alarmSurvivesSigkill = res.alarmSurvivesAmKill;
  if (!res.statusAfterSigkill.scheduledDaily || !res.alarmSurvivesSigkill || !res.backgroundAmKillRemovedProcess) throw new Error('Alarm lost across background am kill or process not killed');

  // 3b. am force-stop: Android force-stop semantics clear app alarms; startup restore from SharedPreferences re-arms on next launch.
  adb(SERIAL, ['shell', 'am', 'force-stop', PKG]);
  await sleep(1200);
  res.alarmClearedBySystemForceStop = !hasActiveDailyAlarm();
  c.close();
  adb(SERIAL, ['shell', 'am', 'start', '-n', `${PKG}/.MainActivity`]);
  await sleep(6500);
  c = await connectWebView(SERIAL, 19342);
  const stAfterKill = await bridge(c, 'notifications.status');
  res.statusAfterForceStopRelaunch = stAfterKill;
  res.alarmRestoredAfterForceStopRelaunch = hasActiveDailyAlarm();
  if (!stAfterKill.scheduledDaily || !res.alarmRestoredAfterForceStopRelaunch) throw new Error('Daily alarm not restored on startup after force-stop');

  // 3c. Real AlarmManager fire at next whole minute (no shell broadcast workaround): schedule via bridge and await system delivery.
  const slot = await c.evaluate(`(() => {
    const t = new Date(Math.ceil((Date.now() + 12000) / 60000) * 60000);
    return { hour: t.getHours(), minute: t.getMinutes(), nextMs: t.getTime(), nowMs: Date.now() };
  })()`);
  res.scheduledDailySlotForFireTest = slot;
  const fireSet = await bridge(c, 'notifications.setDailyReminder', { enabled: true, hour: slot.hour, minute: slot.minute });
  res.fireTestSetResult = fireSet;
  if (!fireSet.scheduled) throw new Error('Failed to schedule fire test alarm: ' + JSON.stringify(fireSet));

  const fireStart = Date.now();
  let dailyBlk = null;
  while (Date.now() - fireStart < 115000) {
    await sleep(3000);
    dailyBlk = notificationBlockWith('打开研笺快速过目新候选');
    if (dailyBlk && dailyBlk.includes('研笺每日提醒')) break;
    dailyBlk = null;
  }
  res.dailyFiredBySystemAlarmManager = Boolean(dailyBlk);
  res.dailyFiredAfterWaitSec = Math.round((Date.now() - fireStart) / 1000);
  if (!dailyBlk) throw new Error('System AlarmManager did not deliver daily reminder notification within 115s');
  await sleep(2000);
  const stAfterFire = await bridge(c, 'notifications.status');
  res.dailyRearmedForNextDay = stAfterFire.scheduledDaily && hasActiveDailyAlarm();
  res.dailyNotificationBodyText = '研笺每日提醒 / 打开研笺快速过目新候选';
  if (!res.dailyRearmedForNextDay) throw new Error('Daily alarm not re-armed for next day after firing');
  shot('android-notif-04-daily-fired');

  const dailyCancel = await bridge(c, 'notifications.setDailyReminder', { enabled: false, hour: 7, minute: 30 });
  res.dailyCancelResult = dailyCancel;
  res.alarmRemovedAfterCancel = !hasActiveDailyAlarm();
  if (dailyCancel.scheduled || !res.alarmRemovedAfterCancel) throw new Error('Daily alarm still present after cancel');
  saveRes(res); console.log('STEP3 OK daily AlarmManager schedule/force-stop/receiver/cancel all verified');

  // 4. End-to-end coordinator sync new candidates -> local notification with count-only privacy text
  await c.evaluate(`location.hash = '#settings'; true;`);
  await sleep(2000);
  const tok = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  if (tok.length < 20) throw new Error('gh token unavailable');
  let patOk = false;
  for (let attempt = 0; attempt < 6 && !patOk; attempt++) {
    await c.evaluate(`(() => {
      const el = document.querySelector('input[placeholder="github_pat_…"]');
      if (!el) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(tok)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(400);
    await clickBtnByText(c, '验证并保存连接');
    for (let i = 0; i < 10; i++) {
      await sleep(2000);
      const t = await c.evaluate('document.body.innerText');
      if (t.includes('已验证仓库权限并连接成功')) { patOk = true; break; }
    }
  }
  if (!patOk) throw new Error('PAT connect to QA repo failed during notification E2E');
  res.connectionLock = await c.evaluate(`JSON.parse(localStorage.getItem('yanjian.connection.v1') || '{}')`);
  if (res.connectionLock.ownerRepo !== QA_REPO || Number(res.connectionLock.expectedRepoId) !== QA_REPO_ID) {
    throw new Error('QA repo lock mismatch: ' + JSON.stringify(res.connectionLock));
  }

  // Make sure newCandidatesEnabled checkbox checked
  await c.evaluate(`(() => {
    const cb = document.querySelector('input[aria-label="新候选同步提醒"]');
    if (cb && !cb.checked) cb.click();
    return true;
  })()`);
  await sleep(1000);

  // Establish initial baseline via one clean sync with no new remote commits
  await c.evaluate(`location.hash = '#inbox'; true;`);
  await sleep(2000);
  await c.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '立即同步'); if (b) b.click(); return true; })()`);
  await sleep(12000);
  res.baselineStatsText = await c.evaluate(`document.querySelector('[data-testid="inbox-stats"]')?.textContent || null`);

  // Publish a fresh synthetic immutable candidate to the QA repo containing a privacy marker in title/URL
  const marker = 'notif-privacy-marker-' + Date.now();
  const markerUrl = 'https://example.com/' + marker;
  const built = buildShareCandidate(markerUrl);
  let uploaded = false;
  for (let i = 0; i < 5 && !uploaded; i++) {
    try {
      ghApi(`repos/${QA_REPO}/contents/${built.path}`, ['-X', 'PUT', '-f', 'message=qa notification test candidate', '-f', 'content=' + Buffer.from(built.text, 'utf8').toString('base64'), '-f', 'branch=main']);
      uploaded = true;
    } catch (e) {
      await sleep(1000);
    }
  }
  if (!uploaded) throw new Error('Failed to create synthetic candidate on QA test repo');
  res.privacyMarkerOnRemote = marker;
  res.remoteCandidateFile = built.path;

  await clickBtnByText(c, '立即同步');
  let matchedBody = null;
  for (let i = 0; i < 30; i++) {
    await sleep(2500);
    if (i === 10 || i === 18) await clickBtnByText(c, '立即同步').catch(() => false);
    const blk = notificationBlockWith('条新候选待过目');
    const m = blk ? blk.match(/有\s*\d+\s*条新候选待过目（当前共\s*\d+\s*条待审）/) : null;
    const pageHas = await c.evaluate(`document.body.innerText.includes(${JSON.stringify(marker)})`);
    if (m && pageHas) {
      matchedBody = m[0];
      res.syncNotificationRecordSnippet = blk.slice(0, 1000);
      res.privacyMarkerAbsentFromSyncNotification = !blk.includes(marker) && !blk.includes(markerUrl);
      break;
    }
  }
  res.syncNotificationBodyMatched = matchedBody;
  res.syncCandidateVisibleInInbox = await c.evaluate(`document.body.innerText.includes(${JSON.stringify(marker)})`);
  if (res.syncNotificationBodyMatched) res.privacyMarkerAbsentFromSyncNotification = res.privacyMarkerAbsentFromSyncNotification !== false;
  if (!res.syncCandidateVisibleInInbox || !res.syncNotificationBodyMatched || !res.privacyMarkerAbsentFromSyncNotification) {
    throw new Error('End-to-end sync new-candidate notification failed checks: ' + JSON.stringify({
      visible: res.syncCandidateVisibleInInbox,
      matched: res.syncNotificationBodyMatched,
      absent: res.privacyMarkerAbsentFromSyncNotification,
    }));
  }
  shot('android-notif-05-inbox-after-new-candidate-sync');
  saveRes(res); console.log('STEP4 OK sync new candidate notification posted with count-only text and marker absent');

  res.formalHeadAfter = ghApi(`repos/${FORMAL_REPO}/commits/main`, ['--jq', '.sha']);
  res.formalRepoUnchanged = res.formalHeadAfter === res.formalHeadBefore;
  if (!res.formalRepoUnchanged) throw new Error('FORMAL REPO HEAD CHANGED');

  fs.writeFileSync(path.join(OUT_DIR, 'android-notif-results.json'), JSON.stringify(res, null, 2));
  console.log('ALL ANDROID NOTIFICATION QA CHECKS PASSED');
} finally {
  try { if (c) c.close(); } catch (_) {}
  try { adb(SERIAL, ['shell', 'cmd', 'statusbar', 'collapse']); } catch (_) {}
  try { adb(SERIAL, ['shell', 'rm', '-f', '/sdcard/yj-ui.xml']); } catch (_) {}
  for (const p of [19341, 19342, 19343]) {
    try { execFileSync(getAdbPath(), ['-s', SERIAL, 'forward', '--remove', `tcp:${p}`], { stdio: 'ignore' }); } catch (_) {}
  }
}
