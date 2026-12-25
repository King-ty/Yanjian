import {fixtureConfig,fixtureVars} from '../../fixtures/config.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorker } from '../../legacy/src/worker.mjs'

import { formatRecord, parseRecord, recordPath, viewOf, indexText, stateText } from '../../legacy/src/records.mjs'
const {origin,api,branch} = fixtureConfig
const treeSha='c'.repeat(40), staged='d'.repeat(40)
const ref='/git/ref/heads/'+branch
const publish='/git/refs/heads/'+branch
const sha = 'a'.repeat(40)
const nextSha = 'b'.repeat(40)
const cookie = '__Host-yanjian='+'X'.repeat(43)
const marker = 'test-only-nonsecret-marker'
const owner = {cookie}
const question = {
  id: 'Q-1', kind: 'question', title: '概率之和', body: 'Σ pᵢ = 1\n验证 🧪',
  url: '', topic: '推导', starred: true, updatedAt: '2026-12-23T12:30:00.000Z', links: []
}
const data = { version: 1, entries: [question, {
  ...question, id: 'N_2', kind: 'note', title: '记录', url: 'https://example.org/', links: ['Q-1']
}] }
const long = {...question,body:'好'.repeat(511)+'🌿'.repeat(400)}
const full = {...data,entries:[long,data.entries[1]]}
const edited = {...data,entries:[question,{...data.entries[1],body:'修改 🧪'}]}

function repository({desk=data,files={},conflict=false,truncated=false}={}){
  const storage = {
    'data/desk.json':indexText(viewOf(desk)), 'data/state.json':stateText(desk),
    ...Object.fromEntries(desk.entries.map(e=>[recordPath(e),formatRecord(e)])),
    ...files
  }
  // Non-recursive directory trees keyed by directory SHA (root uses treeSha).
  const dirs=new Set([''])
  for(const full of Object.keys(storage)){
    const parts=full.split('/')
    for(let i=1;i<parts.length;i++)dirs.add(parts.slice(0,i).join('/'))
  }
  const sortedDirs=[...dirs].sort()
  const shaOfDir=new Map(sortedDirs.map((d,i)=>[d,i===0?treeSha:String(1000+i).padStart(40,'0')]))
  const treeBodies=new Map()
  for(const dir of sortedDirs){
    const s=shaOfDir.get(dir)
    const childEntries=[]
    for(const other of sortedDirs){
      if(!other||other===dir)continue
      const parent=other.includes('/')?other.slice(0,other.lastIndexOf('/')):''
      if(parent===dir){
        const name=other.includes('/')?other.slice(other.lastIndexOf('/')+1):other
        childEntries.push({path:name,type:'tree',mode:'040000',sha:shaOfDir.get(other)})
      }
    }
    for(const [full,body] of Object.entries(storage)){
      const parent=full.includes('/')?full.slice(0,full.lastIndexOf('/')):''
      if(parent===dir){
        const name=full.slice(full.lastIndexOf('/')+1)
        childEntries.push({path:name,type:'blob',mode:'100644',sha:staged,size:body.length})
      }
    }
    treeBodies.set(s,{sha:s,truncated,tree:childEntries})
  }
  return req=>{
    const route=req.url.slice(api.length)
    if(req.url===api&&req.method==='GET')return Response.json({id:fixtureConfig.repoId,private:true,full_name:fixtureConfig.repo})
    if(!req.url.startsWith(api+'/'))throw Error('unexpected upstream')
    if(req.method==='GET'){
      if(route===ref)return Response.json({object:{sha}})
      if(route==='/git/commits/'+sha)return Response.json({sha,tree:{sha:treeSha}})
      if(route.startsWith('/git/trees/')&&!route.includes('?')){
        const body=treeBodies.get(route.slice('/git/trees/'.length))
        if(body)return Response.json(body)
      }
      for(const [path,body] of Object.entries(storage)){
        const revision=path==='config/tasks.json'?branch:sha
        if(route==='/contents/'+path+'?ref='+revision)return new Response(body)
      }
    }
    if(req.method==='POST'&&route==='/git/trees')return Response.json({sha:staged})
    if(req.method==='POST'&&route==='/git/commits')return Response.json({sha:nextSha})
    if(req.method==='PATCH'&&route===publish)return conflict?new Response(null,{status:422}):Response.json({object:{sha:nextSha}})
    throw Error('unexpected route '+route)
  }
}

