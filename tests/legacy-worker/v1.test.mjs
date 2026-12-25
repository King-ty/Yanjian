import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makeWorker } from '../../legacy/src/worker.mjs';
import { fixtureVars, fixtureConfig } from '../../fixtures/config.mjs';
import { formatRecord, recordPath, viewOf, indexText, stateText } from '../../legacy/src/records.mjs';
import { candidateId } from '../../legacy/src/reports.mjs';
import { paginateCandidates, QueryError, decodeCursor } from '../../legacy/src/candidates.mjs';

const {origin, api} = fixtureConfig;
const cookie = '__Host-yanjian=' + 'S'.repeat(43);
const gitHash = s => createHash('sha1').update(s).digest('hex');

function fakeVault() {
  const apiTokens = new Map();
  return {
    async readApp() { return {clientId: 'Iv1.fakeclient'}; },
    async readSession() { return 'gh-oauth-owner-token'; },
    async createApiToken(id, meta, expires) { apiTokens.set('api:' + id, {meta, expires}); },
    async readApiToken(id) {
      const row = apiTokens.get('api:' + id);
      if (!row || row.expires <= Date.now()) return null;
      return row.meta;
    },
    async dropApiToken(id) { apiTokens.delete('api:' + id); },
    async listApiTokens() {
      const out = [];
      for (const [k, v] of apiTokens) {
        if (v.expires > Date.now()) out.push({id: k.slice(4), label: v.meta.label, createdAt: v.meta.createdAt, expires: v.expires});
      }
      return out;
    },
    seedRaw(key, meta, expires) { apiTokens.set(key, {meta, expires}); },
  };
}

