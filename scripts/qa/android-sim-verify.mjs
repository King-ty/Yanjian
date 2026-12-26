#!/usr/bin/env node
// Android QA emulator end-to-end verification via CDP + gh api on QA private repo only.
// Never logs token values; never targets physical devices (serial must be emulator-<port>).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { connectWebView, adb, getAdbPath } from './android-cdp.mjs';

const SERIAL = process.env.QA_ANDROID_SERIAL || 'emulator-5562';
if (!/^emulator-\d+$/.test(SERIAL)) throw new Error('QA_ANDROID_SERIAL must be emulator-<port>');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const SHOT_DIR = path.join(ROOT, 'test-results/mobile-qa');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const QA_REPO = process.env.YANJIAN_QA_REPO || 'King-ty/yanjian-mobile-qa-20261226';
const FORMAL_REPO = process.env.YANJIAN_FORMAL_REPO || 'King-ty/research-desk';

function ghApi(p, jq) {
  const args = ['api', p];
  if (jq) args.push('--jq', jq);
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trim();
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function ghContentB64(p) {
  return ghApi(`repos/${QA_REPO}/contents/${p}`, '.content');
}
async function remoteFiles() {
  const raw = ghApi(`repos/${QA_REPO}/git/trees/main?recursive=1`);
  const tree = JSON.parse(raw);
  return (tree.tree || []).filter((x) => x.type === 'blob').map((x) => x.path).sort();
}

function shot(name) {
  const buf = execFileSync(getAdbPath(), ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 32 * 1024 * 1024 });
  const p = path.join(SHOT_DIR, name + '.png');
  fs.writeFileSync(p, buf);
  return p;
}

async function getC(c) {
  return c.evaluate(`(() => {
    const el = document.querySelector('[data-testid="inbox-stats"]');
    if (!el) return null;
    const m = el.textContent.match(/待确认 (\\d+) · 已收录 (\\d+) · 已忽略 (\\d+)/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  })()`);
}

async function credSnapshot(c) {
  return c.evaluate(`(async () => {
    const cred = await new Promise((res, rej) => {
      const id = crypto.randomUUID();
      const to = setTimeout(() => rej(new Error('timeout')), 8000);
      const h = (e) => { const d = e.detail; if (d && d.id === id) { clearTimeout(to); window.removeEventListener('yanjian-native-result', h); d.ok ? res(d.data) : rej(new Error(d.code)); } };
      window.addEventListener('yanjian-native-result', h);
      window.YanjianNative.postMessage(JSON.stringify({ v: 1, id, command: 'credentials.readAll', args: {} }));
    });
    const tok = cred.slots.github && cred.slots.github.token || '';
    const ls = Object.values(localStorage).join('|');
    return { tokenInLs: tok ? ls.includes(tok) : false, lsKeys: Object.keys(localStorage), ssKeys: Object.keys(sessionStorage), credLen: tok.length, remembered: cred.slots.github ? cred.slots.github.remembered : false };
  })()`);
}

async function setReactInput(c, selector, value) {
  const expr = `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`;
  return c.evaluate(expr);
}

async function clickBtnByText(c, text, exact = true) {
  const expr = `(() => {
    const bs = [...document.querySelectorAll('button')];
    const b = bs.find(x => ${exact ? `x.textContent.trim() === ${JSON.stringify(text)}` : `x.textContent.includes(${JSON.stringify(text)})`});
    if (!b || b.disabled) return false;
    b.click();
    return true;
  })()`;
  return c.evaluate(expr);
}

const res = { serial: SERIAL, qaRepo: QA_REPO };
res.formalHeadBefore = ghApi(`repos/${FORMAL_REPO}/commits/main`, '.sha');
res.qaHeadBefore = ghApi(`repos/${QA_REPO}/commits/main`, '.sha');

// Precondition: real OAuth token already in Keystore (performed before running this suite).
let c = await connectWebView(SERIAL);
const oauthCred = await credSnapshot(c);
res.oauthTokenInKeystore = oauthCred.credLen > 0;
res.oauthTokenInLocalStorage = oauthCred.tokenInLs;
res.lsKeysAfterOAuth = oauthCred.lsKeys;
res.ssKeysAfterOAuth = oauthCred.ssKeys;
if (!oauthCred.credLen || oauthCred.tokenInLs) throw new Error('OAuth precondition failed: token missing in Keystore or leaked in localStorage');

