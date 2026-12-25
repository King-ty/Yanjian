import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {setImmediate as settle} from 'node:timers/promises';

const require = createRequire(import.meta.url);
let JSDOM;
try { ({JSDOM} = require('jsdom')); }
catch (e) { if(e.code!=='MODULE_NOT_FOUND' || !e.message.includes("Cannot find module 'jsdom'")) throw e; }
const ui = (title,fn) => test(title,{skip:JSDOM ? false : 'Install jsdom to enable browser DOM tests.'},fn);
const source = name => readFileSync(new URL('../public/'+name,import.meta.url),'utf-8');
const sha = 'a'.repeat(40);
const paper = {id:'P1',kind:'paper',title:'Example',url:'https://example.org/p',
  body:'An example',topic:'历史',links:[],starred:false,updatedAt:'2026-01-01T10:00:00Z'};
const snapshot = (entries=[],partial=[]) => ({sha,data:{version:1,entries},partial});
function setup(t,fetch,fragment='') {
  const {window:w} = new JSDOM(source('index.html'),{url:'https://example.org/'+fragment,runScripts:'outside-only'});
  t.after(()=>w.close());
  w.HTMLDialogElement.prototype.showModal = function(){this.open = true};
  w.HTMLDialogElement.prototype.close = function(){this.open = false};
  w.fetch = fetch;
  w.AbortSignal = AbortSignal;
  w.AbortController = AbortController;
  w.eval(source('app.js'));
  const one = s=>w.document.querySelector(s);
  const all = s=>[...w.document.querySelectorAll(s)];
  function input(s,value) {
    const target=one(s);
    target.value=value;
    target.dispatchEvent(new w.Event(target.tagName==='SELECT'?'change':'input'));
  }
  const click=async s=>{one(s).click();await settle()};
  return {w,one,all,input,click};
}

ui('library pages, filters and normalized multi-word queries include all categories on demand',async t=>{
  const records=Array.from({length:23},(_,n)=>({...paper,id:'p'+n,title:'Paper '+n}));
  records.push({...paper,id:'N',kind:'note',title:'隧穿',body:'含有 ＷＡＶＥ 01。',topic:'physics'});
  const {one,all,input,click}=setup(t,()=>Response.json(snapshot(records)));
  await settle();
  assert.equal(all('.row').length,20);
  await click('#library-next');
  assert.equal(all('.row').length,3);
  assert.equal(one('#library-next').disabled,true);
  input('#page-size','50');
  assert.equal(all('.row').length,23);
  input('#query','wave 隧穿');
  assert.equal(all('.row').length,0);
  input('#scope','all');
  assert.equal(all('.row').length,1);
  assert.equal(one('.label strong').textContent,'隧穿');
  input('#topic-filter','历史');
  assert.equal(all('.row').length,0);
  await click('#reset');
  assert.equal(all('.row').length,23);
});

ui('partial records request matching full content before detail, edit and star writes',async t=>{
  const payload=snapshot([paper],[paper.id]);
  const complete={...paper,body:'Full text 🧠'};
  const requested=[],writes=[];
  const {one,click,input}=setup(t,(path,opts)=>{
    if(path.startsWith('/api/records/')) {
      requested.push(path);
      return Response.json({entry:complete});
    }
    if(opts.method==='PUT') writes.push(JSON.parse(opts.body));
    return Response.json(payload);
  });
  await settle();
  assert.match(one('#export-label').textContent,/索引/);
  assert.equal(one('#partial-notice').hidden,false);
  await click('.open');
  assert.equal(one('#detail-body').textContent,complete.body);
  await click('#edit');
  assert.equal(one('#body').value,complete.body);
  input('#title','Revised');
  await click('#save');
  await click('.star');
  assert.equal(writes.length,2);
  for(const update of writes) {
    assert.equal(update.changedId,paper.id);
    assert.equal(update.data.entries[0].body,complete.body);
  }
  assert.deepEqual(requested,Array(2).fill('/api/records/P1?rev='+sha));
});

ui('stale content cannot open or overwrite a partial record',async t=>{
  const methods=[];
  const {one,click}=setup(t,(path,opts)=>{
    methods.push(opts.method);
    return path==='/api/desk'?Response.json(snapshot([paper],[paper.id])):Response.json({},{status:409});
  });
  await settle();
  await click('.open');await click('.star');
  assert.equal(one('#detail').open,false);
  assert.match(one('#message').textContent,/刷新/);
  assert.deepEqual(methods,['GET','GET','GET']);
});