function makeRepoState({entries = [], dismissed = [], inboxReports = [], aliases = {}} = {}) {
  const initialDesk = {version: 1, entries};
  if (dismissed.length || dismissed === undefined) initialDesk.dismissed = dismissed;
  if (dismissed.length === 0) delete initialDesk.dismissed;

  const initialFiles = {
    'data/desk.json': indexText(viewOf(initialDesk)),
    'data/state.json': stateText(initialDesk),
    'data/aliases.json': JSON.stringify(aliases) + '\n',
    'config/tasks.json': '{}',
  };
  for (const e of entries) initialFiles[recordPath(e)] = formatRecord(e);
  for (const r of inboxReports) initialFiles[`inbox/${r.date}-${r.task}.json`] = JSON.stringify(r);

  const state = {head: '', counter: 0};
  const commits = new Map(), treeIndex = new Map(), blobs = new Map();
  const requests = [];
  let nonForceViolations = 0;

  const putBlob = text => {
    const id = gitHash('blob:' + text);
    blobs.set(id, {text, size: Buffer.byteLength(text)});
    return id;
  };
  const rootTreeSha = commitSha => gitHash('root-tree:' + commitSha);
  const dirTreeSha = (commitSha, dir) => gitHash('dir-tree:' + commitSha + ':' + dir);

  function registerRoot(commitSha, files) {
    treeIndex.set(rootTreeSha(commitSha), {commitSha, dirPath: '', files});
  }

  state.head = gitHash('commit:init');
  commits.set(state.head, {sha: state.head, files: initialFiles, treeSha: rootTreeSha(state.head), parents: []});
  registerRoot(state.head, initialFiles);

  function treeJsonFor(info) {
    const {commitSha, dirPath, files} = info;
    const prefix = dirPath ? dirPath + '/' : '';
    const subdirs = new Set(), out = [];
    for (const [fullPath, content] of Object.entries(files)) {
      if (!fullPath.startsWith(prefix)) continue;
      const rest = fullPath.slice(prefix.length);
      if (!rest) continue;
      if (rest.includes('/')) {
        const seg = rest.slice(0, rest.indexOf('/'));
        if (!subdirs.has(seg)) {
          subdirs.add(seg);
          const childSha = dirTreeSha(commitSha, dirPath ? dirPath + '/' + seg : seg);
          treeIndex.set(childSha, {commitSha, dirPath: dirPath ? dirPath + '/' + seg : seg, files});
          out.push({path: seg, type: 'tree', mode: '040000', sha: childSha});
        }
      } else {
        const blobSha = putBlob(content);
        out.push({path: rest, type: 'blob', mode: '100644', sha: blobSha, size: Buffer.byteLength(content)});
      }
    }
    return {sha: dirPath === '' ? rootTreeSha(commitSha) : dirTreeSha(commitSha, dirPath), truncated: false, tree: out};
  }

  async function githubFetch(resource, init = {}) {
    const req = new Request(resource, init);
    const u = new URL(req.url);
    const route = u.pathname.slice(('/repos/' + fixtureVars.DATA_REPO).length);
    requests.push({url: req.url, method: req.method, auth: req.headers.get('Authorization')});
    const method = req.method;

    if (method === 'GET') {
      if (route === '') return Response.json({id: Number(fixtureVars.DATA_REPO_ID), private: true, full_name: fixtureVars.DATA_REPO, archived: false});
      if (route === '/git/ref/heads/main') return Response.json({object: {sha: state.head}});
      if (route.startsWith('/git/commits/')) {
        const sha = route.slice('/git/commits/'.length);
        const c = commits.get(sha);
        if (!c) return Response.json({message: 'not found'}, {status: 404});
        return Response.json({sha, tree: {sha: c.treeSha}});
      }
      if (route.startsWith('/git/trees/')) {
        assert.ok(!u.searchParams.has('recursive'), 'Must never request recursive trees');
        const tref = decodeURIComponent(route.slice('/git/trees/'.length));
        if (tref === 'main' || commits.has(tref)) {
          const commitSha = tref === 'main' ? state.head : tref;
          return Response.json(treeJsonFor({commitSha, dirPath: '', files: commits.get(commitSha).files}));
        }
        const info = treeIndex.get(tref);
        if (!info) return Response.json({message: 'tree not found ' + tref}, {status: 404});
        return Response.json(treeJsonFor(info));
      }
      if (route.startsWith('/git/blobs/')) {
        const sha = route.slice('/git/blobs/'.length);
        const b = blobs.get(sha);
        if (!b) return Response.json({message: 'blob not found'}, {status: 404});
        return Response.json({sha, encoding: 'base64', size: b.size, content: Buffer.from(b.text).toString('base64')});
      }
      if (route.startsWith('/contents/')) {
        const path = decodeURIComponent(route.slice('/contents/'.length));
        const ref = u.searchParams.get('ref');
        const commitSha = ref === 'main' ? state.head : ref;
        const c = commits.get(commitSha);
        if (!c || !(path in c.files)) return new Response('missing', {status: 404});
        return new Response(c.files[path]);
      }
    }

    if (method === 'POST' && route === '/git/trees') {
      const body = JSON.parse(init.body);
      const base = treeIndex.get(body.base_tree);
      assert.ok(base, 'base_tree must exist');
      const nextFiles = {...base.files};
      for (const item of body.tree) nextFiles[item.path] = item.content;
      const newTreeSha = gitHash('staged-tree:' + (++state.counter));
      treeIndex.set(newTreeSha, {commitSha: '', dirPath: '', files: nextFiles});
      return Response.json({sha: newTreeSha});
    }
    if (method === 'POST' && route === '/git/commits') {
      const body = JSON.parse(init.body);
      const staged = treeIndex.get(body.tree);
      const sha = gitHash('commit:' + (++state.counter));
      commits.set(sha, {sha, files: {...staged.files}, treeSha: body.tree, parents: body.parents});
      registerRoot(sha, {...staged.files});
      return Response.json({sha});
    }
    if (method === 'PATCH' && route === '/git/refs/heads/main') {
      const body = JSON.parse(init.body);
      if (body.force !== false) nonForceViolations++;
      const c = commits.get(body.sha);
      if (!c || c.parents[0] !== state.head) return Response.json({message: 'non fast forward'}, {status: 422});
      state.head = body.sha;
      return Response.json({object: {sha: body.sha}});
    }
    throw new Error('Unexpected GitHub request: ' + method + ' ' + req.url);
  }

  return {
    githubFetch, requests, state,
    head: () => state.head,
    commitCount: () => commits.size - 1,
    nonForceViolations: () => nonForceViolations,
    fileAtHead: path => commits.get(state.head).files[path],
  };
}

