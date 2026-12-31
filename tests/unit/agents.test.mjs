import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir, symlink, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { invoke, tools } from '../../agents/service.mjs';
import { safeError } from '../../agents/store.mjs';

const program=name=>fileURLToPath(new URL('../../agents/'+name,import.meta.url));
const raw=await readFile(program('example.json'),'utf8');
const report=JSON.parse(raw);
const target='inbox/2026/01/05/agent-demo-1.json';
const sample={id:'n1',body:'abc 一二三',title:'Test',topic:'Usage',url:'',kind:'note',starred:false,
  updatedAt:'2026-01-05T10:12:30.000Z',links:[]};
const desktop={version:1,entries:[sample,{...sample,id:'n2',title:'another',body:'xyz'}]};

async function setup(t) {
  const root=await mkdtemp(join(tmpdir(),'yanjian-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'data'));
  await writeFile(join(root,'data/desk.json'),JSON.stringify(desktop));
  await writeFile(join(root,'interests.md'),'# Interests');
  return {YANJIAN_DIR:root};
}
const writable=env=>({...env,YANJIAN_ALLOW_SUBMIT:'1'});
const run=(name,args,input,env)=>spawnSync(process.execPath,[program(name+'.mjs'),...args],{env,input,encoding:'utf8'});

test('local agent paginates, searches previews and reads by ID without exposing a write tool',async t=>{
  const env=await setup(t);
  assert.equal(tools(env).some(v=>v.name==='yanjian_submit'),false);
  assert.equal((await invoke('list',{limit:1},env)).next,1);
  assert.equal((await invoke('search',{query:'ABC'},env)).items[0].id,'n1');
  assert.equal((await invoke('list',{offset:1},env)).items[0].id,'n2');
  assert.equal((await invoke('interests',{},env)).markdown,'# Interests');
  assert.deepEqual(await invoke('get',{id:'n1'},env),sample);
  await assert.rejects(invoke('get',{id:'n1',path:'elsewhere'},env));
  await assert.rejects(invoke('list',{limit:1e4},env));
  await assert.rejects(invoke('submit',report,env),/disabled/);
});

test('local submission is atomic, idempotent and never changes an accepted record',async t=>{
  const env=writable(await setup(t));
  const submit=item=>invoke('submit',item,env);
  const pair=await Promise.all([submit(report),submit(report)]);
  assert.deepEqual(pair.map(x=>x.status).sort(),['created','unchanged']);
  assert.equal(pair[0].verified,true);
  assert.equal(pair[0].path,target);
  await assert.rejects(submit({...report,items:[{...report.items[0],title:'changed'}]}),/overwrite/);
  assert.deepEqual(JSON.parse(await readFile(join(env.YANJIAN_DIR,target),'utf8')),report);
  assert.deepEqual(JSON.parse(await readFile(join(env.YANJIAN_DIR,'data/desk.json'),'utf8')),desktop);
});

test('local symlinks and path traversal are refused',async t=>{
  const env=writable(await setup(t));
  await symlink('data',join(env.YANJIAN_DIR,'inbox'));
  await assert.rejects(invoke('submit',report,env),/directory/);
  await assert.rejects(invoke('get',{id:'../n1'},env));
  assert.deepEqual(await readdir(join(env.YANJIAN_DIR,'data')),['desk.json']);
  await rm(join(env.YANJIAN_DIR,'data/desk.json'));
  await symlink('../interests.md',join(env.YANJIAN_DIR,'data/desk.json'));
  await assert.rejects(invoke('list',{},env),/regular/);
});

test('candidate validation is offline and refuses reserved names and malformed records',async()=>{
  const item=report.items[0];
  assert.equal((await invoke('validate',report,{})).valid,true);
  for(const patch of [
    {repo:'elsewhere'},{task:'daily'},{task:'agent-../x'},{task:'agent-'+'a'.repeat(25)},
    {date:'2026-02-29'},{items:[]},{items:Array(9).fill(item)},{items:[{...item,title:''}]},
    {items:[{...item,url:'javascript:alert(1)'}]},{items:[{...item,url:'https://name@example.org/'}]},
    {items:[{...item,path:'data/desk.json'}]},{items:[{...item,body:'中'.repeat(9000)}]}
  ]) await assert.rejects(invoke('validate',{...report,...patch},{}));
});

test('CLI emits machine-readable success and error results',async t=>{
  const env=await setup(t);
  const valid=run('cli',['validate'],raw,{});
  assert.equal(valid.status,0,valid.stderr);
  assert.equal(JSON.parse(valid.stdout).valid,true);
  assert.equal(JSON.parse(run('cli',['search','ABC'],'',env).stdout).total,1);
  const denied=run('cli',['submit'],raw,env);
  assert.equal(denied.status,1);
  assert.match(JSON.parse(denied.stderr).error,/disabled/);
  assert.equal(JSON.parse(run('cli',['submit'],raw,writable(env)).stdout).verified,true);
});

test('MCP handles initialization, discovery, calls and read-only errors over stdio',async t=>{
  const env=await setup(t);
  const rpc=(id,method,params)=>JSON.stringify({jsonrpc:'2.0',id,method,params});
  const messages=[
    rpc(1,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'demo',version:'0.1'}}),
    rpc(undefined,'notifications/initialized'),rpc(2,'tools/list'),
    rpc(3,'tools/call',{name:'yanjian_search',arguments:{query:'一二'}}),
    rpc(4,'tools/call',{name:'yanjian_submit',arguments:report}),
    rpc(5,'tools/call',{name:'yanjian_get',arguments:{id:'../x'}}),
    rpc(undefined,'tools/call',{name:'yanjian_submit',arguments:report}),
    rpc(6,'ping')
  ].join('\n')+'\n';
  for (const allow of [false,true]){
    const out=run('mcp',[],messages,allow?writable(env):env);
    assert.equal(out.status,0,out.stderr);
    const res=out.stdout.trim().split('\n').map(v=>JSON.parse(v));
    assert.equal(res.length,6);
    assert.equal(res[0].result.protocolVersion,'2025-06-18');
    assert.equal(res[1].result.tools.length,allow?11:10);
    assert.ok(res[1].result.tools.find(t=>t.name==='yanjian_relations')?.annotations.readOnlyHint);
    assert.equal(JSON.parse(res[2].result.content[0].text).items[0].id,'n1');
    if (allow) assert.equal(JSON.parse(res[3].result.content[0].text).verified,true);
    else assert.equal(res[3].error.code,-32602);
    assert.equal(res[4].result.isError,true);
    assert.deepEqual(res[5].result,{});
  }
});

