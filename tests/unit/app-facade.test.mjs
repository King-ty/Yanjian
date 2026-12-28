import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { createAppFacade } from '../../lib/app/app-facade.ts';
import { createConnectionConfigStore } from '../../lib/app/connection-config.ts';
import { startOAuthFlow, OAUTH_FLOW_KEY } from '../../lib/app/oauth-flow.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { formatRecord } from '../../lib/domain/records.ts';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

function seedFake() {
  const rec = {
    id: 'Q1', kind: 'question', title: 'Facade Question', topic: 'Agents',
    url: 'https://example.com/q1', starred: false, updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'Q body',
  };
  return createFakeGitHub({
    initialFiles: {
      'records/question/Q1.md': formatRecord(rec),
      'data/desk.json': JSON.stringify({ version: 1, entries: [rec] }) + '\n',
      'data/state.json': JSON.stringify({ version: 1, order: ['Q1'] }) + '\n',
      'interests.md': '# Reading interests\n',
      'inbox/2026-12-25-daily.json': JSON.stringify({
        date: '2026-12-25', task: 'daily',
        items: [
          { title: 'Facade Paper One', category: '论文', url: 'https://arxiv.org/abs/2601.12345', topic: 'LLM', body: 'paper one body' },
          { title: 'Facade Paper Two', category: '论文', url: 'https://arxiv.org/abs/2601.54321', topic: 'LLM', body: 'paper two body' },
        ],
      }) + '\n',
    },
  });
}

function buildFacade(fake, extras = {}) {
  const store = createMemoryLocalStore();
  const local = memoryStorage();
  const session = memoryStorage();
  const credentials = createCredentialStore({ local, session });
  const externalOpened = [];
  const downloads = [];
  const zoteroCalls = [];

  const fetchImpl = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://api.zotero.org/')) {
      const headers = new Headers(init.headers || {});
      zoteroCalls.push({ url, method: init.method || 'GET', headers: Object.fromEntries(headers.entries()), body: init.body });
      if (url.includes('/collections')) {
        return new Response(JSON.stringify([{ key: 'COLL1234', data: { name: 'Research' } }]), { status: 200 });
      }
      if (init.method === 'POST') {
        return new Response(JSON.stringify({ successful: { '0': { key: 'ITEM5678' } } }), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    }
    return fake.fetch(input, init);
  };

  const platform = {
    kind: 'node',
    workspace: store,
    credentials,
    fetch: fetchImpl,
    openExternal: (u) => externalOpened.push(u),
    downloadFile: (name, content) => downloads.push({ name, content }),
    syncLock: { run: (w) => w() },
    now: () => Date.now(),
  };

  const facade = createAppFacade({
    platform,
    storage: local,
    sessionStorage: session,
    ...extras,
  });
  return { facade, store, local, session, externalOpened, downloads, zoteroCalls, credentials };
}

test('connection config store survives corrupt JSON and throwing storage', () => {
  const s = memoryStorage();
  s.setItem('yanjian.connection.v1', '{bad json');
  const cfg = createConnectionConfigStore(s, { ownerRepo: 'fallback/repo' });
  assert.equal(cfg.getConnection().ownerRepo, 'fallback/repo');

  const throwing = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
    removeItem() {},
  };
  const cfg2 = createConnectionConfigStore(throwing, { ownerRepo: 'r/r2' });
  assert.equal(cfg2.getConnection().ownerRepo, 'r/r2');
  assert.equal(cfg2.getAutoSyncEnabled(), true);
});

