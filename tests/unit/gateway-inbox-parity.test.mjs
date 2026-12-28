import test from 'node:test';
import assert from 'node:assert/strict';

import { handleGateway } from '../../gateway/worker.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { sha256Base64Url, randomBase64Url } from '../../lib/utils/encoding.ts';
import { formatRecord, indexText, viewOf, stateText } from '../../lib/domain/records.ts';

async function setup() {
  const q1 = {
    id: 'Q1', kind: 'question', title: '研究问题', topic: 'Agents',
    url: 'https://example.com/q1', starred: false, updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: '',
  };
  const desk = { version: 1, entries: [q1], dismissed: [] };
  const files = {
    'records/question/Q1.md': formatRecord(q1),
    'data/desk.json': indexText(viewOf(desk)),
    'data/state.json': stateText(desk),
    'data/aliases.json': '{}\n',
    'data/feedback.json': '{"version":1,"items":[]}\n',
    'interests.md': '# Interests\n',
    'inbox/2026-11-01-daily.json': JSON.stringify({
      date: '2026-11-01', task: 'daily',
      items: [{ title: 'Historical Nov First', category: '论文', url: 'https://example.com/nov1', topic: 'Agents', body: 'h' }],
    }),
    'inbox/2026-12-24-daily.json': JSON.stringify({
      date: '2026-12-24', task: 'daily',
      items: [
        { title: 'Yesterday Alpha', category: '论文', url: 'https://example.com/y-alpha', topic: 'Agents', body: 'a' },
        { title: 'Yesterday Beta', category: '论文', url: 'https://example.com/y-beta', topic: 'Agents', body: 'b' },
      ],
    }),
    'inbox/2026-12-24-agent-claude.json': JSON.stringify({
      date: '2026-12-24', task: 'agent-claude',
      items: [{ title: 'Yesterday Claude Pick', category: '论文', url: 'https://example.com/y-claude', topic: 'Agents', body: 'c' }],
    }),
    'inbox/2026-12-25-daily.json': JSON.stringify({
      date: '2026-12-25', task: 'daily',
      items: [{ title: 'Today Daily Gamma', category: '论文', url: 'https://example.com/t-gamma', topic: 'RAG', body: 'd' }],
    }),
  };
  const fake = createFakeGitHub({ initialFiles: files, ownerRepo: 'owner/research-desk' });

  const kvStore = new Map();
  const kv = {
    store: kvStore,
    async get(key, type) { const v = kvStore.get(key) ?? null; return v !== null && type === 'json' ? JSON.parse(v) : v; },
    async put(key, val) { kvStore.set(key, String(val)); },
    async delete(key) { kvStore.delete(key); },
    async list(opts = {}) {
      const all = [...kvStore.keys()].filter((k) => k.startsWith(opts.prefix || ''));
      return { keys: all.map((name) => ({ name })), list_complete: true };
    },
  };

  const goodToken = randomBase64Url(32);
  kvStore.set('agt:' + (await sha256Base64Url(goodToken)), JSON.stringify({ agent: 'migrated-agent', createdAt: Date.now() - 1000, expiresAt: 0 }));
  const expiringToken = randomBase64Url(32);
  kvStore.set('agt:' + (await sha256Base64Url(expiringToken)), JSON.stringify({ agent: 'exp-agent', createdAt: Date.now() - 1000, expiresAt: Date.now() + 3600_000 }));
  const expiredMigratedToken = randomBase64Url(32);
  kvStore.set('agt:' + (await sha256Base64Url(expiredMigratedToken)), JSON.stringify({ agent: 'old-agent', createdAt: Date.now() - 99999, expiresAt: Date.now() - 100 }));

  const env = {
    AGT_KV: kv, GITHUB_VAULT_TOKEN: 'vault-pat', OWNER_ID: '56447783',
    DATA_REPO: fake.ownerRepo, DATA_BRANCH: 'main', ALLOWED_ORIGINS: 'https://king-ty.github.io',
  };
  const origin = 'https://king-ty.github.io';
  const call = (path, token = goodToken, init = {}) =>
    handleGateway(new Request('https://gw.example' + path, {
      ...init,
      headers: { origin, authorization: 'Bearer ' + token, ...(init.headers || {}) },
    }), env, (u, i) => fake.fetch(u, i));

  return { call, fake, expiringToken, expiredMigratedToken };
}

