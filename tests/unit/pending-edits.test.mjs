import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {createIndexedDbStore} from '../../lib/platform/web-store.ts';
import {createLocalStorageJournal} from '../../lib/platform/unsynced-journal.ts';
import {createGitHubTransport} from '../../lib/sync/github-transport.ts';
import {SyncEngine} from '../../lib/sync/engine.ts';
import {createActions} from '../../lib/usecases.ts';
import {createFakeGitHub} from '../helpers/fake-github.mjs';

function setup(){
  const values=new Map();
  const journal=createLocalStorageJournal({
    getItem:key=>values.get(key)??null,
    setItem:(key,v)=>values.set(key,v),
    removeItem:key=>values.delete(key)
  });
  const factory=new IDBFactory();
  const fake=createFakeGitHub({initialFiles:{'interests.md':'initial'}});
  const transport=createGitHubTransport({ownerRepo:fake.ownerRepo,token:'test',fetchImpl:fake.fetch});
  const open=async()=>{
    const store=createIndexedDbStore({factory,journal,now:()=>100});
    await store.open();
    const actions=createActions({store,now:()=>new Date('2026-12-28T04:00:00Z')});
    const engine=new SyncEngine({store,getTransport:()=>transport});
    return {store,actions,engine};
  };
  return {fake,open,journal};
}
const record = (id,body=id) => ({id,body,kind:'note',title:id,starred:false,url:'',topic:'',updatedAt:'2026-12-28T04:00:00Z',links:[]});
test('only the confirmed batch is cleared. Later edits survive equal timestamps, restart and lost receipts',async()=>{
  const {fake,open,journal}=setup();
  const first=await open();
  const {store,actions,engine}=first;
  await engine.sync();
  assert.equal(store.getSnapshot().meta.dirtySince,null);
  await actions.saveRecord(record('NOTE_A'));
  fake.hooks.beforeCommitMutation=async()=>{
    await actions.saveRecord(record('NOTE_B'));
    await actions.saveRecord(record('NOTE_C'));
    await actions.saveRecord(record('NOTE_D'));
  };
  await engine.sync();
  assert.notEqual(store.getSnapshot().meta.dirtySince,null);
  assert.equal(store.getSnapshot().meta.pendingEdits,3);
  assert.deepEqual(Object.keys(journal.read().records).sort(),['NOTE_B','NOTE_C','NOTE_D']);
  assert.equal(fake.readFileAtHead('records/note/NOTE_B.md'),null);
  store.close();
  const second=await open();
  assert.equal(second.store.getSnapshot().meta.pendingEdits,3);
  fake.hooks.dropResponseAfterCommit=true;
  await assert.rejects(second.engine.sync(),/待核实/);
  assert.equal(second.store.getSnapshot().meta.pendingEdits,3);
  const commits=fake.commitCount();
  await second.engine.sync();
  assert.equal(fake.commitCount(),commits);
  assert.equal(second.store.getSnapshot().meta.pendingEdits,0);
  assert.equal(journal.read(),null);
  second.store.close();
});

test('a later rewrite of one record remains pending, including edits by a different tab',async()=>{
  const {fake,open,journal}=setup();
  const a=await open();
  await a.engine.sync();
  await a.actions.saveRecord(record('SAME','first'));
  const b=await open();
  fake.hooks.beforeCommitMutation=async()=>{
    await b.actions.saveRecord(record('SAME','second'));
    await b.actions.saveRecord(record('SAME','third'));
  };
  await a.engine.sync();
  assert.equal(a.store.getSnapshot().state.records.SAME.body,'third');
  assert.equal(a.store.getSnapshot().meta.pendingEdits,2);
  assert.equal(journal.read().records.SAME.body,'third');
  assert.match(fake.readFileAtHead('records/note/SAME.md'),/first/);
  await a.engine.sync();
  assert.match(fake.readFileAtHead('records/note/SAME.md'),/third/);
  assert.equal(a.store.getSnapshot().meta.pendingEdits,0);
  a.store.close(); b.store.close();
});

test('an idle tab opening a write transaction rebases unseen offline edits before merge',async()=>{
  const {fake,open}=setup();
  const a=await open();
  await a.engine.sync();
  const b=await open();
  await b.actions.saveRecord(record('UNSEEN'));
  await a.engine.sync();
  assert.ok(a.store.getSnapshot().state.records.UNSEEN);
  assert.ok(fake.readFileAtHead('records/note/UNSEEN.md'));
  a.store.close();b.store.close();
});
