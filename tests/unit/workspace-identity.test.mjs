import test from 'node:test';
import {createNavigatorLock, LockBusyError} from '../../lib/platform/locks.ts';
import assert from 'node:assert/strict';
import { createAppFacade } from '../../lib/app/app-facade.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { formatRecord } from '../../lib/domain/records.ts';

function memory(){
  const map = new Map();
  return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
}
const note = id => ({ id, kind: 'note', title:id, url:'', topic:'', starred:false, updatedAt:'2026-12-24T09:00:00.000Z', links:[], body:'Body '+id });
const repository = (name, repoId, file) => createFakeGitHub({ownerRepo:'owner/'+name, repoId, initialFiles:{['records/note/'+file+'.md']:formatRecord(note(file))}});
const connect = (facade, repo, branch='main')=>facade.connectWithPat({ ownerRepo: repo.ownerRepo, token:'synthetic-'+repo.ownerRepo.split('/')[1], branch, remembered:true });
function setup() {
  const A=repository('alpha',123,'NOTE_A');
  const B=repository('beta',456,'NOTE_B');
  const repos = [A,B];
  const storage=memory();
  const downloads=[];
  const platform={
    kind:'web', workspace:createMemoryLocalStore(),
    credentials:createCredentialStore({local:storage,session:memory()}),
    async fetch(url, init) {
      const vars=url.endsWith('/graphql')?JSON.parse(init.body).variables:{};
      const target=vars.input?.branch?.repositoryNameWithOwner ?? (vars.owner+'/'+vars.name);
      const repo=repos.find(r=>url.includes('/repos/'+r.ownerRepo) || target===r.ownerRepo);
      assert.ok(repo, 'unexpected request');
      return repo.fetch(url,init);
    },
    openExternal(){}, downloadFile:(name,s)=>downloads.push(JSON.parse(s)),
    syncLock:{run:fn=>fn()}, now:()=>1735200000000,
  };
  const facade=createAppFacade({platform,storage});
  facade.setAutoSyncEnabled(false);
  return {A,B,facade,storage,repos,downloads,platform};
}
function ids(facade){return facade.getState().feed.records.map(r=>r.id).sort();}
test('a second connection cannot publish edits from the first library, even after disconnect',async t=>{
  const {A,B,facade}=setup();
  t.after(await facade.start());
  await connect(facade,A);
  assert.deepEqual(ids(facade),['NOTE_A']);
  await facade.actions.saveRecord(note('OFFLINE_A'));
  await facade.actions.saveInterests('alpha private');
  facade.disconnectGitHub();
  await connect(facade,B);
  assert.deepEqual(ids(facade),['NOTE_B']);
  assert.equal(B.readFileAtHead('records/note/OFFLINE_A.md'),null);
  assert.equal(B.readFileAtHead('records/note/NOTE_A.md'),null);
  assert.notEqual(B.readFileAtHead('interests.md'),'alpha private');
  assert.equal(A.readFileAtHead('records/note/OFFLINE_A.md'),null);
  await connect(facade,A);
  assert.deepEqual(ids(facade),['NOTE_A','OFFLINE_A']);
  assert.equal(facade.getState().interests,'alpha private');
  assert.ok(A.readFileAtHead('records/note/OFFLINE_A.md'));
});

test('unowned legacy notes remain local, branch changes isolate drafts, a verified rename keeps them',async t=>{
  const {A,repos,facade}=setup();
  t.after(await facade.start());
  await facade.actions.saveRecord(note('OLD_CACHE'));
  A.branches.set('draft',A.head());
  await connect(facade,A);
  const key=facade.getState().workspaceKey;
  assert.equal(A.readFileAtHead('records/note/OLD_CACHE.md'),null);
  await facade.actions.saveRecord(note('IN_MAIN'));
  await connect(facade,A,'draft');
  assert.notEqual(key,facade.getState().workspaceKey);
  assert.deepEqual(ids(facade),['NOTE_A']);
  await facade.actions.saveRecord(note('IN_DRAFT'));
  const renamed=repository('renamed',123,'NOTE_A');
  repos.push(renamed);
  await connect(facade,renamed);
  assert.equal(key,facade.getState().workspaceKey);
  assert.deepEqual(ids(facade),['IN_MAIN','NOTE_A']);
  assert.equal(renamed.readFileAtHead('records/note/IN_DRAFT.md'),null);
  await facade.openLocalWorkspace();
  assert.equal(facade.getState().githubConnected,false);
  assert.deepEqual(ids(facade),['OLD_CACHE']);
});

test('late remote results cannot change a switched workspace or redirect to the new branch',async t=>{
  const {A,B,facade}=setup();
  t.after(await facade.start());
  await connect(facade,A);
  await facade.actions.saveRecord(note('SLOW_A'));
  const entered=Promise.withResolvers(), release=Promise.withResolvers();
  A.hooks.beforeCommitMutation=async()=>{entered.resolve();await release.promise;};
  const inflight=facade.syncNow();
  await entered.promise;
  await connect(facade,B);
  release.resolve();
  await inflight;
  assert.deepEqual(ids(facade),['NOTE_B']);
  assert.equal(facade.getState().lastError,null);
  assert.equal(B.readFileAtHead('records/note/SLOW_A.md'),null);
  await connect(facade,A);
  assert.ok(A.readFileAtHead('records/note/SLOW_A.md'));
});