function setup(options = {}) {
  const repo = makeRepoState(options);
  const vault = fakeVault();
  const env = {...fixtureVars, VAULT: {getByName: () => vault}};
  const worker = makeWorker(repo.githubFetch);
  const send = (init = {}, path = '/api/v1/inbox', withCookie = true) => {
    const headers = new Headers(init.headers);
    if (withCookie) headers.set('cookie', cookie);
    return worker.fetch(new Request(origin + path, {...init, headers}), env);
  };
  return {send, repo, vault};
}

function candReport(date, task, items) {
  return {
    date, task,
    items: items.map((x, i) => ({
      category: '论文', topic: '推理', url: `https://example.org/${date}/${task}/${i}`,
      ...x,
    })),
  };
}
const itemBody = (title, extra = {}) => ({title, topic: '推理', body: '理由：' + title, ...extra});

test('paginateCandidates merges pending items across reports with exact cursors and scan budget', async () => {
  // 3 reports newest first; file B has 0 matching pending items.
  const files = [
    {path: 'inbox/2026-12-25-daily.json'},
    {path: 'inbox/2026-12-24-daily.json'},
    {path: 'inbox/2026-12-23-daily.json'},
  ];
  const itemsByPath = {
    'inbox/2026-12-25-daily.json': Array.from({length: 3}, (_, i) => ({id: 'A' + i, status: i === 0 ? 'accepted' : 'pending', body: 'a' + i})),
    'inbox/2026-12-24-daily.json': [{id: 'B0', status: 'dismissed', body: 'b0'}],
    'inbox/2026-12-23-daily.json': Array.from({length: 3}, (_, i) => ({id: 'C' + i, status: 'pending', body: 'c' + i})),
  };
  const loadItems = async f => ({items: itemsByPath[f.path]});
  const p1 = await paginateCandidates(files, loadItems, {status: 'pending', limit: 2});
  assert.deepEqual(p1.items.map(x => x.id), ['A1', 'A2']);
  assert.ok(p1.nextCursor);
  const p2 = await paginateCandidates(files, loadItems, {status: 'pending', limit: 2, cursor: p1.nextCursor});
  assert.deepEqual(p2.items.map(x => x.id), ['C0', 'C1']);
  const p3 = await paginateCandidates(files, loadItems, {status: 'pending', limit: 2, cursor: p2.nextCursor});
  assert.deepEqual(p3.items.map(x => x.id), ['C2']);
  assert.equal(p3.nextCursor, null, 'No empty trailing page when last item fits');

  // Scan budget exhaustion yields a cursor that points to the next unscanned file and progresses.
  const manyFiles = Array.from({length: 10}, (_, i) => ({path: `inbox/2026-12-${String(20 + i).padStart(2, '0')}-daily.json`}));
  const budgetPage = await paginateCandidates(manyFiles, async f => ({items: []}), {limit: 5, maxScan: 3});
  assert.equal(budgetPage.scanned, 3);
  const sortedMany = manyFiles.slice().sort((a, b) => a.path > b.path ? -1 : 1);
  assert.equal(decodeCursor(budgetPage.nextCursor).p, sortedMany[3].path);

  for (const bad of [{limit: 0}, {limit: 51}, {status: 'bogus'}, {date: '2026-02-30'}, {task: 'BAD!'}, {cursor: 'bad*'}]) {
    await assert.rejects(paginateCandidates(files, loadItems, bad), QueryError);
  }
});