test('startOAuthFlow builds valid PKCE challenge matching stored verifier and navigates to GitHub', async () => {
  const storage = memoryStorage();
  let navigatedTo = '';
  await startOAuthFlow({
    gatewayUrl: 'https://gw.example.com',
    remembered: false,
    baseUrl: '/Yanjian/',
    origin: 'https://king-ty.github.io',
    storage,
    fetchImpl: async (url) => {
      assert.equal(url, 'https://gw.example.com/auth/config');
      return new Response(JSON.stringify({ clientId: 'Iv1.testid' }), { status: 200 });
    },
    navigate: (u) => { navigatedTo = u; },
    returnHash: '#inbox',
  });

  const flow = JSON.parse(storage.getItem(OAUTH_FLOW_KEY));
  assert.equal(flow.redirectUri, 'https://king-ty.github.io/Yanjian/auth/callback');
  assert.equal(flow.remembered, false);

  const u = new URL(navigatedTo);
  assert.equal(u.origin + u.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(u.searchParams.get('client_id'), 'Iv1.testid');
  assert.equal(u.searchParams.get('state'), flow.state);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');

  const expectedChallenge = createHash('sha256')
    .update(flow.codeVerifier)
    .digest('base64url');
  assert.equal(u.searchParams.get('code_challenge'), expectedChallenge);
});

test('AppFacade runs end-to-end in pure Node: PAT connect, local-first dismiss + queue flush, autoPush Zotero, single accept entry', async () => {
  const fake = seedFake();
  const { facade, local, zoteroCalls, downloads } = buildFacade(fake);
  const dispose = await facade.start();
  try {
    assert.equal(facade.getState().githubConnected, false);

    await facade.connectWithPat({
      ownerRepo: fake.ownerRepo,
      token: 'github_pat_unit_test',
      remembered: false,
    });
    assert.equal(facade.getState().githubConnected, true);
    assert.equal(facade.getState().connection.expectedRepoId, 123456);
    assert.ok(facade.getState().feed.items.length >= 2, 'initial sync pulled candidates');

    // Unremembered token never persisted to local storage.
    assert.equal(JSON.stringify(local.dump()).includes('github_pat_unit_test'), false);

    // Local-first dismiss: immediate state change, zero remote commits before flush.
    const pending = facade.getState().feed.items.find((it) => it.status === 'pending');
    const commitsBefore = fake.commitCount();
    await facade.actions.dismiss(pending.id, '不相关');
    assert.equal(facade.getState().dirty, true);
    assert.equal(fake.commitCount(), commitsBefore, 'dismiss itself made zero remote commits');

    await facade.syncNow();
    assert.equal(facade.getState().dirty, false);
    assert.equal(facade.getState().syncPhase, 'idle');
    assert.equal(fake.commitCount(), commitsBefore + 1);

    // Repeated manual sync is clean and idempotent (no counter leak).
    await facade.syncNow();
    await facade.syncNow();
    assert.equal(facade.getState().syncPhase, 'idle');
    assert.equal(fake.commitCount(), commitsBefore + 1);

    // Configure Zotero + autoPush, then accept via canonical actions.accept.
    await facade.saveZoteroCredentials({
      userId: '12345',
      apiKey: 'zotero_key_1234567890',
      collectionKey: '',
      autoPush: true,
      remembered: true,
    });
    assert.ok(zoteroCalls.some((c) => c.url.includes('/collections')));

    const pending2 = facade.getState().feed.items.find((it) => it.status === 'pending' && it.id !== pending.id);
    assert.ok(pending2);
    assert.equal(typeof facade.actions.accept, 'function');
    assert.equal('acceptCandidate' in facade, false, 'old duplicate acceptCandidate entry removed');

    await facade.actions.accept(pending2);
    // autoPush runs asynchronously after local accept.
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const links = facade.getState().integrations.links || {};
      if (links[pending2.id]?.zotero?.key === 'ITEM5678') break;
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.equal(facade.getState().integrations.links?.[pending2.id]?.zotero?.key, 'ITEM5678');
    const postCall = zoteroCalls.find((c) => c.method === 'POST');
    assert.ok(postCall, 'Zotero POST fired by autoPush');
    assert.ok(postCall.headers['zotero-write-token'], 'idempotent Zotero-Write-Token header present');

    // Duplicate-source accept reuses existing record ID and skips redundant autoPush.
    const postCountBefore = zoteroCalls.filter((c) => c.method === 'POST').length;
    const callsBeforeRepeat = zoteroCalls.length;
    assert.equal(await facade.actions.accept(pending2), pending2.id);
    assert.equal(zoteroCalls.length, callsBeforeRepeat, 'repeat ID does not trigger a lookup or push');
    const dupAcceptedId = await facade.actions.accept({
      id: 'DUP_CAND_PDF',
      category: '论文',
      title: 'Paper Two PDF mirror',
      topic: 'LLM',
      url: 'https://arxiv.org/pdf/2601.54321.pdf',
      body: 'duplicate source',
    });
    assert.equal(dupAcceptedId, pending2.id);
    assert.equal(facade.getState().feed.records.some((r) => r.id === 'DUP_CAND_PDF'), false);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(
      zoteroCalls.filter((c) => c.method === 'POST').length,
      postCountBefore,
      'autoPush skipped when accept reuses an existing formal record',
    );

    await facade.exportLocalBackup();
    assert.equal(downloads.length, 1);
    assert.equal(JSON.parse(downloads[0].content).note, '本导出不含任何 GitHub/Zotero Token');
  } finally {
    dispose();
  }
});
