import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoSessionHandle } from '../../lib/app/demo-facade.ts';
import { buildDemoReports } from '../../lib/app/demo-data.ts';
import { validateReport } from '../../lib/domain/reports.ts';
import { createAppFacade } from '../../lib/app/app-facade.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createAppearanceCoordinator } from '../../lib/app/appearance-coordinator.ts';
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
  assert.equal(zh.length, 3);
  let count = 0;
  for (const r of zh) {
    assert.ok(validateReport(r.report, r.path), 'zh report valid: ' + r.path);
    count += r.report.items.length;
  }
  for (const r of en) assert.ok(validateReport(r.report, r.path), 'en report valid: ' + r.path);
  assert.equal(count, 12);
  const allUrls = new Set(zh.flatMap((r) => r.report.items.map((i) => i.url)));
  assert.equal(allUrls.size, 12);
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
    assert.equal(c.getState().feed.counts.total, 12);
    assert.equal(c.getState().feed.counts.pending, 12);
    assert.equal(c.getState().dirty, false, 'demo seed never marks workspace dirty');
    assert.equal(c.getState().githubConnected, false);
    assert.equal(c.getAppearanceState().locale, 'zh-CN');
    assert.equal(c.getNotificationState().settings.watchEnabled, false);

    const item = c.getState().feed.items[0];
    await c.actions.dismiss(item.id, '不感兴趣');
    await until(() => c.getState().feed.counts.dismissed === 1);
    assert.equal(c.getState().feed.counts.pending, 11);
    await c.actions.restore(item.id);
    await until(() => c.getState().feed.counts.dismissed === 0);

    const target = c.getState().feed.items.find((x) => x.category === '开源');
    await c.actions.accept(target, { kind: 'note' });
    await until(() => c.getState().feed.counts.accepted === 1);
    assert.ok(c.getState().feed.records.some((r) => r.id === target.id));

    await c.syncNow();
    assert.equal(c.getState().feed.counts.total, 12);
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
    assert.equal(enHandle.controller.getState().feed.counts.total, 12);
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
  const platform = {
    kind: 'web',
    workspace: createMemoryLocalStore(),
    credentials: createCredentialStore({ local: storage, session: memStorage() }),
    fetch: repoA.fetch,
    openExternal() {},
    downloadFile() {},
    syncLock: { run: (fn) => fn() },
    now: () => Date.UTC(2026, 11, 28, 12, 0, 0),
  };
  const mainFacade = createAppFacade({ platform, storage });
  const stopMain = await mainFacade.start();
  t.after(async () => { stopMain(); });

  await mainFacade.connectWithPat({ ownerRepo: 'owner/alpha', token: 'synthetic-token-alpha', branch: 'main', remembered: true });
  assert.ok(repoA.head(), 'connected to repo A');
  assert.deepEqual(mainFacade.getState().feed.records.map((r) => r.id), ['KEEP']);

  const headBefore = repoA.head();
  const commitCountBefore = repoA.commitCount();
  const reqCountBefore = repoA.requestLog.length;

  const demo = await createDemoSessionHandle({
    appearance: appearance(),
    openExternal: () => {},
    locale: 'zh-CN',
  });
  try {
    assert.equal(mainFacade.getState().feed.records.length, 1, 'main session untouched while demo runs');
    assert.equal(demo.controller.getState().feed.counts.total, 12);
    const first = demo.controller.getState().feed.items[0];
    await demo.controller.actions.dismiss(first.id, '无新意');
    await demo.controller.actions.accept(demo.controller.getState().feed.items[1], { kind: 'note' });
    await demo.controller.syncNow();
  } finally {
    demo.stop();
  }

  assert.equal(repoA.head(), headBefore, 'remote HEAD unchanged');
  assert.equal(repoA.commitCount(), commitCountBefore, 'no commits added to repo A');
  assert.equal(repoA.requestLog.length, reqCountBefore, 'demo made zero requests to repo A');
  assert.equal(repoA.filesAtHead()['records/note/KEEP.md'] !== null, true);
  assert.deepEqual(mainFacade.getState().feed.records.map((r) => r.id), ['KEEP']);
});
