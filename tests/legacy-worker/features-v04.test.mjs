import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeWorker} from '../../legacy/src/worker.mjs';
import {fixtureVars, fixtureConfig} from '../../fixtures/config.mjs';
import {formatRecord, recordPath, viewOf, indexText, stateText} from '../../legacy/src/records.mjs';
import {candidateId, reportPath, validateReport} from '../../legacy/src/reports.mjs';
import {canonicalizeUrl, canonicalKeyFor, extractDoi} from '../../legacy/src/dedup.mjs';
import {parseFeedback} from '../../legacy/src/feedback.mjs';
import {obsidianMarkdownFor, chooseObsidianPath, parseIntegrations} from '../../legacy/src/integrations.mjs';
import {buildSubmission} from '../../legacy/src/submissions.mjs';
import {invoke, tools} from '../../agents/service.mjs';
import {INTEGRATIONS_PATH} from '../../legacy/src/integrations.mjs';
import {FEEDBACK_PATH} from '../../legacy/src/feedback.mjs';

const {origin} = fixtureConfig;
const cookie = '__Host-yanjian=' + 'S'.repeat(43);
const sha1 = s => createHash('sha1').update(s).digest('hex');
const pad40 = n => String(n).padStart(40, '0');

test('pure dedup URL canonicalization handles trackers, www, arXiv abs/pdf/version and DOI', () => {
  assert.equal(canonicalizeUrl('https://www.Example.com/post/?utm_source=x&b=2&a=1#frag'), 'https://example.com/post?a=1&b=2');
  assert.equal(canonicalizeUrl('http://example.com/post'), 'https://example.com/post');
  assert.equal(canonicalizeUrl('https://arxiv.org/pdf/2601.01234v3.pdf?download=1'), 'https://arxiv.org/abs/2601.01234');
  assert.equal(canonicalizeUrl('https://arxiv.org/abs/2601.01234v1'), 'https://arxiv.org/abs/2601.01234');
  assert.equal(extractDoi('https://doi.org/10.1000/XYZ-123.4'), '10.1000/xyz-123.4');
  assert.equal(canonicalKeyFor({url: 'https://example.com/a?utm_medium=x'}).strong, true);
  assert.equal(canonicalKeyFor({url: '', title: 'Same Title'}).strong, false);
});

test('buildSubmission supports optional batch/source/about while keeping legacy hashes unchanged', async () => {
  const item = {category: '兴趣', topic: '阅读习惯', title: '示例', url: '', body: '正文'};
  const legacy = buildSubmission({date: '2026-01-05', task: 'agent-demo-1', items: [item]});
  assert.equal(legacy.path, 'inbox/2026-01-05-agent-demo-1.json');
  assert.deepEqual(Object.keys(legacy.report).sort(), ['date', 'items', 'task']);

  const legacyHash = 'AUTO-' + legacy.report.date + '-' + legacy.report.task + '-' +
    createHash('sha256').update(JSON.stringify(['2026-01-05', 'agent-demo-1', '兴趣', '', '示例', '阅读习惯', '正文'])).digest('hex').slice(0, 16);
  assert.equal(await candidateId(legacy.report, item), legacyHash);

  const b1 = buildSubmission({date: '2026-01-05', task: 'agent-kimi', batch: 'am', items: [{...item, about: 'Q-1'}]});
  const b1Retry = buildSubmission({date: '2026-01-05', task: 'agent-kimi', batch: 'am', items: [{...item, about: 'Q-1'}]});
  assert.equal(b1.path, b1Retry.path);
  assert.equal(b1.text, b1Retry.text);
  assert.equal(b1.report.task, 'agent-kimi-am');
  assert.equal(b1.report.source, 'kimi');
  assert.ok(reportPath.test(b1.path));
  assert.ok(validateReport(b1.report, b1.path));

  const b2 = buildSubmission({date: '2026-01-05', task: 'agent-kimi', batch: 'pm', items: [item]});
  assert.notEqual(b1.path, b2.path);

  assert.throws(() => buildSubmission({date: '2026-01-05', task: 'daily', items: [item]}), /agent-<slug>/);
  assert.throws(() => buildSubmission({date: '2026-01-05', task: 'agent-kimi', batch: 'bad!', items: [item]}), /batch/);
  assert.throws(() => buildSubmission({date: '2026-01-05', task: 'agent-verylongagentname1234', batch: 'batch9', items: [item]}), /24 characters/);
});