test('GET /api/v1/inbox serves status-filtered items across reports pinned to one commit', async () => {
  const r1 = candReport('2026-12-25', 'daily', [itemBody('Alpha 论文'), itemBody('Beta 开源', {category: '开源', url: ''})]);
  const r2 = candReport('2026-12-25', 'agent-kimi', [itemBody('Gamma 来自Kimi', {category: '博客'}), itemBody('Delta 重复话题')]);
  const r3 = candReport('2026-12-24', 'agent-kimi', [itemBody('Epsilon 昨天')]);
  const ids1 = await Promise.all(r1.items.map(x => candidateId(r1, x)));
  const ids2 = await Promise.all(r2.items.map(x => candidateId(r2, x)));
  const entries = [{id: ids1[0], kind: 'paper', title: 'Alpha 论文', topic: '推理', body: r1.items[0].body, url: r1.items[0].url, starred: false, links: [], updatedAt: '2026-12-25T01:00:00Z'}];
  const dismissed = [ids2[1]];

  const {send, repo} = setup({entries, dismissed, inboxReports: [r1, r2, r3]});
  const h = await send();
  assert.equal(h.status, 200);
  assert.equal((await send()).status, 200);
  const first = await (await send({}, '/api/v1/inbox?status=pending&limit=2')).json();
  assert.ok(first.items.length === 2);
  assert.ok(first.items.every(it => it.status === 'pending'));
  const collected = [...first.items];
  let cursor = first.nextCursor;
  while (cursor) {
    const batch = await (await send({}, '/api/v1/inbox?status=pending&limit=2&cursor=' + encodeURIComponent(cursor))).json();
    assert.ok(batch.items.length > 0, 'Never return an empty page with nextCursor');
    collected.push(...batch.items);
    cursor = batch.nextCursor;
  }
  assert.deepEqual(collected.map(x => x.title), ['Beta 开源', 'Gamma 来自Kimi', 'Epsilon 昨天']);

  // Today across sources (whiteboard view: later agent reads other agent's daily recommendations).
  const today = await (await send({}, '/api/v1/inbox?date=2026-12-25&status=all')).json();
  assert.deepEqual(today.items.map(x => x.task).sort(), ['agent-kimi', 'agent-kimi', 'daily', 'daily']);
  assert.deepEqual(today.items.map(x => x.status).sort(), ['accepted', 'dismissed', 'pending', 'pending']);

  const byTask = await (await send({}, '/api/v1/inbox?task=agent-kimi&date=2026-12-25')).json();
  assert.equal(byTask.items.length, 2);
  assert.ok(byTask.items.every(x => x.task === 'agent-kimi'));

  // Bad params fail before any GitHub request; anonymous gets 401.
  const before = repo.requests.length;
  for (const q of ['status=nope', 'limit=0', 'limit=51', 'date=2026-02-30', 'cursor=bad*', 'task=daily%20x']) {
    assert.equal((await send({}, '/api/v1/inbox?' + q)).status, 400);
  }
  assert.equal(repo.requests.length, before);
  assert.equal((await send({}, '/api/v1/inbox', false)).status, 401);
});