const github=writable({YANJIAN_REPO:'demo/notes',YANJIAN_REPO_ID:'4815',YANJIAN_GITHUB_TOKEN:'example-placeholder'});
const repo={private:true,full_name:'demo/notes',id:4815};
const host='https://api.github.com/repos/demo/notes';
test('GitHub refuses unverified or public targets and never relays upstream errors',async()=>{
  for (const props of [{id:123},{private:false},{full_name:'other/notes'},{archived:true}]){
    let n=0;
    await assert.rejects(invoke('submit',report,github,async(url,init)=>{
      n++;assert.equal(url,host);assert.equal(init.method,'GET');
      return Response.json({...repo,...props});
    }),/identity/);
    assert.equal(n,1);
  }
  const privateText='upstream-private-response';
  await assert.rejects(invoke('list',{},github,async()=>{throw new Error(privateText)}),
    e=>!safeError(e).includes(privateText));
  await assert.rejects(invoke('list',{},github,async()=>new Response(privateText,{status:403})),
    e=>!safeError(e).includes(privateText) && safeError(e).includes('403'));
});

test('GitHub creates exactly the requested review file without a SHA and verifies it',async()=>{
  const root='1'.repeat(40),folder='2'.repeat(40),file='3'.repeat(40);
  const tree=rows=>Response.json({tree:rows,truncated:false});
  let bytes,writes=0,reads=0;
  async function fetcher(url,init){
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.Authorization,'Bearer '+github.YANJIAN_GITHUB_TOKEN);
    if(init.method==='PUT'){
      writes++;
      assert.equal(url,host+'/contents/'+target);
      const body=JSON.parse(init.body);
      assert.equal(body.branch,'main');
      assert.equal(body.sha,undefined);
      bytes=Buffer.from(body.content,'base64');
      assert.deepEqual(JSON.parse(bytes),report);
      return Response.json({commit:{sha:root}},{status:201});
    }
    assert.equal(init.method,'GET');
    switch(url){
      case host:return Response.json(repo);
      case host+'/git/trees/main':return tree([{type:'tree',mode:'040000',path:'inbox',sha:folder}]);
      case host+'/git/trees/'+folder:return tree(!bytes?[]:[{type:'tree',mode:'040000',path:'2026',sha:'4'.repeat(40)}]);
      case host+'/git/trees/'+'4'.repeat(40):return tree([{type:'tree',mode:'040000',path:'01',sha:'5'.repeat(40)}]);
      case host+'/git/trees/'+'5'.repeat(40):return tree([{type:'tree',mode:'040000',path:'05',sha:'6'.repeat(40)}]);
      case host+'/git/trees/'+'6'.repeat(40):return tree([{type:'blob',mode:'100644',path:'agent-demo-1.json',sha:file,size:bytes.length}]);
      case host+'/git/blobs/'+file:
        reads++;
        return Response.json({sha:file,encoding:'base64',content:bytes.toString('base64'),size:bytes.length});
      default:throw new Error('Unexpected call');
    }
  }
  assert.equal((await invoke('submit',report,github,fetcher)).status,'created');
  assert.equal((await invoke('submit',report,github,fetcher)).status,'unchanged');
  assert.equal(writes,1);
  assert.equal(reads,2);
});