test('obsidianMarkdownFor emits clean frontmatter/wikilinks and chooseObsidianPath never clobbers user files', async () => {
  const rec = {id: 'N-9', kind: 'note', title: 'A/B #测试 [标题]', topic: '数学', url: 'https://example.org/x', body: '正文', updatedAt: '2026-12-25T00:00:00Z', links: ['Q-1'], starred: false};
  const md = obsidianMarkdownFor(rec, {'Q-1': '问题一'});
  assert.ok(md.startsWith('---\n'));
  assert.ok(md.includes('yanjian_id: "N-9"'));
  assert.ok(md.includes('- [[问题一]]'));
  const existing = new Map([['Yanjian/A B 测试 标题.md', '# 用户自己的笔记，不是研笺写的']]);
  const p = await chooseObsidianPath('Yanjian', rec, async path => existing.get(path) ?? null);
  assert.notEqual(p, 'Yanjian/A B 测试 标题.md');
  assert.ok(p.startsWith('Yanjian/') && p.endsWith('.md'));
});

test('local CLI/MCP service supports multi-batch same-day submit, source filter, feedback and dedup check', async t => {
  const root = await mkdtemp(join(tmpdir(), 'yanjian-v04-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await mkdir(join(root, 'data'), {recursive: true});
  await writeFile(join(root, 'data/desk.json'), JSON.stringify({version: 1, entries: []}));
  await writeFile(join(root, 'data/aliases.json'), '{}');
  await writeFile(join(root, 'interests.md'), '# 兴趣');
  const env = {YANJIAN_DIR: root, YANJIAN_ALLOW_SUBMIT: '1'};

  const s1 = await invoke('submit', {
    date: '2026-01-05', task: 'agent-kimi', batch: 'am',
    items: [{category: '论文', topic: '推理', title: '上午批次A', url: 'https://example.org/p1?utm_source=x', body: '推荐理由1', about: 'Q-target'}],
  }, env);
  const s2 = await invoke('submit', {
    date: '2026-01-05', task: 'agent-kimi', batch: 'pm',
    items: [{category: '论文', topic: '推理', title: '下午批次B', url: 'https://example.org/p2', body: '推荐理由2'}],
  }, env);
  assert.equal(s1.status, 'created');
  assert.equal(s2.status, 'created');
  assert.notEqual(s1.path, s2.path);

  const retry = await invoke('submit', {
    date: '2026-01-05', task: 'agent-kimi', batch: 'am',
    items: [{category: '论文', topic: '推理', title: '上午批次A', url: 'https://example.org/p1?utm_source=x', body: '推荐理由1', about: 'Q-target'}],
  }, env);
  assert.equal(retry.status, 'unchanged');
  await assert.rejects(invoke('submit', {
    date: '2026-01-05', task: 'agent-kimi', batch: 'am',
    items: [{category: '论文', topic: '推理', title: '不同内容', url: 'https://example.org/p9', body: 'x'}],
  }, env), /overwrite/);

  const board = await invoke('inbox', {date: '2026-01-05', source: 'kimi'}, env);
  assert.equal(board.items.length, 2);
  assert.ok(board.items.every(it => it.source === 'kimi'));
  const withAbout = board.items.find(it => it.title === '上午批次A');
  assert.equal(withAbout.about, 'Q-target');

  // Seed feedback ledger as written by web dismissals -> CLI feedback & check & inbox all see it.
  const p1Key = canonicalKeyFor({url: 'https://example.org/p1?utm_source=x'}).key;
  await writeFile(join(root, 'data/feedback.json'), JSON.stringify({
    version: 1,
    items: [{id: s1.ids[0], url: 'https://example.org/p1', title: '上午批次A', topic: '推理', category: '论文', task: 'agent-kimi-am', key: p1Key, reason: '不相关', at: '2026-01-05T08:00:00.000Z'}],
  }));
  const fb = await invoke('feedback', {limit: 10}, env);
  assert.equal(fb.items.length, 1);
  assert.equal(fb.items[0].reason, '不相关');

  // Another URL variant matching same canonical key is treated as dismissed.
  const check = await invoke('check', {items: [
    {url: 'https://example.org/p1'},
    {url: 'https://arxiv.org/pdf/2501.99999v2.pdf?utm_campaign=news'},
    {title: '无链接只有标题'},
  ]}, env);
  assert.equal(check.results[0].status, 'dismissed');
  assert.equal(check.results[0].reason, '不相关');
  assert.equal(check.results[1].status, 'new');
  assert.equal(check.results[2].strong, false);
  assert.equal(tools(env).some(x => x.name === 'yanjian_feedback'), true);
  assert.equal(tools(env).some(x => x.name === 'yanjian_check'), true);
});

// ---------- In-memory multi-repository GitHub + Zotero world ----------

function makeWorld({dataEntries = [], dataDismissed = [], inboxReports = [], vaultFiles = {}, vaultPrivate = true, zoteroItems = []} = {}) {
  const dataDesk = dataDismissed.length ? {version: 1, entries: dataEntries, dismissed: dataDismissed} : {version: 1, entries: dataEntries};
  const dataFiles = {
    'data/desk.json': indexText(viewOf(dataDesk)),
    'data/state.json': stateText(dataDesk),
    'data/aliases.json': '{}\n',
    'interests.md': '# Reading interests\n测试兴趣方向',
    'config/tasks.json': '{}',
    ...Object.fromEntries(dataEntries.map(e => [recordPath(e), formatRecord(e)])),
    ...Object.fromEntries(inboxReports.map(r => [`inbox/${r.date}-${r.task}.json`, JSON.stringify(r)])),
  };
  const repos = new Map();
  function initRepo(fullName, id, isPrivate, files) {
    const st = {head: '', counter: 0, commits: new Map(), trees: new Map(), blobs: new Map()};
    st.head = sha1('commit:' + fullName + ':init');
    const treeSha = sha1('tree:' + fullName + ':init');
    st.commits.set(st.head, {sha: st.head, files: {...files}, treeSha, parents: []});
    st.trees.set(treeSha, {commitSha: st.head, dirPath: '', files: {...files}});
    repos.set(fullName, {fullName, id, private: isPrivate, archived: false, branch: 'main', st});
  }
  initRepo(fixtureVars.DATA_REPO, Number(fixtureVars.DATA_REPO_ID), true, dataFiles);
  initRepo('vault-owner/vault', 777777, vaultPrivate, vaultFiles);

  const zoteroCalls = [];
  const zItems = [...zoteroItems];

  function buildTreeJson(repoRec, commitSha, dirPath, files) {
    const prefix = dirPath ? dirPath + '/' : '';
    const subdirs = new Set(), out = [];
    const {st} = repoRec;
    for (const [full, content] of Object.entries(files)) {
      if (!full.startsWith(prefix)) continue;
      const rest = full.slice(prefix.length);
      if (!rest) continue;
      if (rest.includes('/')) {
        const seg = rest.slice(0, rest.indexOf('/'));
        if (!subdirs.has(seg)) {
          subdirs.add(seg);
          const childDir = dirPath ? dirPath + '/' + seg : seg;
          const cSha = sha1('dtree:' + repoRec.fullName + ':' + commitSha + ':' + childDir);
          st.trees.set(cSha, {commitSha, dirPath: childDir, files});
          out.push({path: seg, type: 'tree', mode: '040000', sha: cSha});
        }
      } else {
        const bSha = sha1('blob:' + content);
        st.blobs.set(bSha, content);
        out.push({path: rest, type: 'blob', mode: '100644', sha: bSha, size: Buffer.byteLength(content)});
      }
    }
    return {sha: dirPath === '' ? sha1('root:' + commitSha) : sha1('dtree:' + repoRec.fullName + ':' + commitSha + ':' + dirPath), truncated: false, tree: out};
  }

  async function githubFetch(resource, init = {}) {
    const req = new Request(resource, init);
    const u = new URL(req.url);
    const m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)(\/.*)?$/);
    if (!m) throw new Error('Bad GitHub URL ' + req.url);
    const repoRec = repos.get(m[1]);
    if (!repoRec) return new Response('unknown repo', {status: 404});
    const route = m[2] || '';
    const method = req.method;
    if (m[1] === 'vault-owner/vault') assert.equal(req.headers.get('Authorization'), 'Bearer vault-test-pat-0123456789abcdef', 'Vault repo must be accessed with dedicated vault PAT, never workbench session token');
    const body = init.body ? JSON.parse(init.body) : null;
    const {st} = repoRec;

    if (method === 'GET') {
      if (route === '') return Response.json({id: repoRec.id, private: repoRec.private, full_name: repoRec.fullName, archived: repoRec.archived});
      if (route.startsWith('/git/ref/heads/')) {
        const br = route.slice('/git/ref/heads/'.length);
        return br === repoRec.branch ? Response.json({object: {sha: st.head}}) : Response.json({}, {status: 404});
      }
      if (route.startsWith('/git/commits/')) {
        const sha = route.slice('/git/commits/'.length);
        const c = st.commits.get(sha);
        return c ? Response.json({sha, tree: {sha: c.treeSha}}) : Response.json({}, {status: 404});
      }
      if (route.startsWith('/git/trees/')) {
        assert.ok(!u.searchParams.has('recursive'), 'Never use recursive trees');
        const tref = decodeURIComponent(route.slice('/git/trees/'.length));
        if (tref === repoRec.branch) return Response.json(buildTreeJson(repoRec, st.head, '', st.commits.get(st.head).files));
        const cRoot = st.commits.get(tref);
        if (cRoot) return Response.json(buildTreeJson(repoRec, cRoot.sha, '', cRoot.files));
        const info = st.trees.get(tref);
        return info ? Response.json(buildTreeJson(repoRec, info.commitSha || tref, info.dirPath, info.files)) : Response.json({}, {status: 404});
      }
      if (route.startsWith('/git/blobs/')) {
        const sha = route.slice('/git/blobs/'.length);
        if (!st.blobs.has(sha)) return Response.json({}, {status: 404});
        const txt = st.blobs.get(sha);
        return Response.json({sha, encoding: 'base64', size: Buffer.byteLength(txt), content: Buffer.from(txt).toString('base64')});
      }
      if (route.startsWith('/contents/')) {
        const path = decodeURIComponent(route.slice('/contents/'.length));
        const ref = u.searchParams.get('ref');
        const commitSha = ref === repoRec.branch ? st.head : ref;
        const c = st.commits.get(commitSha);
        if (!c || !(path in c.files)) return new Response('missing', {status: 404});
        return new Response(c.files[path]);
      }
    }

    if (method === 'POST' && route === '/git/trees') {
      const base = st.trees.get(body.base_tree);
      const nextFiles = {...base.files};
      for (const item of body.tree) nextFiles[item.path] = item.content;
      const tsha = sha1('stree:' + repoRec.fullName + ':' + (++st.counter) + ':' + st.head);
      st.trees.set(tsha, {commitSha: st.head, dirPath: '', files: nextFiles});
      return Response.json({sha: tsha});
    }
    if (method === 'POST' && route === '/git/commits') {
      const t = st.trees.get(body.tree);
      const sha = sha1('commit:' + repoRec.fullName + ':' + (++st.counter) + ':' + body.parents[0]);
      st.commits.set(sha, {sha, files: {...t.files}, treeSha: body.tree, parents: body.parents});
      st.trees.set(t, {...t}); // keep
      // Ensure commit treeSha root resolves via commits lookup above.
      st.commits.get(sha).treeSha = body.tree;
      return Response.json({sha});
    }
    if (method === 'PATCH' && route.startsWith('/git/refs/heads/')) {
      assert.equal(body.force, false, 'force must be false');
      const c = st.commits.get(body.sha);
      if (!c || c.parents[0] !== st.head) return Response.json({}, {status: 422});
      st.head = body.sha;
      return Response.json({object: {sha: body.sha}});
    }
    if (method === 'PUT' && route.startsWith('/contents/')) {
      const path = decodeURIComponent(route.slice('/contents/'.length));
      assert.equal(body.sha, undefined, 'create-only Contents PUT must not pass sha');
      assert.equal(body.branch, repoRec.branch);
      const headFiles = st.commits.get(st.head).files;
      if (path in headFiles) return Response.json({message: 'sha required for existing file'}, {status: 422});
      const text = Buffer.from(body.content, 'base64').toString('utf8');
      const nextFiles = {...headFiles, [path]: text};
      const cSha = sha1('contents-commit:' + repoRec.fullName + ':' + (++st.counter) + ':' + st.head);
      const tSha = sha1('contents-tree:' + cSha);
      st.trees.set(tSha, {commitSha: cSha, dirPath: '', files: nextFiles});
      st.commits.set(cSha, {sha: cSha, files: nextFiles, treeSha: tSha, parents: [st.head]});
      st.head = cSha;
      return Response.json({commit: {sha: cSha}, content: {path}}, {status: 201});
    }
    throw new Error('Unexpected GitHub ' + method + ' ' + route);
  }

  let zCounter = 0;
  async function zoteroFetch(resource, init = {}) {
    const u = new URL(resource);
    assert.equal(u.protocol, 'https:');
    assert.ok(!u.toString().includes('zotero-secret-key'), 'API key never in URL');
    zoteroCalls.push({url: u.toString(), method: init.method || 'GET', headers: init.headers, body: init.body});
    const key = init.headers?.['Zotero-API-Key'];
    if (key !== 'zotero-secret-key-123456') return Response.json({message: 'unauthorized'}, {status: 403});
    assert.match(u.pathname, /^\/users\/12345\//, 'Only configured Zotero user');
    if (u.pathname.endsWith('/collections') && (init.method || 'GET') === 'GET') {
      return Response.json([{key: 'COLL0001', data: {name: '研究论文'}}, {key: 'COLL0002', data: {name: '待读'}}]);
    }
    if (u.pathname.endsWith('/items') && (init.method || 'GET') === 'GET') {
      return Response.json(zItems);
    }
    if (u.pathname.endsWith('/items') && init.method === 'POST') {
      const arr = JSON.parse(init.body);
      const added = [];
      for (const item of arr) {
        zCounter++;
        const key = zCounter === 1 ? 'NEWKEY01' : 'NEWKEY0' + zCounter;
        const rec = {key, data: {...item, key}};
        zItems.push(rec);
        added.push(rec);
      }
      const successful = {};
      added.forEach((r, i) => { successful[String(i)] = {key: r.key}; });
      return Response.json({successful, failed: {}, unchanged: {}});
    }
    throw new Error('Unexpected Zotero call ' + init.method + ' ' + resource);
  }

  function fakeVault() {
    const apiTokens = new Map(), agentTokens = new Map(), secrets = new Map();
    return {
      async readApp() { return {clientId: 'Iv1.fake'}; },
      async readSession() { return 'gh-user-oauth-token'; },
      async createApiToken(id, meta, expires) { apiTokens.set(id, {meta, expires}); },
      async readApiToken(id) { const r = apiTokens.get(id); return r && r.expires > Date.now() ? r.meta : null; },
      async dropApiToken(id) { apiTokens.delete(id); },
      async listApiTokens() { return []; },
      async createAgentToken(id, meta, expires) { agentTokens.set(id, {meta, expires}); },
      async readAgentToken(id) { const r = agentTokens.get(id); return r && r.expires > Date.now() ? r.meta : null; },
      async dropAgentToken(id) { agentTokens.delete(id); },
      async listAgentTokens() {
        return [...agentTokens.entries()].filter(([, v]) => v.expires > Date.now()).map(([id, v]) => ({id, agent: v.meta.agent, createdAt: v.meta.createdAt, expires: v.expires}));
      },
      async saveVaultSecret(name, value) { secrets.set(name, structuredClone(value)); },
      async readVaultSecret(name) { return secrets.get(name) || null; },
      async dropVaultSecret(name) { secrets.delete(name); },
    };
  }

  const vault = fakeVault();
  const env = {...fixtureVars, VAULT: {getByName: () => vault}};
  const worker = makeWorker(githubFetch, zoteroFetch);
  const send = (init = {}, path = '/api/v1/inbox', asCookie = true) => {
    const headers = new Headers(init.headers);
    if (asCookie) headers.set('cookie', cookie);
    return worker.fetch(new Request(origin + path, {...init, headers}), env);
  };
  return {
    send, vault, repos, zoteroCalls, zItems,
    headSha: () => repos.get(fixtureVars.DATA_REPO).st.head,
    fileAtHead: p => repos.get(fixtureVars.DATA_REPO).st.commits.get(repos.get(fixtureVars.DATA_REPO).st.head).files[p] ?? null,
    vaultFiles: () => repos.get('vault-owner/vault').st.commits.get(repos.get('vault-owner/vault').st.head).files,
  };
}

function reportFixture(date, task, items, source) {
  return {date, task, ...(source ? {source} : {}), items};
}

test('HTTP feedback ledger, reason tags and cross-day canonical URL deduplication work together', async () => {
  const rec = {id: 'REC-1', kind: 'paper', title: '已收录的论文', topic: '推理', body: '全文', url: 'https://arxiv.org/abs/2601.01234v1', starred: false, links: [], updatedAt: '2026-12-24T01:00:00Z'};
  const r1 = reportFixture('2026-12-25', 'agent-alpha', [
    {category: '论文', topic: '推理', title: '同一篇 arXiv PDF 换了个链接形式', url: 'https://arxiv.org/pdf/2601.01234v3.pdf?utm_source=twitter', body: '别人又推了一遍'},
    {category: '博客', topic: '阅读', title: '博客源 A', url: 'https://www.example.com/post?utm_campaign=a', body: '正文'},
  ]);
  const r2 = reportFixture('2026-12-26', 'agent-beta', [
    {category: '博客', topic: '阅读', title: '换个 Agent 换个日期重推同一博客', url: 'https://example.com/post', body: '换措辞重推'},
  ]);
  const w = makeWorld({dataEntries: [rec], inboxReports: [r1, r2]});
  const [idDup, idBlog] = await Promise.all(r1.items.map(x => candidateId(r1, x)));
  const idNext = await candidateId(r2, r2.items[0]);

  // Pending feed already excludes URL duplicate of accepted record.
  const pend = await (await w.send({}, '/api/v1/inbox?status=pending&limit=20')).json();
  assert.ok(!pend.items.some(x => x.id === idDup), 'URL duplicate of accepted record hidden from pending');
  const all = await (await w.send({}, '/api/v1/inbox?status=all&date=2026-12-25&task=agent-alpha')).json();
  const dupItem = all.items.find(x => x.id === idDup);
  assert.equal(dupItem.status, 'accepted');
  assert.equal(dupItem.recordId, 'REC-1');

  // Try to accept duplicate URL -> refuses to create duplicate formal record.
  const accDup = await (await w.send({
    method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha: w.headSha(), id: idDup, action: 'accept', kind: 'paper'}),
  }, '/api/v1/inbox/decisions')).json();
  assert.equal(accDup.status, 'accepted');
  assert.equal(accDup.recordId, 'REC-1');
  assert.equal(Object.keys(JSON.parse(w.fileAtHead('data/desk.json')).entries).length, 1);

  // Dismiss blog A with reason tag -> feedback.json persisted and UI candidate carries reason.
  const dis = await w.send({
    method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha: w.headSha(), id: idBlog, action: 'dismiss', reason: '不相关'}),
  }, '/api/v1/inbox/decisions');
  assert.equal(dis.status, 200);
  const fbLedger = parseFeedback(w.fileAtHead(FEEDBACK_PATH));
  assert.equal(fbLedger.items.length, 1);
  assert.equal(fbLedger.items[0].reason, '不相关');

  // Tomorrow another agent submits www-stripped no-utm URL -> automatically dismissed with same reason, not in pending!
  const nextPend = await (await w.send({}, '/api/v1/inbox?status=pending&date=2026-12-26')).json();
  assert.ok(!nextPend.items.some(x => x.id === idNext), 'Previously dismissed URL re-submitted by another agent is filtered out');
  const nextAll = await (await w.send({}, '/api/v1/inbox?status=all&date=2026-12-26')).json();
  const nextItem = nextAll.items.find(x => x.id === idNext);
  assert.equal(nextItem.status, 'dismissed');
  assert.equal(nextItem.reason, '不相关');

  // Optional reason update on already-dismissed item updates feedback.json without new record.
  const tagUpd = await w.send({
    method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha: w.headSha(), id: idBlog, action: 'dismiss', reason: '已看过'}),
  }, '/api/v1/inbox/decisions');
  assert.equal(tagUpd.status, 200);
  assert.equal(parseFeedback(w.fileAtHead(FEEDBACK_PATH)).items.length, 1);
  assert.equal(parseFeedback(w.fileAtHead(FEEDBACK_PATH)).items[0].reason, '已看过');

  // Restore lifts source-level negative feedback too.
  const res = await w.send({
    method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({sha: w.headSha(), id: idBlog, action: 'restore'}),
  }, '/api/v1/inbox/decisions');
  assert.equal(res.status, 200);
  const afterRestore = await (await w.send({}, '/api/v1/inbox?status=pending&date=2026-12-26')).json();
  assert.ok(afterRestore.items.some(x => x.id === idNext));
  assert.equal(parseFeedback(w.fileAtHead(FEEDBACK_PATH)).items.length, 0);
});