// Every upstream request goes to an in-memory double, including the asset binding.
function harness(reply = repository()) {
  const requests = []
  let assets = 0
  const env = {...fixtureVars,
    VAULT: {getByName(){return {readApp: async()=>null, readSession: async()=>marker}}},
    ASSETS: { fetch: async () => { assets++; return new Response('asset-fixture') } }
  }
  const worker = makeWorker(async (resource, options) => {
    const req = new Request(resource, options)
    requests.push(req)
    return reply(req)
  })
  const send = (init = {}, ctx = owner, path = '/api/desk') =>
    worker.fetch(new Request(origin + path, {...init, headers: [...new Headers(init.headers), ...new Headers(ctx)]}),env)
  return { send, requests, env, assetCalls: () => assets }
}

function put(payload = { sha, data:edited }, override = {}) {
  const headers = new Headers({ Origin: origin, 'Content-Type': 'application/json', 'X-Research-Desk': '1' })
  for (const [key, value] of Object.entries(override)) {
    if (value === null) headers.delete(key)
    else headers.set(key, value)
  }
  return { method: 'PUT', headers, body: JSON.stringify(payload) }
}

function assertDenied(response) {
  assert.ok(response.status >= 400 && response.status < 500, `Unexpected status ${response.status}`)
}

test('anonymous requests cannot access private data or assets',async()=>{
  const h=harness()
  for (const path of ['/','/app.js','/api/desk','/api/records/Q-1?rev='+sha,'/schedule.js']) {
    const res=await h.send({headers:{'Cf-Access-Authenticated-User-Email':'owner@example.org'}},{},path)
    if(path==='/')assert.equal(res.status,200)
    else assert.equal(res.status,401)
  }
  assert.equal(h.requests.length+h.assetCalls(),0)
})

test('missing vault denies access before calling GitHub',async()=>{
  const h=harness()
  delete h.env.VAULT
  for(const init of [{},put()]) assert.ok((await h.send(init)).status>=400)
  assert.equal(h.requests.length,0)
})

test('the UI is private and unsupported API requests never reach storage', async () => {
  const h = harness()
  const page = await h.send({}, owner, '/')
  assert.equal(await page.text(), 'asset-fixture')
  assert.match(page.headers.get('Cache-Control'), /no-store/)
  assert.match(page.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/)
  assert.match(page.headers.get('Content-Security-Policy'), /form-action 'self';/, 'Allow the same-origin logout form')
  assertDenied(await h.send({}, owner, '/api/unrelated'))
  assertDenied(await h.send({ method: 'DELETE' }))
  assert.equal(h.assetCalls(), 1)
  assert.equal(h.requests.length, 0)
})

test('authenticated reads pin the raw index to a commit, not a mutable branch', async () => {
  const h = harness()
  const response = await h.send()
  assert.equal(response.status, 200)
  assert.match(response.headers.get('Cache-Control'), /no-store/)
  assert.deepEqual(await response.json(), { sha, data, partial:[] })
  assert.deepEqual(h.requests.map(r=>r.url), [api+ref,api+'/contents/data/desk.json?ref='+sha])
  for(const req of h.requests) {
    assert.equal(req.method,'GET')
    assert.equal(req.headers.get('Authorization'),'Bearer '+marker)
  }
  assert.match(h.requests[1].headers.get('Accept'), /raw/)
})