// 1. Connect to QA test repo via PAT input (token stays in process memory + WebView input, never printed).
await c.evaluate(`location.hash = '#settings'`);
await sleep(2000);
const tok = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
if (tok.length < 20) throw new Error('gh token unavailable');

let patConnected = false;
let lastText = '';
for (let attempt = 0; attempt < 6 && !patConnected; attempt++) {
  await setReactInput(c, 'input[placeholder="github_pat_…"]', tok);
  await sleep(400);
  await clickBtnByText(c, '验证并保存连接', false);
  for (let i = 0; i < 10; i++) {
    await sleep(2000);
    lastText = await c.evaluate('document.body.innerText');
    if (lastText.includes('已验证仓库权限并连接成功')) { patConnected = true; break; }
  }
}
res.patConnected = patConnected;
if (!patConnected) throw new Error('PAT connect to QA repo failed: ' + lastText.slice(0, 400));

// 2. Inbox sync & counts.
await c.evaluate(`location.hash = '#inbox'`);
await sleep(1500);
let c0 = null;
for (let i = 0; i < 20; i++) {
  await c.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === '立即同步'); if (b) b.click(); })()`);
  await sleep(3500);
  c0 = await getC(c);
  const txt = await c.evaluate('document.body.innerText');
  if (c0 && (c0[0] + c0[1] + c0[2]) > 0 && txt.includes('QA') || (c0 && c0[0] >= 2)) break;
}
const inboxTxt = await c.evaluate('document.body.innerText');
res.inboxInitialCounts = c0;
res.inboxTextSnippet = inboxTxt.slice(0, 260);
res.crossReviewInPending = inboxTxt.includes('Cross Review On Alpha');
if (!c0 || c0[0] < 2) throw new Error('QA inbox candidates not loaded: ' + JSON.stringify(c0));
shot('android-01-inbox-synced');
console.log('STEP1 OK inbox initial counts=', c0, 'crossReviewInPending=', res.crossReviewInPending);

// 3. Dismiss a non-about pending card -> remote commit only small managed files.
const headBefore = ghApi(`repos/${QA_REPO}/commits/main`, '.sha');
const filesBefore = await remoteFiles();
const dismissed = await c.evaluate(`(() => {
  const items = [...document.querySelectorAll('[data-testid="candidate-list"] > li')];
  for (const li of items) {
    if (li.querySelector('[data-action="about"]')) continue;
    const btn = [...li.querySelectorAll('button')].find(b => b.getAttribute('data-action') === 'dismiss');
    if (btn) { btn.click(); return true; }
  }
  return false;
})()`);
if (!dismissed) throw new Error('No non-about dismiss button found in inbox');

let newHead = null;
for (let i = 0; i < 25; i++) {
  await sleep(2000);
  const h = ghApi(`repos/${QA_REPO}/commits/main`, '.sha');
  if (h !== headBefore) { newHead = h; break; }
}
if (!newHead) throw new Error('dismiss commit not pushed to QA repo');
const commitInfo = JSON.parse(ghApi(`repos/${QA_REPO}/commits/${newHead}`));
const changed = (commitInfo.files || []).map((f) => f.filename);
res.dismissChangedFiles = changed;
if (!changed.every((f) => !f.startsWith('inbox/') && !f.startsWith('records/') && f !== 'data/desk.json')) {
  throw new Error('dismiss touched forbidden paths: ' + JSON.stringify(changed));
}
await sleep(2500);
const cAfterD = await getC(c);
res.countsAfterDismiss = cAfterD;
if (cAfterD[0] !== c0[0] - 1 || cAfterD[2] !== c0[2] + 1) throw new Error(`counts mismatch after dismiss: ${c0} -> ${cAfterD}`);
res.inboxRecordsUnchangedOnDismiss = JSON.stringify((await remoteFiles()).filter((f) => f.startsWith('inbox/') || f.startsWith('records/'))) === JSON.stringify(filesBefore.filter((f) => f.startsWith('inbox/') || f.startsWith('records/')));
if (!res.inboxRecordsUnchangedOnDismiss) throw new Error('inbox or records file set changed on dismiss');
console.log('STEP2 OK dismiss files=', changed, 'counts after=', cAfterD);

// 4. Manual link share -> NEW agent-share immutable file on remote.
const shareFilesBefore = (await remoteFiles()).filter((f) => /-agent-share-[a-z0-9-]+\.json$/.test(f));
const sharedUrl = 'https://example.com/qa-android-share-' + Date.now();
await c.evaluate(`location.hash = '#inbox'`);
await sleep(1200);
const filled = await setReactInput(c, 'input[aria-label="待投递链接 URL"]', sharedUrl);
if (!filled) throw new Error('link dock input not found');
await sleep(300);
const shareClicked = await c.evaluate(`(() => {
  const dock = document.querySelector('[data-testid="mobile-link-dock"]');
  if (!dock) return false;
  const b = [...dock.querySelectorAll('button')].find(x => x.textContent.trim() === '投递');
  if (!b || b.disabled) return false;
  b.click();
  return true;
})()`);
if (!shareClicked) throw new Error('link dock submit button not clickable');

let newShareFile = null;
for (let i = 0; i < 25; i++) {
  await sleep(2000);
  const now = (await remoteFiles()).filter((f) => /-agent-share-[a-z0-9-]+\.json$/.test(f));
  const added = now.filter((f) => !shareFilesBefore.includes(f));
  if (added.length) { newShareFile = added[0]; break; }
}
if (!newShareFile) throw new Error('new agent-share file not created on QA remote');
res.newShareFile = newShareFile;
const sjson = JSON.parse(Buffer.from((await ghContentB64(newShareFile)).replace(/\n/g, ''), 'base64').toString('utf8'));
res.shareSource = sjson.source;
res.shareTask = sjson.task;
if (sjson.source !== 'share' || sjson.items[0].url !== sharedUrl) throw new Error('share report content mismatch');
const recAfterShare = (await remoteFiles()).filter((f) => f.startsWith('records/'));
const recBeforeShare = filesBefore.filter((f) => f.startsWith('records/'));
res.recordsUnchangedAfterShare = JSON.stringify(recAfterShare) === JSON.stringify(recBeforeShare);
if (!res.recordsUnchangedAfterShare) throw new Error('records changed after share submit');
await sleep(4000);
shot('android-02-after-share');
console.log('STEP3 OK new share file=', newShareFile);

// 5. True offline cold start: disable emulator Wi-Fi & mobile data (navigator.onLine only reflects link state on Android WebView, so verify OS ping + native HTTP failure instead).
let offlineCredsBefore = await credSnapshot(c);
c.close();
let offlineResult;
try {
  adb(SERIAL, ['shell', 'svc', 'wifi', 'disable']);
  adb(SERIAL, ['shell', 'svc', 'data', 'disable']);
  await sleep(3500);
  let pingOut = '';
  let osPingFailed = false;
  try {
    pingOut = adb(SERIAL, ['shell', 'ping', '-c', '1', '-W', '2', '10.0.2.2']);
    osPingFailed = !pingOut.includes('0% packet loss') || pingOut.includes('unreachable');
  } catch (e) {
    osPingFailed = true;
    pingOut = String(e.stdout || '') + String(e.message || '');
  }
  if (!osPingFailed) throw new Error('Expected emulator network unreachable during offline test, ping got: ' + pingOut);

  adb(SERIAL, ['shell', 'am', 'force-stop', 'app.yanjian.mobile']);
  await sleep(1000);
  adb(SERIAL, ['shell', 'am', 'start', '-n', 'app.yanjian.mobile/.MainActivity']);
  await sleep(6500);
  const cOff = await connectWebView(SERIAL, 19324);
  const info = await cOff.evaluate(`(async () => {
    const netRes = await new Promise((res) => {
      const id = crypto.randomUUID();
      const to = setTimeout(() => res({ ok: false, code: 'js_timeout' }), 15000);
      const h = (e) => { const d = e.detail; if (d && d.id === id) { clearTimeout(to); window.removeEventListener('yanjian-native-result', h); res({ ok: d.ok, code: d.code || '' }); } };
      window.addEventListener('yanjian-native-result', h);
      window.YanjianNative.postMessage(JSON.stringify({ v: 1, id, command: 'http.request', args: { url: 'https://api.github.com/rate_limit', method: 'GET', headers: {} } }));
    });
    return {
      netRes,
      heading: [...document.querySelectorAll('h1')].map(x => x.textContent),
      stats: document.querySelector('[data-testid="inbox-stats"]')?.textContent || null,
    };
  })()`);
  const credOff = await credSnapshot(cOff);
  offlineResult = { osPingFailed, ...info, credLen: credOff.credLen, tokenInLs: credOff.tokenInLs };
  cOff.close();
  if (!info.heading.includes('收件箱') || !info.stats) throw new Error('Offline cold start failed to render inbox: ' + JSON.stringify(info));
  if (netResFailed(info.netRes) === false) throw new Error('Expected native HTTP network_failed while offline, got ' + JSON.stringify(info.netRes));
  if (!credOff.credLen || credOff.tokenInLs) throw new Error('Offline Keystore credential mismatch');
  shot('android-03-offline-cold-start');
} finally {
  adb(SERIAL, ['shell', 'svc', 'wifi', 'enable']);
  adb(SERIAL, ['shell', 'svc', 'data', 'enable']);
  adb(SERIAL, ['shell', 'settings', 'put', 'global', 'airplane_mode_on', '0']);
  await sleep(4500);
}
function netResFailed(r) {
  return r && r.ok === false && r.code === 'network_failed';
}
res.offlineInfo = offlineResult;
console.log('STEP4a OK true offline cold start=', JSON.stringify(offlineResult));

// Restore network & verify Keystore persistence across force-stop + sync.
adb(SERIAL, ['shell', 'am', 'force-stop', 'app.yanjian.mobile']);
await sleep(1000);
adb(SERIAL, ['shell', 'am', 'start', '-n', 'app.yanjian.mobile/.MainActivity']);
await sleep(7000);
c = await connectWebView(SERIAL, 19326);
await clickBtnByText(c, '立即同步', false);
await sleep(8000);
const postRestartCred = await credSnapshot(c);
const postRestartStats = await getC(c);
res.afterRestartCred = postRestartCred;
res.afterRestartStats = postRestartStats;
if (postRestartCred.credLen === 0 || postRestartCred.tokenInLs) throw new Error('Keystore credential missing or leaked into localStorage after restart');
shot('android-04-restart-sync');
console.log('STEP4b OK restart persistence & resync stats=', postRestartStats);

// 6. Real Android system share Intent (ACTION_SEND text/plain) -> share.consume -> agent-share file on QA repo.
await c.evaluate(`location.hash = '#inbox'`);
await sleep(1200);
const intentShareBefore = (await remoteFiles()).filter((f) => /-agent-share-[a-z0-9-]+\.json$/.test(f));
const recBeforeIntent = (await remoteFiles()).filter((f) => f.startsWith('records/'));
const intentUrl = 'https://example.com/qa-android-share-intent-' + Date.now();
adb(SERIAL, ['shell', 'am', 'start', '-a', 'android.intent.action.SEND', '-t', 'text/plain', '--es', 'android.intent.extra.TEXT', intentUrl, '-n', 'app.yanjian.mobile/.MainActivity']);
let intentShareFile = null;
for (let i = 0; i < 20; i++) {
  await sleep(2500);
  const now = (await remoteFiles()).filter((f) => /-agent-share-[a-z0-9-]+\.json$/.test(f));
  for (const f of now.filter((x) => !intentShareBefore.includes(x))) {
    const sj = JSON.parse(Buffer.from((await ghContentB64(f)).replace(/\n/g, ''), 'base64').toString('utf8'));
    if (sj.items?.[0]?.url === intentUrl && sj.source === 'share') { intentShareFile = f; break; }
  }
  if (intentShareFile) break;
}
if (!intentShareFile) throw new Error('System share Intent did not produce agent-share file on QA repo');
const recAfterIntent = (await remoteFiles()).filter((f) => f.startsWith('records/'));
res.systemShareIntent = { url: intentUrl, file: intentShareFile, recordsUnchanged: JSON.stringify(recAfterIntent) === JSON.stringify(recBeforeIntent) };
if (!res.systemShareIntent.recordsUnchanged) throw new Error('System share Intent touched records/');
shot('android-05-share-intent');
console.log('STEP5 OK system share intent ->', intentShareFile);
c.close();

for (const p of [19322, 19324, 19326, 19328, 19330]) {
  try { execFileSync(getAdbPath(), ['-s', SERIAL, 'forward', '--remove', `tcp:${p}`], { stdio: 'ignore' }); } catch (_) {}
}

res.formalHeadAfter = ghApi(`repos/${FORMAL_REPO}/commits/main`, '.sha');
res.formalRepoUnchanged = res.formalHeadAfter === res.formalHeadBefore;
if (!res.formalRepoUnchanged) throw new Error('FORMAL REPO HEAD CHANGED!');

fs.writeFileSync(path.join(SHOT_DIR, 'android-qa-results.json'), JSON.stringify(res, null, 2));
console.log('ALL ANDROID SIMULATOR QA CHECKS PASSED');
console.log(JSON.stringify(res, null, 2));