function testLockManager() {
  const active = new Set();
  return {
    async request(name, options, callback) {
      assert.equal(options.ifAvailable, true);
      if (active.has(name)) return callback(null);
      active.add(name);
      try { return await callback({ name }); }
      finally { active.delete(name); }
    },
  };
}

test('first sync of another branch can complete before a late commit receipt', async (t) => {
  const { A, facade, platform } = setup();
  A.branches.set('draft', A.head());
  platform.syncLock = createNavigatorLock('branch-qa', testLockManager());
  t.after(await facade.start());
  await connect(facade, A);
  await facade.actions.saveRecord(note('FIRST'));
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  A.hooks.beforeCommitMutation = async () => { entered.resolve(); await release.promise; };
  const pending = facade.syncNow();
  try {
    await entered.promise;
    await connect(facade, A, 'draft');
    assert.ok(facade.getState().lastSyncedAt, 'first sync must have completed');
    assert.deepEqual(ids(facade), ['NOTE_A']);
  } finally {
    release.resolve();
    await pending;
  }
  assert.deepEqual(ids(facade), ['NOTE_A']);
  assert.equal(facade.getState().lastError, null);
  await connect(facade, A);
  assert.deepEqual(ids(facade), ['FIRST','NOTE_A']);
});

test('restore and sync in one verified workspace share the same cross-tab lock', async (t) => {
  const { A, facade, platform } = setup();
  const manager = testLockManager();
  platform.syncLock = createNavigatorLock('restore-qa', manager);
  t.after(await facade.start());
  await connect(facade, A);
  await facade.createLocalSnapshot();
  const [point] = await facade.listLocalSnapshots();
  await facade.actions.saveRecord(note('KEEP'));
  const p = await facade.previewRestore({snapshot: point.id}, 'replace');
  const other = createNavigatorLock('restore-qa', manager).forWorkspace(facade.getState().workspaceKey);
  await other.run(async () => {
    await assert.rejects(facade.confirmRestore(p.id), LockBusyError);
    const before = A.requestLog.length;
    await facade.syncNow();
    assert.equal(A.requestLog.length, before);
  });
  assert.deepEqual(ids(facade), ['KEEP', 'NOTE_A']);
  await facade.syncNow();
  assert.ok(A.readFileAtHead('records/note/KEEP.md'));
});

test('in-page fallback serializes one workspace through a rejection and lets other branches proceed', async () => {
  const root = createNavigatorLock('phone-qa', null);
  const alpha = root.forWorkspace('alpha');
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const order = [];
  const pending = alpha.run(async () => { order.push(1); entered.resolve(); await release.promise; throw Error('discard'); });
  await entered.promise;
  const same = root.forWorkspace('alpha').run(async () => order.push(3));
  const other = root.forWorkspace('beta').run(async () => order.push(2));
  await other;
  assert.deepEqual(order, [1,2]);
  release.resolve();
  await assert.rejects(pending, /discard/);
  await same;
  assert.deepEqual(order, [1,2,3]);
});

test('two connection attempts finishing in reverse order keep the last requested repo', async t=>{
  const {A,B,facade}=setup();
  t.after(await facade.start());
  const entered=Promise.withResolvers(), release=Promise.withResolvers();
  const fetch=A.fetch;
  A.fetch=async (...args)=>{entered.resolve();await release.promise;return fetch(...args)};
  const first=connect(facade,A);
  await entered.promise;
  await connect(facade,B);
  release.resolve();
  await first;
  assert.deepEqual(ids(facade),['NOTE_B']);
  assert.equal(facade.getState().connection.expectedRepoId,456);
});

test('manual mode leaves a legacy connection unverified until requested', async t=>{
  const {A,platform,storage}=setup();
  storage.setItem('yanjian.connection.v1',JSON.stringify({ownerRepo:A.ownerRepo,branch:'main'}));
  platform.credentials.save('github',{token:'temp',remembered:true});
  const facade=createAppFacade({platform,storage});
  t.after(await facade.start());
  assert.equal(A.requestLog.length,0);
  assert.equal(facade.getState().workspaceKey,'');
  await facade.syncNow();
  assert.equal(facade.getState().workspaceKey,'repo:123:main');
  assert.deepEqual(ids(facade),['NOTE_A']);
});