test('Scoped Agent HTTP API: token mint/revoke, multi-batch submit with forced source, least-privilege boundaries', async () => {
  const q = {id: 'Q-1', kind: 'question', title: '已有研究问题', topic: '推理', body: 'b', url: '', starred: false, links: [], updatedAt: '2026-12-25T00:00:00Z'};
  const w = makeWorld({dataEntries: [q]});

  // Mint Agent token from browser session (agent slug 'kimi').
  const mint = await w.send({
    method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({agent: 'kimi', days: 30}),
  }, '/api/v1/agent-tokens');
  assert.equal(mint.status, 201);
  const ag = await mint.json();
  const ah = {'Authorization': 'Bearer ' + ag.token};

  // Agent can read interests, records, inbox, feedback via HTTP.
  assert.equal((await w.send({headers: ah}, '/api/agent/v1/interests', false)).status, 200);
  assert.equal((await w.send({headers: ah}, '/api/agent/v1/records', false)).status, 200);
  assert.equal((await w.send({headers: ah}, '/api/agent/v1/inbox?status=all', false)).status, 200);
  assert.equal((await w.send({headers: ah}, '/api/agent/v1/feedback', false)).status, 200);

  // Agent submits two batches same day using one token; source forced to 'kimi' even if spoofed.
  for (const batch of ['b1', 'b2']) {
    const res = await w.send({
      method: 'POST', headers: {...ah, 'Content-Type': 'application/json'},
      body: JSON.stringify({
        date: '2026-12-25', task: 'agent-kimi', batch, source: 'spoofed-source',
        items: [{category: '论文', topic: '推理', title: '批次' + batch, url: 'https://example.org/' + batch, body: '正文', about: 'Q-1'}],
      }),
    }, '/api/agent/v1/submissions', false);
    assert.equal(res.status, 201, await res.clone().text());
    const body = await res.json();
    assert.equal(body.status, 'created');
    const stored = JSON.parse(w.fileAtHead(body.path));
    assert.equal(stored.source, 'kimi', 'Agent token forces source to bound agent identity');
    assert.equal(stored.task, 'agent-kimi-' + batch);
  }

  // Retry identical submission returns 200 unchanged; different content on same key returns 409.
  const retryBody = {
    date: '2026-12-25', task: 'agent-kimi', batch: 'b1',
    items: [{category: '论文', topic: '推理', title: '批次b1', url: 'https://example.org/b1', body: '正文', about: 'Q-1'}],
  };
  const retryRes = await w.send({method: 'POST', headers: {...ah, 'Content-Type': 'application/json'}, body: JSON.stringify(retryBody)}, '/api/agent/v1/submissions', false);
  assert.equal(retryRes.status, 200);
  assert.equal((await retryRes.json()).status, 'unchanged');
  const conflictRes = await w.send({method: 'POST', headers: {...ah, 'Content-Type': 'application/json'}, body: JSON.stringify({...retryBody, items: [{...retryBody.items[0], body: '改了'}]})}, '/api/agent/v1/submissions', false);
  assert.equal(conflictRes.status, 409);

  // Dedup check endpoint works with agent token.
  const chk = await w.send({method: 'POST', headers: {...ah, 'Content-Type': 'application/json'}, body: JSON.stringify({urls: ['https://example.org/b1', 'https://example.org/brand-new']})}, '/api/agent/v1/check', false);
  assert.equal(chk.status, 200);
  const chkJson = await chk.json();
  assert.equal(chkJson.results[0].status, 'inbox');
  assert.equal(chkJson.results[1].status, 'new');

  // Agent token can NEVER access human /api/v1, integrations, or token minting, and NEVER write formal records.
  const recordsBefore = w.fileAtHead('data/desk.json');
  for (const [method, p, body] of [
    ['POST', '/api/v1/inbox/decisions', {sha: w.headSha(), id: 'X', action: 'accept'}],
    ['PUT', '/api/v1/records', {sha: w.headSha(), entry: {}}],
    ['POST', '/api/v1/agent-tokens', {agent: 'evil'}],
    ['GET', '/api/v1/integrations/status', undefined],
    ['POST', '/api/v1/tokens', {label: 'x'}],
    ['GET', '/api/desk', undefined],
  ]) {
    const r = await w.send({method, headers: {...ah, 'Content-Type': 'application/json', Origin: origin}, ...(body ? {body: JSON.stringify(body)} : {})}, p, false);
    assert.equal(r.status, 403, `${method} ${p} with agent token must be 403`);
  }
  assert.equal(w.fileAtHead('data/desk.json'), recordsBefore);

  // Reserved daily task rejected by submissions endpoint.
  assert.equal((await w.send({method: 'POST', headers: {...ah, 'Content-Type': 'application/json'}, body: JSON.stringify({date: '2026-12-25', task: 'daily', items: [{category: '论文', topic: 't', title: 'x', url: '', body: 'y'}]})}, '/api/agent/v1/submissions', false)).status, 400);

  // Human bearer token cannot mint agent tokens either.
  const hMint = await w.send({method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({label: 'owner'})}, '/api/v1/tokens');
  const humanTok = (await hMint.json()).token;
  assert.equal((await w.send({method: 'POST', headers: {'Authorization': 'Bearer ' + humanTok, 'Content-Type': 'application/json'}, body: JSON.stringify({agent: 'x'})}, '/api/v1/agent-tokens', false)).status, 403);

  // Revoke agent token via cookie -> subsequent calls return 401.
  assert.equal((await w.send({method: 'DELETE', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({id: ag.id})}, '/api/v1/agent-tokens')).status, 200);
  assert.equal((await w.send({headers: ah}, '/api/agent/v1/interests', false)).status, 401);
});

