import {openBackup} from '../../lib/domain/backup.ts';
import test from 'node:test';
import assert from 'node:assert/strict';

import { createAppFacade } from '../../lib/app/app-facade.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { formatRecord, indexText, viewOf, stateText } from '../../lib/domain/records.ts';
import { candidateId } from '../../lib/domain/reports.ts';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

async function fixtureFiles() {
  const q1 = {
    id: 'Q1', kind: 'question', title: 'Q one', topic: 'AI', url: 'https://example.com/q1',
    starred: false, updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: 'qb',
  };
  const daily = {
    date: '2026-12-25', task: 'daily',
    items: [{ title: 'Cand A', category: '论文', url: 'https://arxiv.org/abs/2601.55555', topic: 'RL', body: 'abs' }],
  };
  const legacyDesk = { version: 1, entries: [q1], dismissed: [] };
  void candidateId;
  return {
    'records/question/Q1.md': formatRecord(q1),
    'data/desk.json': indexText(viewOf(legacyDesk)),
    'data/state.json': stateText(legacyDesk),
    'data/aliases.json': '{}\n',
    'interests.md': '# Interests\n',
    'inbox/2026-12-25-daily.json': JSON.stringify(daily, null, 2) + '\n',
  };
}

function makePlatform({ fake, extraFetch, credsLocal, credsSession }) {
  const opened = [];
  const downloads = [];
  const fetchImpl = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://api.github.com/') || url === 'https://api.github.com/graphql') {
      return fake.fetch(input, init);
    }
    return extraFetch(url, init);
  };
  const platform = {
    kind: 'web',
    workspace: createMemoryLocalStore(),
    credentials: createCredentialStore({
      local: credsLocal || memStorage(),
      session: credsSession || memStorage(),
    }),
    fetch: fetchImpl,
    openExternal: (url) => opened.push(url),
    downloadFile: (name, contents) => downloads.push({ name, contents }),
    syncLock: { run: (fn) => fn() },
    now: () => 1735200000000,
  };
  return { platform, opened, downloads };
}