test('startup without an ID verifies identity before merging, retains offline local data and can retry',async t=>{
  const {A,platform,storage}=setup();
  storage.setItem('yanjian.connection.v1',JSON.stringify({ownerRepo:A.ownerRepo,branch:'main'}));
  platform.credentials.save('github',{token:'temp',remembered:true});
  const facade=createAppFacade({platform,storage});
  facade.setAutoSyncEnabled(true);
  const fetch=A.fetch;
  A.fetch=async()=>{throw new Error('offline')};
  t.after(await facade.start());
  assert.ok(facade.getState().lastError);
  assert.equal(facade.getState().workspaceKey,'');
  await facade.actions.saveRecord(note('NOT_BOUND'));
  A.fetch=fetch;
  await facade.syncNow();
  assert.equal(facade.getState().workspaceKey,'repo:123:main');
  assert.deepEqual(ids(facade),['NOTE_A']);
  assert.equal(A.readFileAtHead('records/note/NOT_BOUND.md'),null);
});

test('an ID change under the same slug fails before importing a remote edit', async t=>{
  const {A,facade,repos}=setup();
  t.after(await facade.start());
  await connect(facade,A);
  repos[0]=repository('alpha',777,'NOT_MINE');
  await facade.syncNow();
  assert.match(facade.getState().lastError,/数字 ID/);
  assert.deepEqual(ids(facade),['NOTE_A']);
});

test('scoped database persists base, conflicts, journal and backup only with their owner',async t=>{
  const { IDBFactory } = await import('fake-indexeddb');
  const {createDeviceWorkspace}=await import('../../lib/platform/device-workspace.ts');
  const storage=memory();
  const old=globalThis.indexedDB;
  globalThis.indexedDB=new IDBFactory();
  t.after(()=>{if(old)globalThis.indexedDB=old;else delete globalThis.indexedDB;});
  const open=async key=>{
    const store=createDeviceWorkspace('ws-test',storage,key);
    await store.open();
    return store;
  };
  const a=await open('repo:100:main');
  await a.transact(tx=>tx.putRecord(note('NOTE_A')));
  await a.transact(tx=>{
    tx.setConflicts([{id:'needs-review'}]);
    tx.updateMeta({unverifiedOps:['OP_A']});
    tx.setBase({...a.getSnapshot().base,headOid:'commit-a'});
  },{forceBackup:true});
  const [{id}]=await a.listBackups();
  a.close();
  const b=await open('repo:200:main');
  assert.equal(b.getSnapshot().state.records.NOTE_A,undefined);
  assert.equal(b.getSnapshot().conflicts.length,0);
  assert.equal(b.getSnapshot().base.headOid,'');
  assert.equal(await b.readBackup(id),null);
  assert.equal(storage.getItem('yanjian.unsynced.journal.v1:repo:200:main'),null);
  assert.ok(storage.getItem('yanjian.unsynced.journal.v1:repo:100:main'));
  b.close();
  const back=await open('repo:100:main');
  assert.ok((await back.readBackup(id)).records.NOTE_A);
  assert.equal(back.getSnapshot().base.headOid,'commit-a');
  assert.deepEqual(back.getSnapshot().meta.unverifiedOps,['OP_A']);
  assert.equal(back.getSnapshot().conflicts[0].id,'needs-review');
  back.close();
});

test('external service credentials and links are only visible to the workspace that saved them',async t=>{
  const {A,B,facade,platform}=setup();
  const network=platform.fetch;
  platform.fetch=async(url,init)=>url.startsWith('https://api.zotero.org/')?new Response('[]'):network(url,init);
  t.after(await facade.start());
  await connect(facade,A);
  await facade.saveZoteroCredentials({userId:'424242', apiKey:'test_sample_123456789', remembered:true});
  assert.deepEqual(await facade.fetchZoteroCollectionsList(),[]);
  await facade.setZoteroCollectionKey('ALPHA123');
  await facade.setZoteroAutoPush(false);
  await facade.saveObsidianConfig({repo:'owner/vault',repoId:'999',branch:'main',dir:'Notes',vault:'A'},'vault-key',true);
  assert.equal(facade.hasSlotToken('obsidianVault'),true);
  await connect(facade,B);
  assert.equal(facade.hasSlotToken('obsidianVault'),false);
  assert.equal(facade.hasSlotToken('zotero'),false);
  assert.equal(facade.getState().integrations.zotero,undefined);
  assert.equal(await facade.findZoteroMatch({title:'A',url:'https://example.com/a'}),null);
  await facade.pushObsidian(note('NOTE_B'));
  assert.equal(facade.getState().externalNotice.kind,'err');
  await connect(facade,A);
  assert.equal(facade.hasSlotToken('zotero'),true);
  assert.equal(facade.getState().integrations.zotero.collectionKey,'ALPHA123');
  facade.clearZoteroKey();
  assert.equal(facade.hasSlotToken('zotero'),false);
});

test('a replacement session-only credential invalidates other tabs without crossing token generations',()=>{
  const shared=memory();
  const a=createCredentialStore({local:shared,session:memory()});
  const b=createCredentialStore({local:shared,session:memory()});
  a.save('github',{token:'one',remembered:false});
  b.save('github',{token:'two',remembered:false});
  assert.equal(a.read('github').token,'');
  assert.equal(b.read('github').token,'two');
});