test('Agent /inbox keeps budget-safe default and supports bounded scope=all cross-day whiteboard', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T12:00:00.000Z') });
  const { call, fake, expiringToken, expiredMigratedToken } = await setup();

  // Default omitted date -> UTC today (subrequest-safe), with top-level date for client compatibility.
  fake.requestLog.length = 0;
  const defRes = await call('/api/agent/v1/inbox');
  assert.equal(defRes.status, 200);
  const defPage = await defRes.json();
  assert.equal(defPage.date, '2026-12-25');
  assert.deepEqual(defPage.items.map((i) => i.title), ['Today Daily Gamma']);
  assert.ok(fake.requestLog.length < 30, 'default poll stays well below 50 subrequests');

  // scope=all -> cross-day lazy feed across all report files, cursor pagination, bounded subrequests.
  fake.requestLog.length = 0;
  let cursor = '';
  const seen = [];
  let pages = 0;
  do {
    const r = await call('/api/agent/v1/inbox?scope=all&limit=2' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.date, '');
    for (const it of j.items) seen.push(it.title);
    cursor = j.nextCursor || '';
    pages++;
  } while (cursor && pages < 15);
  assert.equal(seen.length, 5, 'all 5 items across 4 report files reachable via cross-day cursor pages');
  assert.ok(seen.includes('Historical Nov First') && seen.includes('Yesterday Claude Pick') && seen.includes('Today Daily Gamma'));

  // Even an explicit single request with scope=all scans at most maxScan=14 reports plus their monthly decisions -> stays below 50 GitHub calls.
  fake.requestLog.length = 0;
  assert.equal((await call('/api/agent/v1/inbox?scope=all&limit=50')).status, 200);
  assert.ok(fake.requestLog.length < 45, `scope=all single request used ${fake.requestLog.length} calls (<45)`);

  // Invalid params rejected 400.
  assert.equal((await call('/api/agent/v1/inbox?scope=all&date=2026-02-30')).status, 400);
  assert.equal((await call('/api/agent/v1/inbox?date=bad')).status, 400);

  // Migrated KV token metadata format (expiresAt epoch ms, 0 = never expires) authenticates correctly.
  assert.equal((await call('/api/agent/v1/inbox', expiringToken)).status, 200);
  assert.equal((await call('/api/agent/v1/inbox', expiredMigratedToken)).status, 401);
});

test('Agent /check keeps bounded subrequest budget and 415 Content-Type contract', async () => {
  const { call } = await setup();
  const badCt = await call('/api/agent/v1/check', undefined, {
    method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}',
  });
  assert.equal(badCt.status, 415);

  const res = await call('/api/agent/v1/check', undefined, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: [{ url: 'https://example.com/t-gamma', title: 'Today Daily Gamma' }] }),
  });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.results.length, 1);
  assert.equal(j.results[0].status, 'inbox');
});