test('get follows only a matching full Markdown record when index content is partial',async t=>{
  const {formatRecord}=await import('../../lib/domain/records.ts');
  const env=await setup(t);
  const dir=join(env.YANJIAN_DIR,'records','note');
  await mkdir(dir,{recursive:true});
  const full={...sample,body:'A'.repeat(700)+'尾注'};
  const desk={version:1,entries:[{...full,body:full.body.slice(0,512)}],partial:[full.id]};
  await writeFile(join(env.YANJIAN_DIR,'data/desk.json'),JSON.stringify(desk));
  await writeFile(join(dir,'n1.md'),formatRecord(full));
  assert.equal((await invoke('list',{},env)).items[0].partial,true);
  assert.equal((await invoke('search',{query:'尾注'},env)).total,0);
  assert.deepEqual(await invoke('get',{id:'n1'},env),full);
  await writeFile(join(dir,'n1.md'),formatRecord({...full,title:'stale'}));
  await assert.rejects(invoke('get',{id:'n1'},env),/disagree/);
  await writeFile(join(dir,'n1.md'),formatRecord({...full,id:'other'}));
  await assert.rejects(invoke('get',{id:'n1'},env),/identity/);
});

test('GitHub get pins the index and full Markdown record to one tree, and rejects broken indexes',async()=>{
  const {formatRecord,indexText,viewOf}=await import('../../lib/domain/records.ts');
  const full={...sample,body:'A'.repeat(511)+'🧩'.repeat(250)};
  const index=indexText(viewOf({version:1,entries:[full]}));
  const files=[index,formatRecord(full)];
  const sha=n=>String(n).repeat(40);
  const folder=(path,n)=>({mode:'040000',type:'tree',path,sha:sha(n)});
  const file=(path,n)=>({mode:'100644',type:'blob',path,sha:sha(n),size:Buffer.byteLength(files[n-4])});
  let roots=0;
  async function fetcher(url,init) {
    assert.equal(init.method,'GET');
    const tree=rows=>Response.json({tree:rows,truncated:false});
    if(url===host)return Response.json(repo);
    if(url===host+'/git/trees/main'){
      roots++;
      return tree([folder('data',1),folder('records',2)]);
    }
    if(url===host+'/git/trees/'+sha(1))return tree([file('desk.json',4)]);
    if(url===host+'/git/trees/'+sha(2))return tree([folder('note',3)]);
    if(url===host+'/git/trees/'+sha(3))return tree([file('n1.md',5)]);
    for(const n of [4,5]){
      if(url===host+'/git/blobs/'+sha(n)){
        const bytes=Buffer.from(files[n-4]);
        return Response.json({sha:sha(n),encoding:'base64',size:bytes.length,content:bytes.toString('base64')});
      }
    }
    throw Error('Unexpected call');
  }
  assert.deepEqual(await invoke('get',{id:'n1'},github,fetcher),full);
  assert.equal(roots,1);
  files[0]=JSON.stringify({...desktop,partial:['missing']});
  await assert.rejects(invoke('list',{},github,fetcher),/invalid data/);
});