function makeFacade(overrides = {}) {
  return (async () => {
    const files = await fixtureFiles();
    const fake = createFakeGitHub({ ownerRepo: 'me/data', repoId: 999, initialFiles: files, privateRepo: overrides.privateRepo ?? true });
    const sessionStorage = memStorage();
    const storage = memStorage();
    const extraFetch = overrides.extraFetch || (async (url) => {
      if (url.startsWith('https://gw.example/auth/agent-tokens')) {
        return new Response(JSON.stringify({ tokens: [{ id: 't1', agent: 'kimi' }], ok: true, token: 'minted', id: 'newid' }), { status: 200 });
      }
      if (url === 'https://gw.example/auth/config') {
        return new Response(JSON.stringify({ clientId: 'Iv1.facade' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 999, private: true }), { status: 200 });
    });
    const { platform, opened, downloads } = makePlatform({ fake, extraFetch });
    if (overrides.preGithubToken) {
      platform.credentials.save('github', { token: overrides.preGithubToken, remembered: true });
    }
    const navigateCalls = [];
    let persistCalled = 0;
    let updateHandler = null;
    let stopUpdatesCalled = 0;
    let applyCalled = 0;
    const deps = {
      platform,
      storage,
      sessionStorage,
      oauthBaseUrl: '/Yanjian/',
      oauthOrigin: 'https://king-ty.github.io',
      navigateTo: overrides.noNavigate ? undefined : (url) => navigateCalls.push(url),
      persistStorage: async () => { persistCalled++; },
      watchUpdates: (onUpdate) => {
        updateHandler = onUpdate;
        return () => { stopUpdatesCalled++; };
      },
      returnHash: overrides.returnHash,
    };
    const facade = createAppFacade(deps);
    return {
      facade, platform, fake, storage, sessionStorage, opened, downloads, navigateCalls,
      triggerUpdate: () => updateHandler && updateHandler(() => { applyCalled++; }),
      getApplyCalled: () => applyCalled,
      getPersistCalled: () => persistCalled,
      getStopUpdates: () => stopUpdatesCalled,
    };
  })();
}

test('app-facade lifecycle start/stop, subscribe, config setters, watchUpdates and applyWebUpdate', async () => {
  const ctx = await makeFacade();
  const { facade } = ctx;
  let notified = 0;
  const unsub = facade.subscribe(() => { notified++; });
  const stop = await facade.start();
  assert.equal(facade.getState().ready, true);
  assert.ok(ctx.getPersistCalled() >= 1);

  await facade.startOAuth(true).catch(() => {}); // gatewayUrl empty -> startOAuthFlow rejects https check

  facade.setGatewayUrl(' https://gw.example ');
  assert.equal(facade.getState().gatewayUrl, 'https://gw.example');
  facade.setAutoSyncEnabled(false);
  assert.equal(facade.getState().autoSyncEnabled, false);
  assert.equal(facade.canAutoSync(), false);
  facade.setAutoSyncEnabled(true);

  ctx.triggerUpdate();
  assert.equal(facade.getState().updateAvailable, true);
  facade.applyWebUpdate();
  assert.equal(ctx.getApplyCalled(), 1);
  // When no updateApply captured yet, applyWebUpdate is safe no-op (covered by fresh facade below).
  facade.applyWebUpdate();

  assert.ok(notified > 0);
  unsub();
  const after = notified;
  facade.setGatewayUrl('https://gw2.example');
  assert.equal(notified, after, 'unsubscribed listener no longer called');

  stop();
  stop(); // idempotent
  assert.equal(ctx.getStopUpdates(), 1);

  // Fresh facade without navigateTo: startOAuth throws explicit unsupported error; applyWebUpdate before update is no-op.
  const noNav = await makeFacade({ noNavigate: true });
  await noNav.facade.start();
  await assert.rejects(noNav.facade.startOAuth(false), /当前环境不支持跳转授权/);
  noNav.facade.applyWebUpdate();
});

test('connectWithPat validation, permissions, expectedRepoId and real sync; disconnectGitHub', async () => {
  const ctx = await makeFacade();
  const { facade } = ctx;
  await assert.rejects(facade.connectWithPat({ ownerRepo: 'bad', token: 't', remembered: true }), /仓库格式应为/);

  // Public repo refused.
  const pubCtx = await makeFacade({ privateRepo: false });
  await assert.rejects(pubCtx.facade.connectWithPat({ ownerRepo: 'me/data', token: 'tok', remembered: true }), /Private 私有仓库/);

  // expectedRepoId mismatch.
  await assert.rejects(
    facade.connectWithPat({ ownerRepo: 'me/data', token: 'tok', remembered: true, expectedRepoId: 12345 }),
    /仓库数字 ID 与预期不符/,
  );

  // Read-only permission (permissions.push === false).
  const baseFetch = ctx.fake.fetch;
  ctx.fake.fetch = async (url, init) => {
    const u = new URL(url);
    if (u.pathname === '/repos/me/data' && (init?.method || 'GET') === 'GET') {
      return new Response(JSON.stringify({ id: 999, private: true, full_name: 'me/data', permissions: { push: false } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return baseFetch(url, init);
  };
  await assert.rejects(
    facade.connectWithPat({ ownerRepo: 'me/data', token: 'tok', remembered: true }),
    /只有读取权限/,
  );
  ctx.fake.fetch = baseFetch;

  // Success with GitHub URL normalization (https://github.com/me/data.git/).
  await facade.connectWithPat({ ownerRepo: 'https://github.com/me/data.git/', branch: 'main', token: 'pat-secret-123', remembered: false });
  assert.equal(facade.getState().connection.ownerRepo, 'me/data');
  assert.equal(facade.getState().connection.expectedRepoId, 999);
  assert.equal(facade.getState().githubConnected, true);
  assert.equal(facade.getState().githubRemembered, false);
  assert.equal(facade.canAutoSync(), true);
  assert.ok(facade.getState().feed.items.length >= 1 || facade.getState().feed.records.length >= 1);

  // startOAuth with gateway configured, using sessionStorage & returnHash callback, and without returnHash dep.
  facade.setGatewayUrl('https://gw.example');
  await facade.startOAuth(false);
  assert.equal(ctx.navigateCalls.length, 1);
  assert.ok(ctx.navigateCalls[0].startsWith('https://github.com/login/oauth/authorize?'));
  assert.ok(ctx.sessionStorage.getItem('yanjian.oauth.flow.v1') !== null);

  // Agent token admin methods on facade.
  facade.setGatewayUrl('https://gw.example');
  const tokens = await facade.listAgentTokens();
  assert.deepEqual(tokens, [{ id: 't1', agent: 'kimi' }]);
  const minted = await facade.mintAgentToken('codex', 7);
  assert.equal(minted.token, 'minted');
  await facade.revokeAgentToken('hash-1');
  ctx.storage.removeItem('yanjian.gateway.approved.v2');
  await assert.rejects(facade.listAgentTokens(), /兼容网关/);
  await assert.rejects(facade.mintAgentToken('a', 30), /兼容网关/);
  await assert.rejects(facade.revokeAgentToken('stale'), /兼容网关/);

  // Deleted records delegation via facade.
  await facade.actions.accept({ id: 'DELME1', category: '笔记', title: 'To Delete', topic: '', url: '', body: 'b' });
  await facade.actions.deleteRecord('DELME1');
  const deletedList = await facade.listDeletedRecords();
  assert.ok(deletedList.some((d) => d.tombstone.id === 'DELME1'));
  assert.equal(await facade.restoreDeletedRecord('DELME1'), true);

  facade.disconnectGitHub();
  assert.equal(facade.getState().githubConnected, false);
  assert.equal(facade.canAutoSync(), false);
});

test('fetchGitHubRepoMeta, hasSlotToken, openObsidianLink, openExternalUrl, backup export and externalNotice lifecycle', async () => {
  const preCredLocal = memStorage();
  const ctx = await makeFacade({ preGithubToken: 'tok-in-cred' });
  const { facade, platform } = ctx;
  await facade.start();

  assert.equal(facade.hasSlotToken('zotero'), false);
  assert.equal(facade.hasSlotToken('obsidianVault'), false);

  await assert.rejects(facade.fetchGitHubRepoMeta('bad'), /仓库格式应为/);
  const anonPlatform = {
    ...platform,
    fetch: async (url, init) => {
      assert.equal(init.headers.Authorization, undefined, 'no token -> no Authorization header');
      return new Response(JSON.stringify({ id: 999, private: true }), { status: 200 });
    },
  };
  const anonFacade = createAppFacade({ platform: anonPlatform, storage: ctx.storage });
  const meta = await anonFacade.fetchGitHubRepoMeta('me/data');
  assert.equal(meta.id, 999);
  assert.equal(meta.private, true);
  const meta2 = await facade.fetchGitHubRepoMeta('me/data', 'explicit-tok');
  assert.equal(meta2.id, 999);

  // Error HTTP status from non-GitHub route -> explicit error message.
  const badMetaFacade = createAppFacade({
    platform: { ...platform, fetch: async () => new Response('err', { status: 500 }) },
    storage: ctx.storage,
  });
  await assert.rejects(badMetaFacade.fetchGitHubRepoMeta('me/data'), /HTTP 500/);

  // openExternalUrl allowlist & scheme branches.
  facade.openExternalUrl('https://example.com/x');
  facade.openExternalUrl('obsidian://open?vault=V&file=F');
  facade.openExternalUrl('zotero://select/items/1');
  facade.openExternalUrl('javascript:alert(1)');
  facade.openExternalUrl('http://insecure.example');
  assert.equal(ctx.opened.length, 3);

  // openObsidianLink with no link -> no-op; with link -> opens encoded deep link stripping .md.
  facade.openObsidianLink('Q1');
  assert.equal(ctx.opened.length, 3);
  await facade.actions.saveIntegrations({
    ...facade.getState().integrations,
    links: { Q1: { obsidian: { path: 'Dir/My Note.md', vault: 'My Vault' } } },
  });
  facade.openObsidianLink('Q1');
  assert.equal(ctx.opened.at(-1), 'obsidian://open?vault=My%20Vault&file=Dir%2FMy%20Note');

  // exportLocalBackup downloads JSON without token fields.
  await facade.exportLocalBackup();
  assert.equal(ctx.downloads.length, 1);
  assert.match(ctx.downloads[0].name, /^yanjian-local-backup-\d+\.json$/);
  const parsedBackup = JSON.parse(ctx.downloads[0].contents);
  const restored=await openBackup(ctx.downloads[0].contents);
  assert.ok(restored.state && parsedBackup.note.includes('不含任何'));
  assert.equal(restored.state.integrations.links.Q1.obsidian.path,'Dir/My Note.md');
  assert.ok(!ctx.downloads[0].contents.includes('tok-in-cred'));

  // External notice set on failing Zotero push, then cleared.
  await facade.pushZotero({ id: 'R1', kind: 'note', title: 'R', topic: '', url: '', starred: false, updatedAt: '2026-01-01', links: [], body: '' });
  assert.equal(facade.getState().externalNotice?.kind, 'err');
  facade.clearExternalNotice();
  assert.equal(facade.getState().externalNotice, null);

  void preCredLocal;
});

test('AppFacade applyOAuthResult and oauthFlowRunner handle repo switching, expectedRepoId, expiry and no-repo branch', async () => {
  const files = await fixtureFiles();
  const fake = createFakeGitHub({ ownerRepo: 'me/data', repoId: 999, initialFiles: files, privateRepo: true });
  const build = (extraDeps = {}, repoRewrite = null) => {
    const storage = memStorage();
    const sessionStorage = memStorage();
    const { platform } = makePlatform({
      fake,
      credsLocal: memStorage(),
      credsSession: sessionStorage,
      extraFetch: async (url) => new Response(JSON.stringify({ clientId: 'Iv1.facade' }), { status: 200 }),
    });
    const baseFetch = platform.fetch;
    platform.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (repoRewrite && url.includes(repoRewrite.from)) return fake.fetch(url.replace(repoRewrite.from, repoRewrite.to), init);
      return baseFetch(input, init);
    };
    const facade = createAppFacade({
      platform,
      storage,
      sessionStorage,
      configDefaults: { gatewayUrl: 'https://gw.example', ownerRepo: '' },
      oauthBaseUrl: '/Yanjian/',
      oauthOrigin: 'https://king-ty.github.io',
      ...extraDeps,
    });
    return { facade, platform, storage, sessionStorage };
  };

  // 1. ownerRepo empty branch -> no syncNow, expiresIn omitted path
  const fresh = build();
  await fresh.facade.applyOAuthResult({ token: 'tok_empty_repo_123456', remembered: false, returnHash: '#inbox', branch: '', redirectUri: 'https://king-ty.github.io/Yanjian/auth/callback' });
  assert.equal(fresh.facade.getState().githubConnected, true);
  assert.equal(fresh.platform.workspace.getSnapshot().base.headOid, '');

  // 2. oauthFlowRunner branch with returnHash dep omitted and with deps.returnHash
  let seenHash = '';
  const ctx1 = build({
    oauthFlowRunner: async (o) => {
      seenHash = o.returnHash;
      await o.applyResult({ token: 'tok_full_oauth_123', remembered: true, expiresIn: 3600, returnHash: o.returnHash, ownerRepo: 'me/data', branch: 'main', expectedRepoId: 999, redirectUri: 'https://king-ty.github.io/Yanjian/auth/callback' });
    },
  });
  await assert.rejects(ctx1.facade.startOAuth(true), /兼容网关/);
  ctx1.facade.setGatewayUrl('https://gw.example');
  await ctx1.facade.startOAuth(true);
  assert.equal(seenHash, '#inbox');
  assert.equal(ctx1.facade.getState().feed.records.find(r=>r.id==='Q1').title,'Q one');
  assert.equal(ctx1.platform.workspace.getSnapshot().state.records.Q1,undefined);
  assert.equal(ctx1.platform.credentials.read('github').expiresAt, 1735200000000 + 3600 * 1000);

  const ctx2 = build({
    returnHash: () => '#library',
    oauthFlowRunner: async (o) => {
      seenHash = o.returnHash;
      await o.applyResult({ token: 'tok_second_12345', remembered: true, returnHash: o.returnHash, branch: '', redirectUri: 'https://king-ty.github.io/Yanjian/auth/callback' });
    },
  });
  // Preload connection with expectedRepoId via applyResult once, then re-run with omitted ownerRepo & expectedRepoId
  await ctx2.facade.applyOAuthResult({ token: 'tok_seed_123456', remembered: true, returnHash: '#inbox', ownerRepo: 'me/data', branch: 'dev', expectedRepoId: 999, redirectUri: 'https://king-ty.github.io/Yanjian/auth/callback' });
  ctx2.facade.setGatewayUrl('https://gw.example');
  await ctx2.facade.startOAuth(false);
  assert.equal(seenHash, '#library');
  assert.equal(ctx2.platform.credentials.read('github').expiresAt, undefined);

  // 3. Refuse a mismatched repository returned during an OAuth switch.
  const ctx3 = build({
    oauthFlowRunner: async (o) => {
      await o.applyResult({ token: 'tok_other_1234567', remembered: true, returnHash: '#inbox', ownerRepo: 'other/repo', branch: 'main', redirectUri: 'https://king-ty.github.io/Yanjian/auth/callback' });
    },
  }, { from: 'https://api.github.com/repos/other/repo', to: 'https://api.github.com/repos/me/data' });
  ctx3.facade.setGatewayUrl('https://gw.example');
  await assert.rejects(ctx3.facade.startOAuth(true), /数字 ID/);
  assert.equal(ctx3.storage.getItem('yanjian.connection.v1'), null);
});