test('pinned monthly decisions and aliases agree across day, cursor, check and local Agent readers without a ledger row',async t=>{
  const {invoke} = await import('../../agents/service.mjs');
  const {mkdtemp, mkdir, writeFile, rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join, dirname} = await import('node:path');
  const {call, fake} = await setup();
  const day = '/api/agent/v1/inbox?date=2026-11-01';
  const first = (await (await call(day)).json()).items[0];
  const alias = 'AUTO-2026-11-01-daily-1';
  const shard = 'data/decisions/2026-11.json';
  const decision = { status: 'dismissed', reason: 'not applicable', at: '2026-12-03T00:00:00.000Z', deviceId: 'B' };
  await fake.externalCommit({ 'data/aliases.json': JSON.stringify({[first.id]:alias}), [shard]: JSON.stringify({ version:1, items: { [alias]: decision } }) });
  const dir = await mkdtemp(join(tmpdir(), 'yj-review-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for (const [path,text] of Object.entries(fake.filesAtHead())) {
    await mkdir(dirname(join(dir,path)),{recursive:true});
    await writeFile(join(dir,path),text);
  }
  const env={ YANJIAN_DIR:dir };
  const expected = [alias,'dismissed',decision.reason];
  for (const [api,opts] of [[day,{date:'2026-11-01'}],['/api/agent/v1/inbox?scope=all',{}]]) {
    const r = await call(api);
    assert.equal(r.status,200);
    const res=await r.json();
    const local=await invoke('inbox',opts,env);
    for (const page of [res,local]) {
      const row=page.items.find(it=>it.date==='2026-11-01');
      assert.deepEqual([row.id,row.status,row.reason],expected);
    }
  }
  const input={items:[{url:first.url}]};
  const response=await call('/api/agent/v1/check',undefined,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
  assert.equal(response.status,200);
  for(const result of [await response.json(),await invoke('check',input,env)]) {
    const row=result.results[0];
    assert.deepEqual([row.existingId,row.status,row.reason],expected);
  }
  // The commit is pinned before the branch moves, including the lazily loaded month.
  let moved=false;
  fake.hooks.onRequest=async({url})=>{
    if (!moved && url.includes('/contents/'+shard+'?')) {
      moved=true;
      await fake.externalCommit({[shard]:JSON.stringify({version:1,items:{}})});
    }
  };
  const old=(await (await call(day)).json()).items[0];
  assert.equal(moved,true);
  assert.equal(old.status,'dismissed');
  assert.equal((await (await call(day)).json()).items[0].status,'pending');
  await fake.externalCommit({[shard]:'{broken'});
  assert.equal((await call(day)).status,502);
  await writeFile(join(dir,shard),'{broken');
  await assert.rejects(invoke('inbox',{},env),/Invalid review decisions/);
});

test('cross-month cursor pages stay bounded and reach older months with no repeated shard downloads', async()=>{
  const {call,fake}=await setup();
  const files={};
  for(let n=1;n<=18;n++){
    const ym=String(2027+Math.floor((n-1)/12))+'-'+String((n-1)%12+1).padStart(2,'0');
    const date=ym+'-01';
    files['data/decisions/'+ym+'.json']='{"version":1,"items":{}}';
    files['inbox/'+date+'-daily.json']=JSON.stringify({date,task:'daily',items:[
      {title:date,category:'论文',url:'',topic:'Demo',body:'Synthetic'},
    ]});
  }
  await fake.externalCommit(files);
  const titles=[];
  let next='';
  do {
    fake.requestLog.length=0;
    const r=await call('/api/agent/v1/inbox?scope=all&limit=50&cursor='+encodeURIComponent(next));
    assert.equal(r.status,200);
    const page=await r.json();
    titles.push(...page.items.map(i=>i.title));
    next=page.nextCursor;
    assert.ok(fake.requestLog.length<50, 'request count '+fake.requestLog.length);
    const shards=fake.requestLog.map(o=>o.url).filter(u=>u.includes('contents/data/decisions/'));
    assert.equal(new Set(shards).size,shards.length);
  }while(next);
  assert.equal(new Set(titles).size,23);
});

test('Gateway treats a date-directory move as the same immutable delivery, returns conflict on divergence',async()=>{
 const {call,fake}=await setup();
 const old='inbox/2026-11-01-daily.json',next='inbox/2026/11/01/daily.json';
 const day='/api/agent/v1/inbox?date=2026-11-01';
 const before=await (await call(day)).json();
 const copy=JSON.parse(fake.readFileAtHead(old));
 await fake.externalCommit({[next]:JSON.stringify(copy,null,2)});
 const both=await (await call(day)).json();
 assert.equal(both.totalFiles,1);
 assert.deepEqual(both.items,before.items);
 copy.items[0].title='mismatched title';
 await fake.externalCommit({[old]:JSON.stringify(copy)});
 assert.equal((await call(day)).status,409);
 assert.equal((await call('/api/agent/v1/inbox?scope=all')).status,409);
 await fake.externalCommit({[old]:null});
 assert.deepEqual((await (await call(day)).json()).items,before.items);
});
