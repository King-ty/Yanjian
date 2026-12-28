import test from 'node:test';
import assert from 'node:assert/strict';

import { createExternalServices } from '../../lib/app/external-services.ts';
import { createActions } from '../../lib/usecases.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { formatRecord } from '../../lib/domain/records.ts';

const KEY = 'ABCDEFG1234567890ABCDEFG';
const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

function rec(id = 'R1', over = {}) {
  return {
    id, kind: 'note', title: 'Note ' + id, topic: 'AI', url: 'https://example.com/' + id,
    starred: false, updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'Body', ...over,
  };
}

function setup({ zHandler = async () => json(200, []), obFake = null, ownerRepo = 'o/data', githubToken = '' } = {}) {
  const store = createMemoryLocalStore();
  const credentials = createCredentialStore({ local: memStorage(), session: memStorage() });
  const notices = [];
  let changes = 0;
  const fetchImpl = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://api.zotero.org/')) return zHandler(url, init);
    if (obFake && (url.startsWith('https://api.github.com/') || url === 'https://api.github.com/graphql')) {
      return obFake.fetch(input, init);
    }
    throw new Error('Unexpected fetch ' + url);
  };
  const actions = createActions({ store, onLocalEdit: () => { changes++; } });
  const services = createExternalServices({
    store,
    credentials,
    fetchImpl,
    getGithubToken: () => githubToken,
    getOwnerRepo: () => ownerRepo,
    actions,
    onChange: () => { changes++; },
    onNotice: (n) => notices.push(n),
  });
  return { store, credentials, actions, services, notices, changes: () => changes };
}

test('Zotero credential/config methods validation and token presence', async () => {
  const ctx = setup();
  const { services } = ctx;
  assert.equal(services.hasSlotToken('zotero'), false);
  assert.equal(services.hasSlotToken('obsidianVault'), false);

  // Missing config / token errors.
  await assert.rejects(services.fetchZoteroCollectionsList(), /请先验证并保存 Zotero/);
  await assert.rejects(services.setZoteroCollectionKey('short'), /收藏夹 Key 格式不正确/);
  await assert.rejects(services.setZoteroCollectionKey('ABCD1234'), /请先配置 Zotero/);
  assert.equal(await services.findZoteroMatch({ url: '', title: '' }), null);

  // saveZoteroCredentials with autoPush undefined omits autoPush field, with autoPush true sets it.
  const zHandler = async (url) => {
    if (url.includes('/collections')) return json(200, [{ key: 'COLL0001', data: { name: 'Inbox' } }]);
    if (url.includes('/items?q=')) return json(200, [{ key: 'ZITEM001', data: { title: 'Match', url: 'https://example.com/R1' } }]);
    return json(200, []);
  };
  const ctx2 = setup({ zHandler });
  await ctx2.services.saveZoteroCredentials({ userId: ' 123 ', apiKey: '  ' + KEY + '  ', remembered: false });
  assert.equal(ctx2.services.hasSlotToken('zotero'), true);
  assert.equal(ctx2.credentials.read('zotero').remembered, false);
  assert.equal(ctx2.store.getSnapshot().state.integrations.zotero.userId, '123');
  assert.equal('autoPush' in ctx2.store.getSnapshot().state.integrations.zotero, false);

  await ctx2.services.saveZoteroCredentials({ userId: '123', apiKey: KEY, collectionKey: ' COLL0001 ', autoPush: true, remembered: true });
  assert.equal(ctx2.store.getSnapshot().state.integrations.zotero.collectionKey, 'COLL0001');
  assert.equal(ctx2.store.getSnapshot().state.integrations.zotero.autoPush, true);

  const list = await ctx2.services.fetchZoteroCollectionsList();
  assert.deepEqual(list, [{ key: 'COLL0001', name: 'Inbox' }]);

  // CollectionKey set & clear to '' (empty skips regex).
  await ctx2.services.setZoteroCollectionKey('ABCD9999');
  assert.equal(ctx2.store.getSnapshot().state.integrations.zotero.collectionKey, 'ABCD9999');
  await ctx2.services.setZoteroCollectionKey('');
  assert.equal(ctx2.store.getSnapshot().state.integrations.zotero.collectionKey, '');

  await ctx2.services.setZoteroAutoPush(false);
  assert.equal(ctx2.store.getSnapshot().state.integrations.zotero.autoPush, false);

  ctx2.services.clearZoteroKey();
  assert.equal(ctx2.services.hasSlotToken('zotero'), false);

  // findZoteroMatch null conditions and positive match.
  assert.equal(await ctx2.services.findZoteroMatch({ url: 'https://example.com/R1', title: 'Note R1' }), null, 'no key after clear -> null');
  await ctx2.services.saveZoteroCredentials({ userId: '123', apiKey: KEY, remembered: true });
  assert.equal(await ctx2.services.findZoteroMatch({ url: '', title: 't' }), null, 'empty url -> null');
  assert.equal(await ctx2.services.findZoteroMatch({ url: 'https://example.com/R1', title: 'Match' }), null, 're-entering a key preserves manual mode');
  await ctx2.services.setZoteroMode('after-sync');
  const match = await ctx2.services.findZoteroMatch({ url: 'https://example.com/R1', title: 'Match' });
  assert.equal(match.key, 'ZITEM001');

  // setZoteroAutoPush with missing zCfg falls back userId/collectionKey '' (independent fresh store).
  const fresh = setup();
  await assert.rejects(fresh.services.setZoteroAutoPush(true), /格式不正确/);
});

