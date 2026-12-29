import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoSessionHandle } from '../../lib/app/demo-facade.ts';
import { buildDemoReports } from '../../lib/app/demo-data.ts';
import { validateReport } from '../../lib/domain/reports.ts';
import { createAppFacade } from '../../lib/app/app-facade.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createAppearanceCoordinator } from '../../lib/app/appearance-coordinator.ts';
import { makeReports } from '../../scripts/benchmark-triage.mjs';
import { createFakeGitHub } from '../helpers/fake-github.mjs';

async function until(fn) {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(fn(), 'condition eventually true');
}

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

function appearance() {
  const storage = memStorage();
  return createAppearanceCoordinator({
    storage,
    getSystemLanguages: () => ['zh-CN'],
    isSystemDark: () => false,
  }).api;
}

test('buildDemoReports produces valid reports in both languages with canonical categories', () => {
  const now = Date.UTC(2026, 11, 28, 12, 0, 0);
  const zh = buildDemoReports(now, false);
  const en = buildDemoReports(now, true);
  assert.equal(zh.length, 7);
  let count = 0;
  for (const r of zh) {
    assert.ok(validateReport(r.report, r.path), 'zh report valid: ' + r.path);
    count += r.report.items.length;
  }
  for (const r of en) assert.ok(validateReport(r.report, r.path), 'en report valid: ' + r.path);
  assert.equal(count, 19);
  const allUrls = new Set(zh.flatMap((r) => r.report.items.map((i) => i.url)));
  assert.equal(allUrls.size, 16);
  assert.ok(en[0].report.items[0].title.startsWith('Demo:'));
  assert.ok(zh[0].report.items[0].title.startsWith('示例：'));
  assert.equal(en[0].report.items[0].category, '论文');
});

test('demo session handle provides isolated offline triage, accept, stats, sync no-op and export', async () => {
  const app = appearance();
  let opened = 0;
  const handle = await createDemoSessionHandle({
    appearance: app,
    openExternal: (url) => { if (url) opened++; },
    locale: 'zh-CN',
    now: () => Date.UTC(2026, 11, 28, 12, 0, 0),
  });
  try {
    const c = handle.controller;
    assert.equal(c.getState().feed.counts.total, 16);
    assert.equal(c.getState().feed.counts.pending, 12);
    assert.equal(c.getState().dirty, false, 'demo seed never marks workspace dirty');
    assert.equal(c.getState().githubConnected, false);
    assert.equal(c.getAppearanceState().locale, 'zh-CN');
    assert.equal(c.getNotificationState().settings.watchEnabled, false);

    const item = c.getState().feed.items[0];
    await c.actions.dismiss(item.id, '不感兴趣');
    await until(() => c.getState().feed.counts.dismissed === 3);
    assert.equal(c.getState().feed.counts.pending, 11);
    await c.actions.restore(item.id);
    await until(() => c.getState().feed.counts.dismissed === 2);

    const target = c.getState().feed.items.find((x) => x.category === '开源');
    await c.actions.accept(target, { kind: 'note' });
    await until(() => c.getState().feed.counts.accepted === 3);
    assert.ok(c.getState().feed.records.some((r) => r.id === target.id));

    await c.syncNow();
    assert.equal(c.getState().feed.counts.total, 16);
    assert.equal(c.supportsNotifications, false);
    assert.equal(c.supportsShareInbox, false);

    await assert.rejects(c.fetchGitHubRepoMeta('owner/repo'), /network_failed/);
    await c.exportLocalBackup();
    c.openExternalUrl('https://example.com/privacy');
    assert.equal(opened, 1);

    // language preference delegates to shared appearance controller
    c.setLanguagePreference('en');
    assert.equal(c.getAppearanceState().locale, 'en');
    c.setThemePreference('dark');
    assert.equal(c.getAppearanceState().theme, 'dark');
  } finally {
    handle.stop();
  }

  const enHandle = await createDemoSessionHandle({ appearance: app, openExternal: () => {}, locale: 'en' });
  try {
    assert.equal(enHandle.controller.getState().feed.counts.total, 16);
    assert.ok(enHandle.controller.getState().feed.items.every((i) => i.title.startsWith('Demo:')));
  } finally {
    enHandle.stop();
  }
});