test('POST /api/v1/inbox/decisions performs verified single-record non-force commits', async () => {
  const q = {id: 'Q-1', kind: 'question', title: '研究问题', topic: '推理', body: '假设', url: '', starred: true, links: [], updatedAt: '2026-12-24T01:00:00Z'};
  const r = candReport('2026-12-25', 'agent-alpha', [
    itemBody('博客推荐 A', {category: '博客'}),
    itemBody('论文推荐 B', {category: '论文'}),
  ]);
  const {send, repo} = setup({entries: [q], inboxReports: [r]});
  const [idA, idB] = await Promise.all(r.items.map(x => candidateId(r, x)));

  // Cookie POST without Origin is rejected by CSRF check.
  const noOrigin = await send({method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({sha: repo.head(), id: idA, action: 'dismiss'})}, '/api/v1/inbox/decisions');
  assert.equal(noOrigin.status, 403);

  const sha = repo.head();
  // Accept non-paper candidate into paper with link to Q-1.
  const acc = await send({
    method: 'POST',
    headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha, id: idA, action: 'accept', kind: 'paper', links: ['Q-1'], title: '改过的标题'}),
  }, '/api/v1/inbox/decisions');
  assert.equal(acc.status, 200);
  const accBody = await acc.json();
  assert.equal(accBody.status, 'accepted');
  assert.equal(accBody.unchanged, false);
  assert.equal(accBody.sha, repo.head());
  const md = repo.fileAtHead('records/paper/' + idA + '.md');
  assert.ok(md.includes('"改过的标题"'));
  assert.equal(repo.nonForceViolations(), 0);

  // Idempotent repeat makes no new commit.
  const commitsBefore = repo.commitCount();
  const repeat = await (await send({
    method: 'POST',
    headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha: repo.head(), id: idA, action: 'accept'}),
  }, '/api/v1/inbox/decisions')).json();
  assert.equal(repeat.unchanged, true);
  assert.equal(repo.commitCount(), commitsBefore);

  // Dismiss writes only index & state (no record Markdown file).
  const dis = await (await send({
    method: 'POST',
    headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha: repo.head(), id: idB, action: 'dismiss'}),
  }, '/api/v1/inbox/decisions')).json();
  assert.equal(dis.status, 'dismissed');

  const pendingNow = await (await send({}, '/api/v1/inbox?status=pending')).json();
  assert.ok(!pendingNow.items.some(x => x.id === idB));
  const dismissedNow = await (await send({}, '/api/v1/inbox?status=dismissed')).json();
  assert.ok(dismissedNow.items.some(x => x.id === idB));

  // Restore.
  const res = await (await send({
    method: 'POST',
    headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha: repo.head(), id: idB, action: 'restore'}),
  }, '/api/v1/inbox/decisions')).json();
  assert.equal(res.status, 'pending');

  // Fabricated candidate ID and bad links are rejected without commit.
  const commitsNow = repo.commitCount();
  for (const [body, status] of [
    [{sha: repo.head(), id: 'AUTO-2026-12-25-agent-alpha-99', action: 'dismiss'}, 404],
    [{sha: repo.head(), id: 'AUTO-2026-12-25-daily-999', action: 'dismiss'}, 400],
    [{sha: repo.head(), id: idB, action: 'accept', links: ['NO-SUCH-Q']}, 400],
    [{sha: '0'.repeat(40), id: idB, action: 'dismiss'}, 409],
    [{sha: repo.head(), id: idB, action: 'dismiss', reason: 'x'.repeat(41)}, 400],
  ]) {
    const rBad = await send({
      method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify(body),
    }, '/api/v1/inbox/decisions');
    assert.equal(rBad.status, status, JSON.stringify(body));
  }
  assert.equal(repo.commitCount(), commitsNow);
});

test('PUT /api/v1/records updates one record without whole-library upload', async () => {
  const n = {id: 'N-1', kind: 'note', title: '笔记', topic: 't', body: '正文', url: '', starred: false, links: [], updatedAt: '2026-12-24T01:00:00Z'};
  const {send, repo} = setup({entries: [n]});
  const nextEntry = {...n, starred: true, updatedAt: '2026-12-25T02:00:00Z'};
  const res = await send({
    method: 'PUT', headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha: repo.head(), entry: nextEntry}),
  }, '/api/v1/records');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.unchanged, false);
  assert.equal(body.data.entries[0].starred, true);
  assert.ok(repo.fileAtHead('records/note/N-1.md').includes('"starred": true') || repo.fileAtHead('records/note/N-1.md').includes('starred: true'));

  // No-op repeat makes no commit.
  const c = repo.commitCount();
  const again = await (await send({
    method: 'PUT', headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha: repo.head(), entry: nextEntry}),
  }, '/api/v1/records')).json();
  assert.equal(again.unchanged, true);
  assert.equal(repo.commitCount(), c);
});

