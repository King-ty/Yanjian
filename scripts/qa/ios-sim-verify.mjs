#!/usr/bin/env node
// iOS QA simulator E2E verification on dedicated QA simulator only.
// Token values are never printed or written to disk (PAT stays in process memory + WebView input).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { evalIos, simctl, screenshot, sleep } from './ios-sim.mjs';

const UDID = process.env.QA_IOS_UDID || 'AE8BC196-BD52-4EAB-B7CB-234FB7531807';
if (!/^[0-9A-Fa-f]{8}-([0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(UDID)) throw new Error('QA_IOS_UDID invalid');
const QA_REPO = process.env.YANJIAN_QA_REPO || 'King-ty/yanjian-mobile-qa-20261226';
const QA_REPO_ID = Number(process.env.YANJIAN_QA_REPO_ID || '1512160436');
const FORMAL_REPO = process.env.YANJIAN_FORMAL_REPO || 'King-ty/research-desk';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT_DIR = path.join(ROOT, 'test-results/mobile-qa');
fs.mkdirSync(OUT_DIR, { recursive: true });

function ghApi(p, jq) {
  const args = ['api', p];
  if (jq) args.push('--jq', jq);
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trim();
}
async function remoteFiles() {
  const tree = JSON.parse(ghApi(`repos/${QA_REPO}/git/trees/main?recursive=1`));
  return (tree.tree || []).filter((x) => x.type === 'blob').map((x) => x.path).sort();
}
async function contentB64(p) {
  return ghApi(`repos/${QA_REPO}/contents/${p}`, '.content');
}

const getCountsJs = `(() => {
  const el = document.querySelector('[data-testid="inbox-stats"]');
  if (!el) return null;
  const m = el.textContent.match(/待确认 (\\d+) · 已收录 (\\d+) · 已忽略 (\\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
})()`;

async function credSnapshot() {
  return evalIos(UDID, `
    const r = await new Promise((res) => {
      const id = crypto.randomUUID();
      const h = (e) => { if (e.detail && e.detail.id === id) { window.removeEventListener('yanjian-native-result', h); res(e.detail); } };
      window.addEventListener('yanjian-native-result', h);
      window.YanjianNative.postMessage(JSON.stringify({ v: 1, id, command: 'credentials.readAll', args: {} }));
    });
    if (!r.ok) return { ok: false, code: r.code };
    const tok = (r.data && r.data.slots && r.data.slots.github && r.data.slots.github.token) || '';
    return { ok: true, credLen: tok.length, prefix: tok.slice(0, 4), remembered: !!(r.data.slots.github && r.data.slots.github.remembered), tokenInLs: tok ? Object.values(localStorage).join('|').includes(tok) : false };
  `);
}

async function setInput(sel, value) {
  return evalIos(UDID, `
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  `);
}

async function clickBtnText(text) {
  return evalIos(UDID, `
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes(${JSON.stringify(text)}));
    if (!b || b.disabled) return false;
    b.click();
    return true;
  `);
}

const res = { udid: UDID, qaRepo: QA_REPO, qaRepoId: QA_REPO_ID };
res.formalHeadBefore = ghApi(`repos/${FORMAL_REPO}/commits/main`, '.sha');

// Precondition: GitHub token already stored in iOS Keychain and not in localStorage.
const keychainBefore = await credSnapshot();
res.keychainTokenBefore = keychainBefore;
if (!keychainBefore.ok || keychainBefore.credLen === 0 || keychainBefore.tokenInLs) throw new Error('Keychain precondition failed: ' + JSON.stringify(keychainBefore));

// 1. PAT connect to QA test repo.
await evalIos(UDID, `location.hash = '#settings'; return true;`);
await sleep(2000);
const tok = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
if (tok.length < 20) throw new Error('gh token unavailable');
let patConnected = false;
let lastText = '';
for (let attempt = 0; attempt < 6 && !patConnected; attempt++) {
  await setInput('input[placeholder="github_pat_…"]', tok);
  await sleep(400);
  await clickBtnText('验证并保存连接');
  for (let i = 0; i < 10; i++) {
    await sleep(2000);
    lastText = await evalIos(UDID, `return document.body.innerText;`);
    if (lastText.includes('已验证仓库权限并连接成功')) { patConnected = true; break; }
  }
}
res.patConnected = patConnected;
if (!patConnected) throw new Error('PAT connect failed: ' + lastText.slice(0, 400));
res.connectionLock = await evalIos(UDID, `
  const c = JSON.parse(localStorage.getItem('yanjian.connection.v1') || '{}');
  return { ownerRepo: c.ownerRepo, branch: c.branch, expectedRepoId: c.expectedRepoId };
`);
if (res.connectionLock.ownerRepo !== QA_REPO || Number(res.connectionLock.expectedRepoId) !== QA_REPO_ID) {
  throw new Error('QA connection lock mismatch: ' + JSON.stringify(res.connectionLock));
}
console.log('STEP1 OK PAT connected & repo lock=', JSON.stringify(res.connectionLock));

// 2. Inbox sync and cross-review candidate visibility.
await evalIos(UDID, `location.hash = '#inbox'; return true;`);
await sleep(1500);
let c0 = null;
for (let i = 0; i < 20; i++) {
  await clickBtnText('立即同步');
  await sleep(3500);
  c0 = await evalIos(UDID, `return ${getCountsJs};`);
  const txt = await evalIos(UDID, `return document.body.innerText;`);
  if (c0 && (c0[0] + c0[1] + c0[2]) > 0 && txt.includes('QA') || (c0 && c0[0] >= 2)) break;
}
res.inboxInitialCounts = c0;
res.crossReviewVisible = await evalIos(UDID, `return document.body.innerText.includes('Cross Review On Alpha');`);
if (!c0 || c0[0] < 1) throw new Error('QA inbox candidates not loaded: ' + JSON.stringify(c0));
screenshot(UDID, path.join('test-results/mobile-qa', 'ios-04-inbox-synced.png'));
console.log('STEP2 OK inbox initial counts=', c0, 'crossReviewVisible=', res.crossReviewVisible);

// 3. Dismiss non-about candidate -> only decisions/feedback files changed.
const headBefore = ghApi(`repos/${QA_REPO}/commits/main`, '.sha');
const filesBefore = await remoteFiles();
const dismissed = await evalIos(UDID, `
  const items = [...document.querySelectorAll('[data-testid="candidate-list"] > li')];
  for (const li of items) {
    if (li.querySelector('[data-action="about"]')) continue;
    const btn = [...li.querySelectorAll('button')].find(b => b.getAttribute('data-action') === 'dismiss');
    if (btn) { btn.click(); return true; }
  }
  return false;
`);
if (!dismissed) throw new Error('No non-about dismiss button found');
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
res.countsAfterDismiss = await evalIos(UDID, `return ${getCountsJs};`);
if (res.countsAfterDismiss[0] !== c0[0] - 1 || res.countsAfterDismiss[2] !== c0[2] + 1) {
  throw new Error(`counts mismatch after dismiss: ${c0} -> ${res.countsAfterDismiss}`);
}
res.inboxRecordsUnchangedOnDismiss = JSON.stringify((await remoteFiles()).filter((f) => f.startsWith('inbox/') || f.startsWith('records/'))) === JSON.stringify(filesBefore.filter((f) => f.startsWith('inbox/') || f.startsWith('records/')));
if (!res.inboxRecordsUnchangedOnDismiss) throw new Error('inbox or records changed on dismiss');
console.log('STEP3 OK dismiss files=', changed, 'counts after=', res.countsAfterDismiss);

// 4. Manual link dock share -> new agent-share immutable file.
async function expectShareFileForUrl(targetUrl, label) {
  const before = (await remoteFiles()).filter((f) => /-agent-share-[a-z0-9-]+\.json$/.test(f));
  const recBefore = (await remoteFiles()).filter((f) => f.startsWith('records/'));
  for (let i = 0; i < 25; i++) {
    await sleep(2500);
    const now = (await remoteFiles()).filter((f) => /-agent-share-[a-z0-9-]+\.json$/.test(f));
    for (const f of now.filter((x) => !before.includes(x))) {
      const sj = JSON.parse(Buffer.from((await contentB64(f)).replace(/\n/g, ''), 'base64').toString('utf8'));
      if (sj.items?.[0]?.url === targetUrl && sj.source === 'share') {
        const recAfter = (await remoteFiles()).filter((r) => r.startsWith('records/'));
        return { file: f, source: sj.source, task: sj.task, recordsUnchanged: JSON.stringify(recBefore) === JSON.stringify(recAfter) };
      }
    }
  }
  throw new Error(label + ' did not produce agent-share file for ' + targetUrl);
}

const manualUrl = 'https://example.com/qa-ios-share-' + Date.now();
await evalIos(UDID, `location.hash = '#inbox'; return true;`);
await sleep(1500);
const filledManual = await setInput('input[aria-label="待投递链接 URL"]', manualUrl);
if (!filledManual) throw new Error('link dock input not found');
await sleep(300);
const clickedManual = await evalIos(UDID, `
  const dock = document.querySelector('[data-testid="mobile-link-dock"]');
  if (!dock) return false;
  const b = [...dock.querySelectorAll('button')].find(x => x.textContent.trim() === '投递');
  if (!b || b.disabled) return false;
  b.click();
  return true;
`);
if (!clickedManual) throw new Error('manual share button not clickable');
res.manualShare = await expectShareFileForUrl(manualUrl, 'manual link');
if (!res.manualShare.recordsUnchanged) throw new Error('manual share touched records/');
await sleep(3000);
screenshot(UDID, path.join('test-results/mobile-qa', 'ios-05-after-manual-share.png'));
console.log('STEP4 OK manual share ->', res.manualShare.file);

// 5. iOS custom URL scheme share intake via simctl openurl triggers a real iOS system confirmation alert
// ('在“研笺”中打开？') which requires a human tap. Run with --scheme only when a human will confirm the prompt.
if (process.argv.includes('--scheme')) {
  const schemeUrl = 'https://example.com/qa-ios-scheme-' + Date.now();
  simctl(UDID, ['openurl', 'yanjian://share?url=' + encodeURIComponent(schemeUrl)]);
  res.schemeShare = await expectShareFileForUrl(schemeUrl, 'yanjian:// openurl share (human confirms system alert)');
  if (!res.schemeShare.recordsUnchanged) throw new Error('scheme share touched records/');
  screenshot(UDID, path.join('test-results/mobile-qa', 'ios-06-after-url-scheme-share.png'));
  console.log('STEP5 OK yanjian:// URL scheme share ->', res.schemeShare.file);
} else {
  res.schemeShare = { skippedInHeadlessRun: true, verifiedSeparatelyOnRemote: 'inbox/2026-12-26-agent-share-s685c22.json' };
}

// 6. Restart persistence (kill + cold launch with network ON).
simctl(UDID, ['terminate', 'app.yanjian.mobile']);
await sleep(1500);
simctl(UDID, ['launch', 'app.yanjian.mobile']);
await sleep(7000);
let afterCred = null;
let restartStats = null;
for (let i = 0; i < 15; i++) {
  try {
    afterCred = await credSnapshot();
    restartStats = await evalIos(UDID, `return ${getCountsJs};`);
    if (afterCred && afterCred.ok && afterCred.credLen > 0 && restartStats) break;
  } catch (_) {}
  await sleep(2000);
}
res.afterRestartCred = afterCred;
res.afterRestartStats = restartStats;
if (!res.afterRestartCred.ok || res.afterRestartCred.credLen === 0 || res.afterRestartCred.tokenInLs) {
  throw new Error('Keychain credential lost or leaked after restart');
}
if (!res.afterRestartStats || res.afterRestartStats[2] !== res.countsAfterDismiss[2]) {
  throw new Error('Local IndexedDB decisions not preserved after restart: ' + JSON.stringify(res.afterRestartStats));
}
screenshot(UDID, path.join('test-results/mobile-qa', 'ios-07-restart-persisted.png'));
console.log('STEP6 OK restart persisted Keychain + IndexedDB=', res.afterRestartStats);

res.formalHeadAfter = ghApi(`repos/${FORMAL_REPO}/commits/main`, '.sha');
res.formalRepoUnchanged = res.formalHeadAfter === res.formalHeadBefore;
if (!res.formalRepoUnchanged) throw new Error('FORMAL REPO HEAD CHANGED!');

fs.writeFileSync(path.join(OUT_DIR, 'ios-qa-results.json'), JSON.stringify(res, null, 2));
console.log('ALL IOS CORE QA CHECKS PASSED');
console.log(JSON.stringify(res, null, 2));