test('save stages one Markdown record, index and state as one non-force commit', async () => {
  const h = harness()
  const response = await h.send(put())
  assert.equal(response.status, 200)
  assert.equal((await response.json()).sha, nextSha)
  const writes=h.requests.filter(r=>r.method!=='GET')
  assert.deepEqual(writes.map(r=>[r.method,r.url.slice(api.length)]),[
    ['POST','/git/trees'],['POST','/git/commits'],['PATCH',publish]
  ])
  const [stage,commit,patch]=await Promise.all(writes.map(r=>r.json()))
  assert.equal(stage.base_tree,treeSha)
  assert.deepEqual(commit.parents,[sha])
  assert.equal(commit.tree,staged)
  assert.deepEqual(patch,{sha:nextSha,force:false})
  const paths=Object.fromEntries(stage.tree.map(x=>[x.path,x.content]))
  assert.equal(stage.tree.length,3)
  assert.deepEqual(parseRecord(paths['records/note/N_2.md']),edited.entries[1])
  assert.deepEqual(JSON.parse(paths['data/desk.json']),edited)
  assert.deepEqual(JSON.parse(paths['data/state.json']),{version:1,order:['Q-1','N_2']})
})

test('partial previews never split a surrogate pair, and the full body is revision-bound',async()=>{
  const h=harness(repository({desk:full}))
  const snapshot=await (await h.send()).json()
  assert.deepEqual(snapshot.partial,['Q-1'])
  assert.equal(snapshot.data.entries[0].body,'好'.repeat(511))
  const route='/api/records/Q-1?rev='
  assert.deepEqual(await (await h.send({},owner,route+sha)).json(),{entry:long})
  assert.equal((await h.send({},owner,route+nextSha)).status,409)
  assert.equal((await h.send({},owner,'/api/records/absent?rev='+sha)).status,404)
  const next=structuredClone(snapshot.data)
  next.entries[0].title='New title'
  assertDenied(await h.send(put({sha,data:next,changedId:long.id})))
  next.entries[0].body=long.body+'!'
  assertDenied(await h.send(put({sha,data:next})))
  assert.ok(h.requests.every(r=>r.method==='GET'))
  const saved=await h.send(put({sha,data:next,changedId:long.id}))
  assert.equal(saved.status,200)
  const stage=await h.requests.find(r=>r.method==='POST').json()
  const files=Object.fromEntries(stage.tree.map(x=>[x.path,x.content]))
  assert.equal(parseRecord(files['records/question/Q-1.md']).body,long.body+'!')
  assert.deepEqual(JSON.parse(files['data/desk.json']).partial,['Q-1'])
})

test('review status updates preserve partial bodies and never write inbox files',async()=>{
  const h=harness(repository({desk:full}))
  const dismissed=['AUTO-2026-01-01-daily-1','AUTO-2026-02-02-agent-demo-abcdef0123456789']
  const response=await h.send(put({sha,data:{...viewOf(full).data,dismissed}}))
  assert.equal(response.status,200)
  const stage=await h.requests.find(r=>r.method==='POST').json()
  assert.deepEqual(stage.tree.map(f=>f.path).sort(),['data/desk.json','data/state.json'])
  for(const f of stage.tree)assert.deepEqual(JSON.parse(f.content).dismissed,dismissed)
  assert.deepEqual(JSON.parse(stage.tree.find(f=>f.path==='data/desk.json').content).partial,[long.id])
})

test('schedule exposes only presentation fields and HTTPS task links',async()=>{
  const daily={label:'Day',title:'Demo',summary:'Check',url:'https://chatgpt.com/task/demo'}
  const schedule={period:'trial',daily:{...daily,prompt:marker},weekly:{...daily,url:'https://other.example.org/'},secret:marker}
  const h=harness(repository({files:{'config/tasks.json':JSON.stringify(schedule)}}))
  const r=await h.send({},owner,'/schedule.js')
  assert.equal(r.status,200)
  const script=await r.text()
  assert.match(script,/^window[.]deskSchedule\s*=/)
  assert.ok(script.includes(daily.url))
  assert.ok(script.includes('https://other.example.org/'))
  assert.ok(!script.includes(marker))
  const unsafe=harness(repository({files:{'config/tasks.json':JSON.stringify({
    daily:{...daily,url:'http://other.example.org/'},
    weekly:{...daily,url:'https://user:pass@other.example.org/'}
  })}}))
  const unsafeScript=await (await unsafe.send({},owner,'/schedule.js')).text()
  assert.ok(!unsafeScript.includes('other.example.org'))
})

