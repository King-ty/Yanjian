import {fixtureConfig,fixtureVars} from '../../fixtures/config.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { makeWorker } from '../../legacy/src/worker.mjs'

import { candidateId } from '../../legacy/src/reports.mjs'
const {origin,api,branch}=fixtureConfig
const branchTreeURL = api + '/git/trees/' + branch
const inboxTreeSha = 'e'.repeat(40), dataTreeSha = 'f'.repeat(40)
const inboxTreeURL = api + '/git/trees/' + inboxTreeSha
const dataTreeURL = api + '/git/trees/' + dataTreeSha
const blobs = api + '/git/blobs/'
const marker = 'test-only-inbox-marker'
const cookie = '__Host-yanjian=' + 'X'.repeat(43)
const sha = 'a'.repeat(40), weeklySHA = 'b'.repeat(40), revision = 'c'.repeat(40)
const item = {
  category: '论文', topic: '推理', title: '测试文献',
  url: 'https://example.org/paper', body: '假设与证据\nΣ pᵢ = 1 🧪'
}
const daily = {
  date: '2026-12-24', task: 'daily',
  items: [item, { ...item, title: '待验证想法', category: '兴趣', url: '' }]
}
const weekly = { date: '2026-12-25', task: 'weekly', items: [] }
const firstID = 'AUTO-2026-12-24-daily-1'
const row = (path = 'inbox/2026-12-24-daily.json', extra = {}) => ({
  path, sha, mode: '100644', type: 'blob', size: 500, ...extra
})
const weeklyRow = row('inbox/2026-12-25-weekly.json', { sha: weeklySHA })
const blob = (report, id = sha) => {
  const bytes = Buffer.from(typeof report === 'string' ? report : JSON.stringify(report))
  return Response.json({
    sha: id, size: bytes.length, encoding: 'base64',
    content: bytes.toString('base64').match(/.{1,60}/g).join('\n')
  })
}

// Simulates GitHub's non-recursive GET /git/trees/<refOrSha> responses. Only the
// root tree and immediate inbox/ or data/ directory trees are ever served.
function treePages(rows, truncated = false) {
  const directChildren = (prefix, strip) => rows
    .filter(r => r.path.startsWith(prefix) && !r.path.slice(prefix.length).includes('/'))
    .map(r => ({ ...r, path: r.path.slice(strip) }))
  const inboxChildren = directChildren('inbox/', 6)
  const dataChildren = directChildren('data/', 5)
  const rootChildren = []
  if (inboxChildren.length || rows.some(r => r.path.startsWith('inbox/'))) {
    rootChildren.push({ path: 'inbox', type: 'tree', mode: '040000', sha: inboxTreeSha })
  }
  if (dataChildren.length) {
    rootChildren.push({ path: 'data', type: 'tree', mode: '040000', sha: dataTreeSha })
  }
  const pages = new Map([
    [branchTreeURL, { sha: revision, truncated, tree: rootChildren }],
    [inboxTreeURL, { sha: inboxTreeSha, truncated, tree: inboxChildren }],
    [dataTreeURL, { sha: dataTreeSha, truncated, tree: dataChildren }],
  ])
  return pages
}

function withTrees(rows, fallback = () => { throw new Error('Unexpected GitHub endpoint') }, truncated = false) {
  return req => {
    const pages = treePages(rows, truncated)
    if (pages.has(req.url)) return Response.json(pages.get(req.url))
    return fallback(req)
  }
}

function harness(reply = withTrees([])) {
  const requests = []
  const vault = { readApp: async () => null, readSession: async () => marker }
  const env = {...fixtureVars, VAULT: { getByName: () => vault } }
  const worker = makeWorker(async (resource, init) => {
    const request = new Request(resource, init)
    requests.push(request)
    return reply(request)
  })
  const send = (init = {}, path = '/api/inbox', session = cookie) => {
    const headers = new Headers(init.headers)
    if (session) headers.set('cookie',session)
    return worker.fetch(new Request(origin + path, { ...init, headers }), env)
  }
  return { requests, send, vault }
}