test('Zotero integration verifies credentials, never exposes API key, dedupes pushes and blocks token access', async () => {
  const p = {id: 'P-10', kind: 'paper', title: 'A Dedup Paper', topic: '推理', body: '推荐摘要正文', url: 'https://doi.org/10.1234/test-dedup', starred: false, links: [], updatedAt: '2026-12-25T00:00:00Z'};
  const w = makeWorld({dataEntries: [p]});

  // Bad credentials rejected before saving secret; status stays unconfigured.
  const bad = await w.send({method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({userId: '12345', apiKey: 'wrong-key-1234567890'})}, '/api/v1/integrations/zotero/config');
  assert.equal(bad.status, 400);
  assert.equal((await (await w.send({}, '/api/v1/integrations/status')).json()).zotero.configured, false);

  const ok = await w.send({
    method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({userId: '12345', apiKey: 'zotero-secret-key-123456', collectionKey: 'COLL0001', autoPush: true}),
  }, '/api/v1/integrations/zotero/config');
  assert.equal(ok.status, 200);

  const statusRes = await w.send({}, '/api/v1/integrations/status');
  const statusText = JSON.stringify(await statusRes.json());
  assert.ok(statusText.includes('"configured":true'));
  assert.ok(!statusText.includes('zotero-secret-key-123456'), 'Status API must never return API key');
  assert.ok(!(w.fileAtHead(INTEGRATIONS_PATH) || '').includes('zotero-secret-key-123456'), 'API key never stored in Git repo');

  const colls = await (await w.send({}, '/api/v1/integrations/zotero/collections')).json();
  assert.equal(colls.collections[0].name, '研究论文');

  // First push creates Zotero item; second push finds existing item by DOI and does not duplicate.
  const r1 = await w.send({method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({recordId: 'P-10'})}, '/api/v1/integrations/zotero/push');
  assert.equal(r1.status, 200, await r1.clone().text());
  const j1 = await r1.json();
  assert.equal(j1.status, 'created');
  assert.equal(j1.key, 'NEWKEY01');
  assert.equal(j1.link, 'zotero://select/library/items/NEWKEY01');
  assert.equal(w.zItems.length, 1);
  assert.deepEqual(w.zItems[0].data.collections, ['COLL0001']);

  const r2 = await w.send({method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({recordId: 'P-10'})}, '/api/v1/integrations/zotero/push');
  const j2 = await r2.json();
  assert.equal(j2.status, 'exists');
  assert.equal(j2.key, 'NEWKEY01');
  assert.equal(w.zItems.length, 1, 'Second push must not create duplicate Zotero item');

  // Bearer token or agent token cannot access integration config or push routes.
  const hMint = await w.send({method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({label: 'owner'})}, '/api/v1/tokens');
  const humanTok = (await hMint.json()).token;
  assert.equal((await w.send({method: 'POST', headers: {'Authorization': 'Bearer ' + humanTok, 'Content-Type': 'application/json'}, body: JSON.stringify({recordId: 'P-10'})}, '/api/v1/integrations/zotero/push', false)).status, 403);
});