ui('empty filtered history can advance, return and restore a review decision',async t=>{
  const item={id:'AUTO-2026-01-01-agent-tools-1',topic:'tools',title:'<em>plain text</em>',body:'Full',url:'https://example.org/release',category:'开源'};
  const reports=[{date:'2026-01-01',task:'agent-tools',items:[item]}];
  const writes=[],queries=[];
  const {one,all,click,input}=setup(t,(path,opts)=>{
    if(path==='/api/desk') {
      if(opts.method==='PUT') {
        writes.push(JSON.parse(opts.body));
        return Response.json({sha});
      }
      return Response.json(snapshot());
    }
    const params=new URL(path,'https://example.org').searchParams;
    const q=params.get('q'),cursor=params.get('cursor');
    queries.push([q,cursor]);
    return Response.json({reports:q&&!cursor?[]:reports,total:9,nextCursor:cursor?null:'a+b/ c'});
  },'#tasks');
  await settle();
  assert.equal(all('.candidate').length,1);
  input('#inbox-query','Gamma +');
  await click('#inbox-search button[type=submit]');
  assert.equal(one('#inbox-empty').hidden,false);
  assert.equal(one('#inbox-next').disabled,false);
  await click('#inbox-next');
  assert.deepEqual(queries.at(-1),['Gamma +','a+b/ c']);
  assert.equal(one('.candidate em'),null);
  assert.match(one('.inbox-meta').textContent,/Agent · tools/);
  await click('[data-action=dismiss]');
  assert.deepEqual(writes[0].data.dismissed,[item.id]);
  assert.equal(Object.hasOwn(writes[0],'changedId'),false);
  await click('[data-state=dismissed]');
  await click('[data-action=restore]');
  assert.deepEqual(writes[1].data.dismissed,[]);
  await click('[data-state=pending]');
  await click('[data-action=accept]');
  assert.equal(writes[2].changedId,item.id);
  assert.equal(writes[2].data.entries[0].kind,'note');
  await click('#inbox-prev');
  assert.deepEqual(queries.at(-1),['Gamma +',null]);
  await click('#inbox-clear');
  assert.deepEqual(queries.at(-1),[null,null]);
  await click('[data-state=accepted]');
  await click('[data-action=view]');
  assert.equal(one('#detail-title').textContent,item.title);
});

ui('new search supersedes late older requests, even if the transport ignores abort',async t=>{
  const late=Promise.withResolvers();
  const {click,input,one}=setup(t,path=>{
    if(path==='/api/desk') return Response.json(snapshot());
    if(path.includes('q=old')) return late.promise;
    return Response.json({reports:[],total:8,nextCursor:'next'});
  },'#tasks');
  await settle();
  input('#inbox-query','old'); await click('#inbox-search button[type=submit]');
  input('#inbox-query','new'); await click('#inbox-search button[type=submit]');
  late.resolve(Response.json({reports:[],total:2,nextCursor:null}));
  await settle();
  assert.equal(one('#inbox-next').disabled,false);
  assert.match(one('#inbox-page').textContent,/new/);
  assert.match(one('#stats').textContent,/8 份报告/);
});

ui('download marks partial snapshots as indexes and never fetches missing text',async t=>{
  const {w,click}=setup(t,()=>Response.json(snapshot([paper],[paper.id])));
  await settle();
  let blob,file;
  w.Blob=Blob;
  w.URL.createObjectURL = value=>{blob=value; return 'blob:local'};
  w.HTMLAnchorElement.prototype.click=function(){file=this.download};
  await click('#export');
  assert.match(file,/^preview-index-.*[.]json$/);
  const exported=JSON.parse(await blob.text());
  assert.equal(exported.kind,'preview-index');
  assert.deepEqual(exported.partial,[paper.id]);
  assert.equal(exported.data.entries[0].id,paper.id);
});

ui('revision conflicts keep the editable full text, including after an unrelated write',async t=>{
  const current=snapshot([paper],[paper.id]);
  current.data.dismissed=['AUTO-2026-01-01-daily-1'];
  let update;
  const {one,input,click}=setup(t,(path,opts)=>{
    if(opts.method==='PUT'){
      update=JSON.parse(opts.body);
      return Response.json({},{status:409});
    }
    return Response.json(path==='/api/desk'?current:{entry:{...paper,body:'long body'}});
  });
  await settle();
  await click('.open');await click('#edit');
  input('#body','long body plus edits');
  await click('#save');
  assert.equal(one('#editor').open,true);
  assert.match(one('#form-error').textContent,/刷新/);
  assert.equal(one('#body').value,'long body plus edits');
  assert.deepEqual(update.data.dismissed,current.data.dismissed);
  assert.equal(update.changedId,paper.id);
});