test('Bearer API tokens are minted by browser sessions only, never leak upstream, and can be revoked', async () => {
  const r = candReport('2026-12-25', 'daily', [itemBody('Bearer 测试候选')]);
  const {send, repo, vault} = setup({entries: [], inboxReports: [r]});

  // Mint token via cookie session.
  const mintRes = await send({
    method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({label: 'iPhone test', days: 7}),
  }, '/api/v1/tokens');
  assert.equal(mintRes.status, 201);
  const minted = await mintRes.json();
  assert.match(minted.token, /^[A-Za-z0-9_-]{43}$/);

  // Token list never contains plaintext token.
  const listed = await (await send({}, '/api/v1/tokens')).json();
  assert.equal(listed.tokens.length, 1);
  assert.ok(!JSON.stringify(listed).includes(minted.token));

  const authHeaders = {'Authorization': 'Bearer ' + minted.token};
  // Bearer GET inbox without cookie and without Origin works.
  const inboxRes = await send({headers: authHeaders}, '/api/v1/inbox', false);
  assert.equal(inboxRes.status, 200);
  const inboxData = await inboxRes.json();
  assert.equal(inboxData.items.length, 1);

  // Bearer decision works without Origin or cookie (commits with stored GitHub OAuth token).
  const dec = await send({
    method: 'POST', headers: {...authHeaders, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha: inboxData.sha, id: inboxData.items[0].id, action: 'dismiss'}),
  }, '/api/v1/inbox/decisions', false);
  assert.equal(dec.status, 200);

  // Worker bearer token must never be sent to GitHub; upstream receives stored GitHub OAuth token.
  assert.ok(repo.requests.length > 0);
  assert.ok(repo.requests.every(r => r.auth !== 'Bearer ' + minted.token));
  assert.ok(repo.requests.every(r => r.auth === 'Bearer gh-oauth-owner-token'));

  // Bearer cannot mint, list or revoke tokens.
  for (const method of ['GET', 'POST', 'DELETE']) {
    const rTok = await send({
      method, headers: {...authHeaders, 'Content-Type': 'application/json', Origin: origin},
      ...(method === 'GET' ? {} : {body: '{}'}),
    }, '/api/v1/tokens', false);
    assert.equal(rTok.status, 403, method + ' tokens with bearer must be 403');
  }

  // Bearer on legacy PUT /api/desk still requires Origin.
  const legacyPut = await send({
    method: 'PUT', headers: {...authHeaders, 'Content-Type': 'application/json', 'X-Research-Desk': '1'}, body: '{}',
  }, '/api/desk', false);
  assert.equal(legacyPut.status, 403);

  // Malformed or unknown bearer never falls back to ambient cookie.
  const garbage = await send({headers: {Authorization: 'Bearer garbage', cookie}}, '/api/v1/inbox');
  assert.equal(garbage.status, 401);
  const unknown = await send({headers: {Authorization: 'Bearer ' + 'Z'.repeat(43), cookie}}, '/api/v1/inbox');
  assert.equal(unknown.status, 401);

  // Revoke via cookie session -> bearer stops working immediately.
  const rev = await send({
    method: 'DELETE', headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({id: minted.id}),
  }, '/api/v1/tokens');
  assert.equal(rev.status, 200);
  assert.equal((await send({headers: authHeaders}, '/api/v1/inbox', false)).status, 401);

  // Expired token rejected.
  vault.seedRaw('api:' + 'E'.repeat(43), {githubToken: 'gh-oauth-owner-token'}, Date.now() - 1000);
  assert.equal((await send({headers: {Authorization: 'Bearer ' + 'E'.repeat(43)}}, '/api/v1/inbox', false)).status, 401);
});