test('agent inbox whiteboard reads today candidates from all sources with live review status (local CLI and MCP)', async t => {
  const {candidateId} = await import('../../lib/domain/reports.ts');
  const {VERSION} = await import('../../agents/service.mjs');
  const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(VERSION, pkg.version);
  assert.equal(pkg.version, '0.9.0');

  const env = await setup(t);
  const today = '2026-01-05', yesterday = '2026-01-04';
  const dailyR = {date: today, task: 'daily', items: [
    {category: '论文', topic: '推理', title: '晨报 Alpha', url: 'https://example.org/a', body: '来自晨报'},
    {category: '博客', topic: '阅读', title: '晨报 Beta', url: 'https://example.org/b', body: '第二篇'},
  ]};
  const kimiR = {date: today, task: 'agent-kimi', items: [
    {category: '研究', topic: '推理', title: 'Kimi Gamma', url: 'https://example.org/c', body: 'Kimi 投递的候选'},
  ]};
  const oldR = {date: yesterday, task: 'daily', items: [
    {category: '新闻', topic: '行业', title: '昨日旧闻', url: '', body: '昨天的'},
  ]};
  await mkdir(join(env.YANJIAN_DIR, 'inbox'), {recursive: true});
  await writeFile(join(env.YANJIAN_DIR, 'inbox/2026-01-05-daily.json'), JSON.stringify(dailyR));
  await writeFile(join(env.YANJIAN_DIR, 'inbox/2026-01-05-agent-kimi.json'), JSON.stringify(kimiR));
  await writeFile(join(env.YANJIAN_DIR, 'inbox/2026-01-04-daily.json'), JSON.stringify(oldR));
  await writeFile(join(env.YANJIAN_DIR, 'data/aliases.json'), '{}\n');

  const idA = await candidateId(dailyR, dailyR.items[0]);
  const idB = await candidateId(dailyR, dailyR.items[1]);
  const idC = await candidateId(kimiR, kimiR.items[0]);
  const deskWithStates = {
    version: 1,
    entries: [{...sample, id: idA, title: '晨报 Alpha'}],
    dismissed: [idB],
  };
  await writeFile(join(env.YANJIAN_DIR, 'data/desk.json'), JSON.stringify(deskWithStates));

  // Tool exposed read-only even when submissions are disabled.
  const inboxTool = tools(env).find(x => x.name === 'yanjian_inbox');
  assert.ok(inboxTool && inboxTool.annotations.readOnlyHint === true);
  const allTools = tools(env);
  const fbTool = allTools.find(x => x.name === 'yanjian_feedback');
  assert.ok(fbTool.description.includes('key ""') && fbTool.description.includes('must NOT be treated as banning that URL'));
  assert.ok(fbTool.description.includes('不感兴趣') && fbTool.description.includes('无新意') && fbTool.description.includes('已看过') && fbTool.description.includes('free-form text'));
  const checkTool = allTools.find(x => x.name === 'yanjian_check');
  assert.ok(checkTool.description.includes('bounded window') && checkTool.description.includes('itemStatus'));
  const listTool = allTools.find(x => x.name === 'yanjian_list');
  assert.ok(listTool.description.includes('starred'));

  const board = await invoke('inbox', {date: today}, env);
  assert.equal(board.items.length, 3);
  const byId = Object.fromEntries(board.items.map(x => [x.id, x]));
  assert.equal(byId[idA].status, 'accepted');
  assert.equal(byId[idB].status, 'dismissed');
  assert.equal(byId[idC].status, 'pending');
  assert.equal(byId[idC].task, 'agent-kimi');
  assert.ok(!board.items.some(x => x.title === '昨日旧闻'));

  const pendingOnly = await invoke('inbox', {date: today, status: 'pending'}, env);
  assert.deepEqual(pendingOnly.items.map(x => x.id), [idC]);

  // Item-level pagination across files without duplicates or trailing empty page.
  const seen = [];
  let cursor = '';
  for (let i = 0; i < 5; i++) {
    const page = await invoke('inbox', {date: today, limit: 1, ...(cursor ? {cursor} : {})}, env);
    assert.equal(page.items.length, 1);
    seen.push(page.items[0].id);
    cursor = page.nextCursor || '';
    if (!cursor) break;
  }
  assert.deepEqual([...seen].sort(), [idA, idB, idC].sort());
  assert.equal(seen.length, 3);

  // Query and task filters.
  const qHit = await invoke('inbox', {date: today, query: 'kimi 投递'}, env);
  assert.deepEqual(qHit.items.map(x => x.id), [idC]);
  const taskHit = await invoke('inbox', {date: today, task: 'daily'}, env);
  assert.equal(taskHit.items.length, 2);

  // Invalid params refused.
  await assert.rejects(invoke('inbox', {date: '2026-02-30'}, env));
  await assert.rejects(invoke('inbox', {limit: 100}, env));
  await assert.rejects(invoke('inbox', {status: 'bad'}, env));
  await assert.rejects(invoke('inbox', {foo: 1}, env));

  // Agents still cannot write daily reports even when submission enabled.
  await assert.rejects(invoke('submit', {...dailyR, items: dailyR.items}, writable(env)), /agent-<slug>|Invalid/);

  // CLI and MCP entry points share the same view.
  const cliRes = run('cli', ['inbox', '--date=' + today, '--status=pending', '--limit=5'], '', env);
  assert.equal(cliRes.status, 0, cliRes.stderr);
  assert.deepEqual(JSON.parse(cliRes.stdout).items.map(x => x.id), [idC]);

  const rpc = (id, method, params) => JSON.stringify({jsonrpc: '2.0', id, method, params});
  const mcpInput = [
    rpc(1, 'initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '1'}}),
    rpc(2, 'tools/call', {name: 'yanjian_inbox', arguments: {date: today}}),
  ].join('\n') + '\n';
  const mcpRes = run('mcp', [], mcpInput, env);
  assert.equal(mcpRes.status, 0, mcpRes.stderr);
  const lines = mcpRes.stdout.trim().split('\n').map(v => JSON.parse(v));
  const mcpData = JSON.parse(lines[1].result.content[0].text);
  assert.equal(mcpData.items.length, 3);
});

test('GitHub-mode agent inbox reads inbox non-recursively and keeps token on GitHub requests', async () => {
  const ghEnv = {YANJIAN_REPO: 'demo/notes', YANJIAN_REPO_ID: '4815', YANJIAN_GITHUB_TOKEN: 'example-placeholder'};
  const host = 'https://api.github.com/repos/demo/notes';
  const dataSha = '1'.repeat(40), inboxSha = '2'.repeat(40);
  const deskSha = '3'.repeat(40), aliasSha = '4'.repeat(40), dailySha = '5'.repeat(40), agentSha = '6'.repeat(40);
  const dailyR = {date: '2026-01-05', task: 'daily', items: [
    {category: '论文', topic: '系统', title: '远端晨报', url: 'https://example.org/x', body: '日报候选'},
  ]};
  const agentR = {date: '2026-01-05', task: 'agent-codex', items: [
    {category: '博客', topic: '工具', title: 'Codex 推荐', url: 'https://example.org/y', body: 'Codex 候选'},
  ]};
  const files = new Map([
    [deskSha, JSON.stringify({version: 1, entries: []})],
    [aliasSha, '{}'],
    [dailySha, JSON.stringify(dailyR)],
    [agentSha, JSON.stringify(agentR)],
  ]);
  const tree = rows => Response.json({tree: rows, truncated: false});
  const blobEntry = (name, sha) => {
    const size = Buffer.byteLength(files.get(sha));
    return {path: name, type: 'blob', mode: '100644', sha, size};
  };
  async function fetcher(url, init) {
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.Authorization, 'Bearer ' + ghEnv.YANJIAN_GITHUB_TOKEN);
    assert.ok(!url.includes('recursive='), 'Must use non-recursive trees');
    if (url === host) return Response.json({private: true, full_name: 'demo/notes', id: 4815});
    if (url === host + '/git/trees/main') return tree([
      {path: 'data', mode: '040000', type: 'tree', sha: dataSha},
      {path: 'inbox', mode: '040000', type: 'tree', sha: inboxSha},
    ]);
    if (url === host + '/git/trees/' + dataSha) return tree([blobEntry('desk.json', deskSha), blobEntry('aliases.json', aliasSha)]);
    if (url === host + '/git/trees/' + inboxSha) return tree([
      blobEntry('2026-01-05-daily.json', dailySha),
      blobEntry('2026-01-05-agent-codex.json', agentSha),
    ]);
    if (url.startsWith(host + '/git/blobs/')) {
      const sha = url.slice((host + '/git/blobs/').length);
      const text = files.get(sha);
      return Response.json({sha, encoding: 'base64', size: Buffer.byteLength(text), content: Buffer.from(text).toString('base64')});
    }
    throw new Error('Unexpected GitHub call: ' + url);
  }
  const board = await invoke('inbox', {date: '2026-01-05'}, ghEnv, fetcher);
  assert.deepEqual(board.items.map(x => x.title).sort(), ['Codex 推荐', '远端晨报']);
  assert.ok(board.items.every(x => x.status === 'pending'));
});