test('demo session never writes or fetches from a connected GitHub repository and leaves main session untouched', async (t) => {
  const repoA = createFakeGitHub({
    ownerRepo: 'owner/alpha',
    repoId: 101,
    initialFiles: {
      ...Object.fromEntries(Object.entries(makeReports(2)).map(([path, report]) => [path, JSON.stringify(report)])),
      'records/note/KEEP.md': [
        '---',
        'id: "KEEP"',
        'kind: "note"',
        'title: "Real note"',
        'topic: ""',
        'url: ""',
        'starred: false',
        'updatedAt: "2026-12-27T00:00:00.000Z"',
        'links: []',
        '---',
        '',
        'Body',
        '',
      ].join('\n'),
    },
  });
  const storage = memStorage();
  const primary = createMemoryLocalStore();
  const external = [];
  const platform = {
    kind: 'web',
    workspace: createMemoryLocalStore(),
    workspaceFor: () => primary,
    credentials: createCredentialStore({ local: storage, session: memStorage() }),
    fetch: async (url, init) => {
      if (!String(url).startsWith('https://api.zotero.org/')) return repoA.fetch(url, init);
      external.push(init?.method || 'GET');
      return Response.json([]);
    },
    openExternal() {},
    downloadFile() {},
    syncLock: { run: (fn) => fn() },
    now: () => Date.UTC(2026, 11, 28, 12, 0, 0),
  };
  const mainFacade = createAppFacade({ platform, storage });
  const stopMain = await mainFacade.start();
  t.after(async () => { stopMain(); });

  mainFacade.setAutoSyncEnabled(false);
  await mainFacade.connectWithPat({ ownerRepo: 'owner/alpha', token: 'synthetic-token-alpha', branch: 'main', remembered: true });
  assert.ok(repoA.head(), 'connected to repo A');
  assert.deepEqual(mainFacade.getState().feed.records.map((r) => r.id), ['KEEP']);

  await mainFacade.saveZoteroCredentials({userId: '123', apiKey: 'zotero_synthetic_1234', remembered: true});
  const [one, two] = mainFacade.getState().feed.items;
  await mainFacade.actions.accept(one);
  await mainFacade.actions.dismiss(two.id, '无新意');
  await until(() => mainFacade.getState().feed.counts.dismissed === 1);
  await mainFacade.createLocalSnapshot();
  const before = structuredClone(primary.getSnapshot());
  const beforeCreds = mainFacade.getState().credentialStatus;
  const beforeStats = await mainFacade.actions.reviewStats(7);
  const beforeHistory = await mainFacade.listLocalSnapshots();
  const beforeExternal = external.length;
  assert.ok(beforeCreds.github && beforeCreds.zotero);
  assert.equal(Object.keys(before.meta.zoteroJobs).length,1);
  assert.ok(before.meta.dirtySince && beforeHistory.length);
  const headBefore = repoA.head();
  const commitCountBefore = repoA.commitCount();
  const reqCountBefore = repoA.requestLog.length;

  const demo = await createDemoSessionHandle({
    appearance: appearance(),
    openExternal: () => {},
    locale: 'zh-CN',
  });
  try {
    assert.equal(mainFacade.getState().feed.records.length, 2, 'main session untouched while demo runs');
    assert.equal(demo.controller.getState().feed.counts.total, 16);
    const first = demo.controller.getState().feed.items[0];
    await demo.controller.actions.dismiss(first.id, '无新意');
    await demo.controller.actions.accept(demo.controller.getState().feed.items[1], { kind: 'note' });
    await demo.controller.createLocalSnapshot();
    assert.equal((await demo.controller.listLocalSnapshots()).length, 1);
    await demo.controller.syncNow();
  } finally {
    demo.stop();
  }

  assert.equal(repoA.head(), headBefore, 'remote HEAD unchanged');
  assert.equal(repoA.commitCount(), commitCountBefore, 'no commits added to repo A');
  assert.equal(repoA.requestLog.length, reqCountBefore, 'demo made zero requests to repo A');
  assert.equal(repoA.filesAtHead()['records/note/KEEP.md'] !== null, true);
  assert.equal(external.length, beforeExternal);
  assert.deepEqual(mainFacade.getState().credentialStatus, beforeCreds);
  assert.deepEqual(await mainFacade.actions.reviewStats(7), beforeStats);
  assert.deepEqual(await mainFacade.listLocalSnapshots(), beforeHistory);
  assert.deepEqual(primary.getSnapshot(), before);
});