function save(dismissed) {
  return {
    method: 'PUT',
    headers: { Origin: origin, 'X-Research-Desk': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({sha: revision, data: {version: 1, entries: [], dismissed}})
  }
}

test('inbox reads only non-recursive inbox directory and pins blob IDs to the authenticated main tree', async () => {
  const rows = [
    row(undefined, { url: 'https://example.org/unused' }),
    weeklyRow,
    row('inbox/2026-12-26-daily.json', { mode: '120000' }),
    row('inbox/2026-12-27-weekly.json', { type: 'tree', mode: '040000' }),
    row('inbox/2026-12-28-weekly.json', { type: 'commit', mode: '160000' }),
    row('inbox/2026-12-29-daily.json', { sha: '../other' }),
    row('inbox/old/2026-12-20-daily.json'),
    row('other/2026-12-21-daily.json'),
    row('inbox/2026-12-22-other.json'),
    row('inbox/2026-12-23-daily.json.bak')
  ]
  const h = harness(withTrees(rows, req => {
    if (req.url === blobs + sha) return blob(daily)
    if (req.url === blobs + weeklySHA) return blob(weekly, weeklySHA)
    throw new Error('Unexpected GitHub endpoint')
  }))
  const response = await h.send()
  assert.equal(response.status, 200)
  assert.match(response.headers.get('Cache-Control'), /no-store/)
  assert.ok(h.requests.every(r => r.url.startsWith(api + '/git/') && !r.url.includes('recursive=')))
  assert.deepEqual(h.requests.slice(0, 2).map(r => r.url), [branchTreeURL, inboxTreeURL])
  const blobReqs = h.requests.slice(2).map(r => r.url)
  assert.deepEqual(blobReqs.sort(), [blobs + sha, blobs + weeklySHA])
  for (const r of h.requests) {
    assert.equal(r.method, 'GET')
    assert.equal(r.headers.get('Authorization'), 'Bearer ' + marker)
  }
  const data = await response.json()
  data.reports.sort((a, b) => a.date.localeCompare(b.date))
  assert.deepEqual(data, { reports: [
    { ...daily, items: await Promise.all(daily.items.map(async e=>({...e,id:await candidateId(daily,e)}))) },
    weekly
  ], skipped: 0, total:2, nextCursor:null })
})

test('anonymous and expired sessions cannot read the inbox', async () => {
  const h = harness()
  assert.equal((await h.send({}, '/api/inbox', '')).status, 401)
  h.vault.readSession = async () => null
  assert.equal((await h.send()).status, 401)
  assert.equal(h.requests.length, 0)
})

test('inbox is read-only even for valid same-origin desk updates', async () => {
  const h = harness()
  for (const method of ['POST','PUT','PATCH','DELETE']) {
    const response = await h.send({ ...save([firstID]), method })
    assert.ok(response.status >= 400 && response.status < 500)
  }
  assert.equal(h.requests.length, 0)
})

test('an empty, complete tree yields an empty inbox with one non-recursive root read', async () => {
  const h = harness()
  const response = await h.send()
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { reports: [], skipped: 0, total:0, nextCursor:null })
  assert.deepEqual(h.requests.map(r => r.url), [branchTreeURL])
})

test('truncated trees, repository errors and throttling are never presented as an empty inbox', async () => {
  for (const reply of [
    withTrees([], () => Response.json({}), true),
    req => req.url === branchTreeURL ? Response.json({ truncated: false }) : Response.json({}),
    () => { throw new Error(marker) },
    ...[401,403,429,503].flatMap(status => [
      () => Response.json({ message: marker },{ status }),
      withTrees([row()], () => Response.json({ message: marker },{ status }))
    ])
  ]) {
    const h = harness(reply)
    const response = await h.send()
    assert.ok(response.status >= 400, 'Expected an upstream error')
    assert.ok(!(await response.text()).includes(marker))
  }
})

test('malformed reports and unsafe URLs are skipped without losing valid sibling reports', async () => {
  for (const bad of [
    '{',
    { ...daily, items: [{ ...item, url: 'javascript:alert(1)' }] },
    { ...daily, items: [{ ...item, url: 'http://example.org/' }] },
    { ...daily, items: [{ ...item, category: '未定义' }] }
  ]) {
    const h = harness(withTrees([row(),weeklyRow], req =>
      req.url === blobs + sha ? blob(bad) : blob(weekly, weeklySHA)))
    const response = await h.send()
    assert.equal(response.status,200)
    assert.deepEqual(await response.json(), {reports: [weekly], skipped: 1, total:2, nextCursor:null})
  }
})