test('pushZotero dedup pending guard, missing config error notice, linked/created/updated notices', async () => {
  // Missing config -> err notice and pending reset.
  const miss = setup();
  await miss.services.pushZotero(rec('M1'));
  assert.equal(miss.notices.at(-1).kind, 'err');
  assert.match(miss.notices.at(-1).text, /^Zotero：请先在「设置」中配置/);
  assert.deepEqual(miss.services.getPendingSnapshot(), { 'zotero:M1': false });

  // Controlled Zotero server for created -> updated -> linked.
  let mode = 'created';
  let holdEnabled = false;
  let holdResolve = null;
  let holdPromise = null;
  let markPostStarted = null;
  const postStarted = new Promise((r) => { markPostStarted = r; });
  const zHandler = async (url, init) => {
    if (holdEnabled && init.method === 'POST') {
      markPostStarted();
      await holdPromise;
      return json(201, { successful: { 0: { key: 'HOLDKEY1' } } });
    }
    if (mode === 'linked' && url.includes('/items?q=')) return json(200, [{ key: 'LINKED99', data: { extra: 'Yanjian-ID: R_OTHER' } }]);
    if (mode === 'hold' && url.includes('/items?q=')) return json(200, []);
    if (init.method === 'POST') return json(201, { successful: { 0: { key: 'CREATEK1' } } });
    if (init.method === 'GET' && /\/items\/[A-Z0-9]{8}\?format=json/.test(url)) return json(200, { key: 'HOLDKEY1', version: 1, data: {} });
    if (init.method === 'PUT') return new Response(null, { status: 204 });
    return json(200, []);
  };
  const ctx = setup({ zHandler });
  await ctx.services.saveZoteroCredentials({ userId: '123', apiKey: KEY, remembered: true });

  mode = 'hold';
  holdEnabled = true;
  holdPromise = new Promise((r) => { holdResolve = r; });
  await ctx.store.transact(tx=>{
    tx.putRecord(rec('R1'));
    tx.putRecord(rec('R_OTHER',{title:'Other',url:'https://example.com/other'}));
  });
  const p1 = ctx.services.pushZotero(rec('R1'));
  await postStarted;
  assert.equal(ctx.services.getPendingSnapshot()['zotero:R1'], true);
  // Re-entrant call while pending returns early without throwing or double pushing.
  await ctx.services.pushZotero(rec('R1'));
  holdEnabled = false;
  mode = 'created';
  holdResolve();
  await p1;
  assert.equal(ctx.services.getPendingSnapshot()['zotero:R1'], false);
  assert.match(ctx.notices.at(-1).text, /已推送到 Zotero/);
  assert.equal(ctx.store.getSnapshot().state.integrations.links.R1.zotero.key, 'HOLDKEY1');

  // Second push uses existingKey from links -> updated notice (已更新).
  await ctx.services.pushZotero(rec('R1'));
  assert.match(ctx.notices.at(-1).text, /已更新 Zotero/);

  // Push a different record that matches pre-check -> linked notice (已关联).
  mode = 'linked';
  await ctx.services.pushZotero(rec('R_OTHER', { title: 'Other', url: 'https://example.com/other' }));
  assert.match(ctx.notices.at(-1).text, /已关联 Zotero/);
});

