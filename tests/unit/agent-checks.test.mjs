import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,symlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {invoke,tools} from '../../agents/service.mjs';

const at=Date.now()-1200;
const sample={schema:1,platform:'android',version:'0.8.1',at,lastSuccessAt:0,checks:[{at,ms:15,result:'limited',status:429,found:0}]};
const dir=async t=>{
 const root=await mkdtemp(join(tmpdir(),'yj-checks-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const reports=join(root,'diagnostics');await mkdir(reports);
 await mkdir(join(root,'data'));
 await writeFile(join(root,'data/desk.json'),JSON.stringify({version:1,entries:[]}));
 return {reports,env:{YANJIAN_DIR:root}};
};
test('diagnostic retrieval is opt-in, read-only, bounded and separated from research',async t=>{
 const {env,reports}=await dir(t);
 const fn='diagnostics';
 const tool=tools(env).find(x=>x.name==='yanjian_diagnostics');
 assert.ok(tool.annotations.readOnlyHint);assert.equal(tool.annotations.destructiveHint,false);
 assert.deepEqual(await invoke(fn,{},env),{status:'missing'});
 await assert.rejects(invoke(fn,{path:'../../elsewhere'},env));
 await assert.rejects(invoke(fn,{platform:'arbitrary'},env));
 const old=at-9*86400000;
 await writeFile(join(reports,old+'-ios.json'),JSON.stringify({...sample,at:old,platform:'ios',checks:[]}));
 const stale=await invoke(fn,{},env);assert.equal(stale.status,'stale');assert.equal(stale.report.platform,'ios');
 const file=join(reports,at+'-android.json');
 await writeFile(file,JSON.stringify(sample));
 assert.deepEqual(await invoke(fn,{},env),{status:'available',report:sample});
 assert.equal((await invoke(fn,{platform:'ios'},env)).status,'stale');
 assert.equal((await invoke(fn,{platform:'harmonyos'},env)).status,'missing');
 const plain=await invoke('inbox',{},env);assert.ok(!JSON.stringify(plain).includes('limited'));
 const rpc=(id,method,params={})=>JSON.stringify({jsonrpc:'2.0',id,method,params});
 const child=spawnSync(process.execPath,['agents/mcp.mjs'],{env,encoding:'utf8',input:[
  rpc(1,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}}),
  rpc(2,'tools/call',{name:'yanjian_diagnostics',arguments:{platform:'android'}})
 ].join('\n')+'\n'});
 assert.equal(child.status,0);assert.match(child.stdout,/limited/);
 const cli=spawnSync(process.execPath,['agents/cli.mjs','diagnostics','--platform=android'],{env,encoding:'utf8'});
 assert.equal(cli.status,0);assert.deepEqual(JSON.parse(cli.stdout),{status:'available',report:sample});
 for(const content of ['null','{','x'.repeat(20000),JSON.stringify({...sample,platform:'ios'}),JSON.stringify({...sample,extra:'SYNTHETIC_PRIVATE_TEXT'})]){
  await writeFile(file,content);
  await assert.rejects(invoke(fn,{},env),e=>!String(e).includes('SYNTHETIC_PRIVATE_TEXT'));
 }
 await rm(file);await symlink(join(reports,old+'-ios.json'),file);
 assert.equal((await invoke(fn,{platform:'android'},env)).status,'missing');
});
test('diagnostics do not try unauthorized targets or send reports via a gateway',async()=>{
 for(const status of [401,403,404]){
  let calls=0;
  await assert.rejects(invoke('diagnostics',{},{
   YANJIAN_REPO:'demo/sample',YANJIAN_REPO_ID:'14',YANJIAN_GITHUB_TOKEN:'synthetic'
  },async(url,opts)=>{calls++;assert.equal(opts.method,'GET');return new Response('SYNTHETIC_PRIVATE_TEXT',{status})}),/access|permission/i);
  assert.equal(calls,1);
 }
 await assert.rejects(invoke('diagnostics',{}, {YANJIAN_GATEWAY_URL:'https://invalid.test',YANJIAN_AGENT_TOKEN:'g'.repeat(43)},()=>assert.fail('unexpected network')),/direct|local/i);
});