test('Obsidian Git vault push validates private repo ID and never overwrites user notes, updates own notes in place', async () => {
  const q = {id: 'Q-1', kind: 'question', title: '阅读顺序研究', topic: '阅读', body: 'b', url: '', starred: false, links: [], updatedAt: '2026-12-24T00:00:00Z'};
  const n1 = {id: 'NOTE-A', kind: 'note', title: '用户同名笔记', topic: '阅读', body: '研笺生成的正文 v1', url: '', starred: false, links: ['Q-1'], updatedAt: '2026-12-25T00:00:00Z'};
  const w = makeWorld({
    dataEntries: [q, n1],
    vaultFiles: {'Yanjian/用户同名笔记.md': '# 这是用户自己手写的重要笔记，绝不能被覆盖\n'},
  });

  // Wrong repo ID rejected (real GitHub meta verified via API).
  const badCfg = await w.send({method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({repo: 'vault-owner/vault', repoId: '999999', branch: 'main', dir: 'Yanjian', vault: 'MyVault', token: 'vault-test-pat-0123456789abcdef'})}, '/api/v1/integrations/obsidian/config');
  assert.equal(badCfg.status, 400);

  // Public vault repo rejected.
  const pubWorld = makeWorld({dataEntries: [{...n1, links: []}], vaultPrivate: false});
  assert.equal((await pubWorld.send({method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({repo: 'vault-owner/vault', repoId: '777777', branch: 'main', dir: 'Yanjian', vault: 'MyVault', token: 'vault-test-pat-0123456789abcdef'})}, '/api/v1/integrations/obsidian/config')).status, 400);

  const cfg = await w.send({method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({repo: 'vault-owner/vault', repoId: '777777', branch: 'main', dir: 'Yanjian', vault: 'MyVault', token: 'vault-test-pat-0123456789abcdef'})}, '/api/v1/integrations/obsidian/config');
  assert.equal(cfg.status, 200, await cfg.clone().text());

  // Push note -> collision with user's non-Yanjian note forces alternate path, user's note untouched.
  const push1 = await w.send({method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({recordId: 'NOTE-A'})}, '/api/v1/integrations/obsidian/push');
  assert.equal(push1.status, 200, await push1.clone().text());
  const j1 = await push1.json();
  assert.notEqual(j1.path, 'Yanjian/用户同名笔记.md');
  assert.ok(j1.deepLink.startsWith('obsidian://open?vault=MyVault&file='));
  const vf = w.vaultFiles();
  assert.equal(vf['Yanjian/用户同名笔记.md'], '# 这是用户自己手写的重要笔记，绝不能被覆盖\n', 'User note content must remain byte-identical');
  const noteText = vf[j1.path];
  assert.ok(noteText.includes('yanjian_id: "NOTE-A"'));
  assert.ok(noteText.includes('[[阅读顺序研究]]'));
  const statusNoLeak = JSON.stringify(await (await w.send({}, '/api/v1/integrations/status')).json());
  assert.ok(!statusNoLeak.includes('vault-test-pat-0123456789abcdef'), 'Obsidian PAT never returned by status API');
  assert.ok(!(w.fileAtHead(INTEGRATIONS_PATH) || '').includes('vault-test-pat-0123456789abcdef'), 'Obsidian PAT never stored in Git repo');

  // Push again without content change -> unchanged, no extra file paths created.
  const pathsBefore = Object.keys(w.vaultFiles()).sort();
  const push2 = await (await w.send({method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify({recordId: 'NOTE-A'})}, '/api/v1/integrations/obsidian/push')).json();
  assert.equal(push2.status, 'unchanged');
  assert.equal(push2.path, j1.path);
  assert.deepEqual(Object.keys(w.vaultFiles()).sort(), pathsBefore);
});