test('writes require exact origin, JSON and the custom header', async () => {
  const h = harness()
  for (const override of [
    { Origin: null }, { Origin: origin + '.invalid' }, { 'Content-Type': 'text/plain' },
    { 'X-Research-Desk': null }, { 'X-Research-Desk': '0' }
  ]) assertDenied(await h.send(put(undefined, override)))
  assert.equal(h.requests.length, 0)
})

test('invalid data never writes to the repository', async () => {
  const h = harness()
  for (const patch of [
    { id: 'bad id' }, { kind: 'unknown' }, { title: 't'.repeat(241) }, { topic: 'x'.repeat(81) },
    { body: 'x'.repeat(30001) }, { url: 'http://example.org' }, { starred: 'yes' },
    { links: Array(33).fill('Q-1') }
  ]) {
    const invalid = { version: 1, entries: [{ ...question, ...patch }] }
    assertDenied(await h.send(put({ sha, data: invalid })))
  }
  assertDenied(await h.send(put({ data })))
  assertDenied(await h.send(put({ sha, data: { version: 2, entries: [] } })))
  assertDenied(await h.send({ ...put(), body: '{' }))
  assert.ok(h.requests.every(r=>r.method==='GET'))
})

test('references are unique, resolve to questions and cannot refer to self', async () => {
  const h = harness()
  const [, note] = data.entries
  for (const entries of [
    [question, question], [note], [{ ...question, links: [question.id] }],
    [question, { ...note, links: [question.id, question.id] }],
    [{ ...question, kind: 'paper' }, note]
  ]) assertDenied(await h.send(put({ sha, data: { version: 1, entries } })))
  assert.ok(h.requests.every(r=>r.method==='GET'))
})

test('malformed indexes are not mistaken for an empty library', async()=>{
  for(const value of ['!!!','{"version":3,"entries":[]}',JSON.stringify({...data,partial:['unknown']})]){
    const h=harness(repository({files:{'data/desk.json':value}}))
    assert.equal((await h.send()).status,502)
    assert.ok(h.requests.every(r=>r.method==='GET'))
  }
})

test('stale heads, divergent records and truncated trees fail before staging',async()=>{
  for(const [options,revision,status] of [
    [{},nextSha,409],
    [{files:{'records/note/N_2.md':formatRecord(edited.entries[1])}},sha,409],
    [{files:{'data/state.json':'{"version":1,"order":[]}'}},sha,409],
    [{truncated:true},sha,502]
  ]){
    const h=harness(repository(options))
    assert.equal((await h.send(put({sha:revision,data:edited}))).status,status)
    assert.ok(h.requests.every(r=>r.method==='GET'))
  }
})

test('a ref race returns a conflict without retry or force',async()=>{
  const h=harness(repository({conflict:true}))
  assert.equal((await h.send(put())).status,409)
  const attempts=h.requests.filter(r=>r.method==='PATCH')
  assert.equal(attempts.length,1)
  assert.deepEqual(await attempts[0].json(),{sha:nextSha,force:false})
})

test('upstream failure details stay private', async () => {
  for (const reply of [
    () => Response.json({ message: marker }, { status: 403 }),
    () => { throw new Error(marker) }
  ]) {
    const h = harness(reply)
    for (const init of [{}, put()]) {
      const response = await h.send(init)
      assert.ok(response.status >= 400)
      assert.ok(!(await response.text()).includes(marker))
      assert.ok(!JSON.stringify([...response.headers]).includes(marker))
    }
  }
})

test('visibility and repository identity are checked again before saving',async()=>{
  for(const patch of [{private:false},{id:123},{full_name:'another-owner/notebook'},{archived:true}]){
    const mock=repository()
    const h=harness(req=>req.url===api?Response.json({id:fixtureConfig.repoId,private:true,full_name:fixtureConfig.repo,...patch}):mock(req))
    assert.equal((await h.send(put())).status,403)
    assert.ok(h.requests.every(r=>r.method==='GET'))
  }
})