test('saveObsidianConfig with/without token, pushObsidian token fallback and all status notices', async () => {
  const r = rec('OB1', { kind: 'note', title: 'Vault Note', links: ['Q_T'] });
  const qRec = rec('Q_T', { kind: 'question', title: 'Question Title' });
  const fake = createFakeGitHub({ ownerRepo: 'o/data', repoId: 123456, initialFiles: {} });

  const mkObCtx = (cfgOverride = {}, ghToken = 'gh-main-token') => {
    const ctx = setup({ obFake: fake, ownerRepo: 'o/data', githubToken: ghToken });
    ctx.store.getSnapshot().state.records = { [r.id]: r, [qRec.id]: qRec };
    return ctx;
  };

  // Missing obCfg -> err notice.
  const c1 = mkObCtx();
  await c1.services.pushObsidian(r);
  assert.match(c1.notices.at(-1).text, /配置 Obsidian vault 仓库/);

  // obCfg exists, no vaultToken credential, different repo from ownerRepo -> token error notice.
  const obCfg = { repo: 'o/data', repoId: '123456', branch: 'main', dir: 'Notes', vault: 'V' };
  const c2 = mkObCtx();
  await c2.services.saveObsidianConfig({ ...obCfg, repo: 'o/other-repo' }, '', true);
  assert.equal(c2.services.hasSlotToken('obsidianVault'), false);
  await c2.services.pushObsidian(r);
  assert.match(c2.notices.at(-1).text, /vault 专用 Fine-grained Token/);
  await c2.services.saveObsidianConfig(obCfg, '', true);

  // Same repo as ownerRepo -> falls back to getGithubToken() -> creates note (created notice + deepLink + link saved).
  await c2.services.pushObsidian(r);
  assert.equal(c2.notices.at(-1).kind, 'ok', JSON.stringify(c2.notices.at(-1)));
  assert.match(c2.notices.at(-1).text, /Obsidian 已创建（点击打开笔记）/);
  assert.ok(c2.notices.at(-1).deepLink.startsWith('obsidian://open?'));
  assert.equal(c2.store.getSnapshot().state.integrations.links.OB1.obsidian.vault, 'V');

  // Unchanged push on same content -> 无变化 notice.
  await c2.services.pushObsidian(r);
  assert.match(c2.notices.at(-1).text, /无变化/);

  // Updated push with changed body -> 已更新 notice.
  await c2.services.pushObsidian({ ...r, body: 'Changed!' });
  assert.match(c2.notices.at(-1).text, /Obsidian 已更新/);

  // saveObsidianConfig with non-empty vaultToken saves dedicated credential (trimmed).
  const obCfg2 = { ...obCfg, repo: 'o/other-vault', vault: 'OtherV' };
  await c2.services.saveObsidianConfig(obCfg2, '  pat_dedicated_vault_token  ', false);
  assert.equal(c2.credentials.read('obsidianVault').token, 'pat_dedicated_vault_token');
  assert.equal(c2.credentials.read('obsidianVault').remembered, false);

  // pushObsidian concurrent pending guard for obsidian key.
  const holdOb = mkObCtx();
  await holdOb.services.saveObsidianConfig(obCfg, '', true);
  // Simulate pending flag by launching two overlapping pushes with slow lookup via onRequest.
  let release;
  const gate = new Promise((res) => { release = res; });
  fake.hooks.onRequest = async ({ method, url }) => {
    if (method === 'GET' && url.includes('/contents/') && url.includes('Research') === false) return null;
    return null;
  };
  fake.hooks.beforeCommitMutation = async () => { await gate; };
  const p = holdOb.services.pushObsidian(r);
  await new Promise((res) => setTimeout(res, 10));
  const pendingSnap = holdOb.services.getPendingSnapshot();
  if (pendingSnap['obsidian:' + r.id]) {
    await holdOb.services.pushObsidian(r);
  }
  release();
  await p;
  assert.equal(holdOb.services.getPendingSnapshot()['obsidian:' + r.id], false);
});