test('historical aliases survive reordering and unrelated items keep content-based IDs',async()=>{
  const source={...daily,task:'start',items:[...daily.items].reverse()}
  const id=await candidateId(source,item)
  const alias='AUTO-'+source.date+'-start-1'
  const rows=[row('inbox/'+source.date+'-start.json'),row('data/aliases.json',{sha:weeklySHA})]
  const h=harness(withTrees(rows, req=>req.url===blobs+sha?blob(source):blob({[id]:alias},weeklySHA)))
  const result=await (await h.send()).json()
  assert.equal(result.total,1)
  assert.equal(result.skipped,0)
  const [report]=result.reports
  assert.equal(report.task,'start')
  assert.equal(report.items[1].id,alias)
  assert.match(report.items[0].id,/^AUTO-2026-12-24-start-[0-9a-f]{16}$/)
  const filtered=await (await h.send({},'/api/inbox?q=PAPER')).json()
  assert.deepEqual(filtered.reports[0].items,[{...item,id:alias}])
})

test('an out-of-scope alias cannot dismiss an item in a different report',async()=>{
  const id=await candidateId(daily,item)
  const rows=[row(),row('data/aliases.json',{sha:weeklySHA})]
  const h=harness(withTrees(rows, req=>req.url===blobs+sha?blob(daily):blob({[id]:'AUTO-2026-12-25-weekly-1'},weeklySHA)))
  assert.deepEqual(await (await h.send()).json(),{total:1,skipped:1,reports:[],nextCursor:null})
})

test('cursor paging reaches all 35 older reports even if a new report arrives, without recursive trees',async()=>{
  const rows=[], reports=new Map()
  function add(n) {
    const date=new Date(Date.UTC(2026,0,n)).toISOString().slice(0,10)
    const id=n.toString(16).padStart(40,'0')
    rows.push(row('inbox/'+date+'-agent-demo.json',{sha:id}))
    reports.set(blobs+id,{date,task:'agent-demo',items:[{...item,topic:n===1?'oldest':'group'}]})
  }
  for(let i=1;i<=35;i++)add(i)
  const h=harness(withTrees(rows, req=>blob(reports.get(req.url),req.url.slice(-40))))
  const dates=[...reports.values()].map(r=>r.date).reverse()
  async function scan(filter,expected){
    const seen=[]
    let cursor=''
    for(let page=0;page<5;page++){
      const query=new URLSearchParams({cursor,q:filter,limit:'8'})
      const before=h.requests.length
      const response=await h.send({},'/api/inbox?'+query)
      assert.equal(response.status,200)
      const batch=await response.json()
      assert.ok(h.requests.length-before<=12)
      assert.equal(batch.total,rows.length)
      assert.equal(batch.skipped,0)
      seen.push(...batch.reports.map(r=>r.date))
      if(!filter&&page===0)add(36)
      cursor=batch.nextCursor
      if(page===4)assert.equal(cursor,null)
      else assert.match(cursor,/^inbox[/].+-agent-demo[.]json$/)
    }
    assert.deepEqual(seen,expected)
    assert.ok(h.requests.every(r => !r.url.includes('recursive=')))
  }
  await scan('',dates)
  await scan('OLDEST',[dates.at(-1)])
})

test('rejects invalid page parameters before repository access',async()=>{
  const h=harness()
  for(const query of ['limit=0','limit=13','limit=1.5','cursor=bad','q='+'a'.repeat(81)]){
    assert.equal((await h.send({},'/api/inbox?'+query)).status,400)
  }
  assert.equal(h.requests.length,0)
})

test('invalid dismissal keys never reach GitHub', async () => {
  const h = harness()
  for (const bad of [null, 'bad', ['https://example.com'], [firstID,firstID], ['../'], [1]]) {
    assert.equal((await h.send(save(bad),'/api/desk')).status,400)
  }
  assert.equal(h.requests.length,0)
})