test('local inbox reads v2 decisions shards so dismissed about reviews keep status and reason',async t=>{
  const {candidateId}=await import('../../lib/domain/reports.ts');
  const {deriveFeedbackLedger}=await import('../../lib/domain/workspace.ts');
  const env=await setup(t);
  const itemA={category:'研究',topic:'Agent',title:'交叉评议A',url:'https://example.com/paper-a',body:'B 否定 A 的前提',about:'Q-test1'};
  const itemB={category:'研究',topic:'Agent',title:'无链接候选B',url:'',body:'无 url 的普通候选'};
  const itemLegacy={category:'论文',topic:'Agent',title:'旧状态论文',url:'https://example.com/legacy',body:'历史 state.json 忽略项'};
  const r={date:'2026-01-05',task:'agent-kimi',items:[itemA,itemB,itemLegacy]};
  await mkdir(join(env.YANJIAN_DIR,'inbox'),{recursive:true});
  await writeFile(join(env.YANJIAN_DIR,'inbox/2026-01-05-agent-kimi.json'),JSON.stringify(r));
  await writeFile(join(env.YANJIAN_DIR,'data/desk.json'),JSON.stringify({version:1,entries:[]}));
  const idA=await candidateId(r,itemA),idB=await candidateId(r,itemB),idLegacy=await candidateId(r,itemLegacy);
  await mkdir(join(env.YANJIAN_DIR,'data/decisions'),{recursive:true});
  const at='2026-01-06T00:00:00.000Z';
  const decisions={
    [idA]:{status:'dismissed',reason:'反例不成立',at,deviceId:'dev1'},
    [idB]:{status:'dismissed',reason:'太浅',at,deviceId:'dev1'},
  };
  await writeFile(join(env.YANJIAN_DIR,'data/decisions/2026-01.json'),JSON.stringify({version:1,items:decisions}));
  await writeFile(join(env.YANJIAN_DIR,'data/decisions/ignore-me.txt'),'not a shard');
  await writeFile(join(env.YANJIAN_DIR,'data/state.json'),JSON.stringify({version:1,dismissed:[idLegacy]}));
  const ledger=await deriveFeedbackLedger({reports:{'inbox/2026-01-05-agent-kimi.json':r},aliases:{},decisions});
  await writeFile(join(env.YANJIAN_DIR,'data/feedback.json'),JSON.stringify(ledger));

  const board=await invoke('inbox',{status:'all'},env);
  const byId=Object.fromEntries(board.items.map(x=>[x.id,x]));
  assert.equal(byId[idA].status,'dismissed');
  assert.equal(byId[idA].reason,'反例不成立');
  assert.equal(byId[idB].status,'dismissed');
  assert.equal(byId[idB].reason,'太浅');
  assert.equal(byId[idLegacy].status,'dismissed');

  const onlyDismissed=await invoke('inbox',{status:'dismissed'},env);
  assert.equal(onlyDismissed.items.length,3);

  const checked=await invoke('check',{items:[{url:'https://example.com/paper-a'}]},env);
  assert.notEqual(checked.results[0].status,'dismissed');
  // Lose descriptive feedback rows as in a bounded ledger. The decisions still have full reasons.
  await writeFile(join(env.YANJIAN_DIR,'data/feedback.json'),JSON.stringify({version:1,items:[]}));
  const cli=run('cli',['inbox','--date=2026-01-05'],'',env);
  const rpc=(id,method,params)=>JSON.stringify({jsonrpc:'2.0',id,method,params});
  const mcp=run('mcp',[],[
    rpc(1,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}}),
    rpc(2,'tools/call',{name:'yanjian_inbox',arguments:{}}),
  ].join('\n')+'\n',env);
  assert.equal(cli.status,0,cli.stderr);
  assert.equal(mcp.status,0,mcp.stderr);
  for(const page of [JSON.parse(cli.stdout),JSON.parse(JSON.parse(mcp.stdout.trim().split('\n')[1]).result.content[0].text)]) {
    assert.deepEqual(page.items.map(i=>[i.id,i.status,i.reason]),board.items.map(i=>[i.id,i.status,i.reason]));
  }
});

test('legacy delivery keys are reserved, even after a switch to dated writes',async t=>{
 const env=writable(await setup(t));
 const old='inbox/2026-01-05-agent-demo-1.json';
 await mkdir(join(env.YANJIAN_DIR,'inbox'));
 await writeFile(join(env.YANJIAN_DIR,old),JSON.stringify(report));
 const same=await invoke('submit',report,env);
 assert.equal(same.path,old);
 assert.equal(same.status,'unchanged');
 await assert.rejects(invoke('submit',{...report,items:[{...report.items[0],body:'different'}]},env),/overwrite/);
 await assert.rejects(readFile(join(env.YANJIAN_DIR,target),'utf8'),{code:'ENOENT'});
});
test('nested local symlink cannot redirect a dated write',async t=>{
 const env=writable(await setup(t));
 await mkdir(join(env.YANJIAN_DIR,'inbox'));
 await symlink('../data',join(env.YANJIAN_DIR,'inbox','2026'));
 await assert.rejects(invoke('submit',report,env),/directory/);
 await assert.rejects(readFile(join(env.YANJIAN_DIR,'data/01/05/agent-demo-1.json')),{code:'ENOENT'});
});