test('the demo has a shared paper, a question with replies, seeded trends, and ten reversible steps', async()=>{
 const now=Date.UTC(2026,2,8,7,50);
 const open=()=>createDemoSessionHandle({appearance:appearance(),openExternal:()=>{throw Error('unexpected external navigation')},locale:'en',now:()=>now});
 const demo=await open();
 try{
  const c=demo.controller;
  const before=c.getState().feed;
  assert.deepEqual(before.counts,{total:16,pending:12,accepted:2,dismissed:2});
  assert.equal(before.items[0].folded.length,4);
  assert.equal(new Set(before.items[0].folded.map(x=>x.source)).size,3);
  const question=before.records.find(x=>x.kind==='question');
  assert.deepEqual(before.records.filter(x=>x.links.includes(question.id)).map(r=>r.kind).sort(),['idea','note','paper','paper']);
  const comment=before.items.find(x=>x.about===question.id);
  assert.ok(before.items.find(x=>x.about===comment.id));
  const stats=await c.actions.reviewStats(7);
  assert.equal(stats.bySource.length,3);
  assert.ok(stats.bySource.every(s=>s.trend.length>=2&&s.paperReviewed>=1));
  for(let n=1;n<=10;n++){
    const next=c.getState().feed.items.find(x=>x.status==='pending');
    await c.actions.dismiss(next.id,'无新意',next.title);
    await until(()=>c.getState().undo?.count===n&&c.getState().feed.counts.pending===12-n);
  }
  for(let n=10;n>0;n--){
    await c.actions.undoReview(c.getState().undo.key);
    await until(()=>(c.getState().undo?.count||0)===n-1&&c.getState().feed.counts.pending===13-n);
  }
  assert.deepEqual(c.getState().feed.counts,before.counts);
  assert.deepEqual(await c.actions.reviewStats(7),stats);
  assert.equal(c.getState().githubConnected,false);
 }finally{demo.stop()}
 const next=await open();
 assert.equal(next.controller.getState().undo,null);
 assert.equal(next.controller.getState().feed.counts.pending,12);
 next.stop();
});

test('demo holds automatic foreground, hide, queued edits and share intake without changing saved preferences',async t=>{
  const remote=createFakeGitHub({initialFiles:Object.fromEntries(Object.entries(makeReports(1)).map(([p,r])=>[p,JSON.stringify(r)]))});
  const storage=memStorage(), store=createMemoryLocalStore();
  let foreground,hidden,shared=0;
  const controller=createAppFacade({
   platform:{
    kind:'web',workspace:createMemoryLocalStore(),workspaceFor:()=>store,
    credentials:createCredentialStore({local:storage,session:memStorage()}),
    fetch:remote.fetch,openExternal(){},downloadFile(){},syncLock:{run:f=>f()},now:Date.now,
   },storage,consumeSharedRunner:async()=>{shared++;return ['https://example.org/shared']},
   lifecycle:{
      onForeground:handler=>{foreground=handler;return ()=>{}},
      onHidden:handler=>{hidden=handler;return ()=>{}},
   },
  });
  t.after(await controller.start());
  await controller.connectWithPat({ownerRepo:remote.ownerRepo,token:'synthetic',branch:'main',remembered:true});
  controller.setAutoSyncEnabled(true);
  await controller.actions.dismiss(controller.getState().feed.items[0].id);
  const requests=remote.requestLog.length;
  controller.setDemoActive(true);
  assert.equal(controller.canAutoSync(),false);
  assert.equal(controller.getState().autoSyncEnabled,true);
  foreground();hidden();
  assert.deepEqual(await controller.consumeSharedUrls(),[]);
  assert.equal(shared,0);
  await new Promise(r=>setTimeout(r,1150));
  assert.equal(remote.requestLog.length,requests);
  assert.equal(controller.getState().dirty,true);
  controller.setDemoActive(false);
  assert.equal(controller.canAutoSync(),true);
  assert.deepEqual(await controller.consumeSharedUrls(),['https://example.org/shared']);
  assert.equal(shared,1);
  // Leaving the demo preserves work but does not upload without a real trigger.
  assert.equal(controller.getState().dirty,true);
  assert.equal(remote.requestLog.length,requests);
  foreground();
  for(let n=0;n<200&&controller.getState().dirty;n++) await new Promise(r=>setTimeout(r,20));
  assert.equal(controller.getState().dirty,false);
  assert.ok(remote.requestLog.length>requests);
  controller.setAutoSyncEnabled(false);
  controller.setDemoActive(true);
  controller.setDemoActive(false);
  assert.equal(controller.canAutoSync(),false);
  assert.equal(controller.getState().autoSyncEnabled,false);
});
