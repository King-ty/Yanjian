import { buildLibraryIndex } from '../../lib/domain/index-format.ts';
import {
  formatRecord,
  recordPath,
  indexText,
  viewOf,
} from '../../lib/domain/records.ts';
import { projectFeed } from '../../lib/domain/projection.ts';
import { indexQuestionRelations } from '../../lib/domain/question-relations.ts';
import { reportLocation } from '../../lib/domain/reports.ts';
import { queryRelations } from '../../lib/domain/relation-query.ts';
import { gitBlobSha } from '../../lib/sync/git-sha.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { questionFixture } from '../helpers/question-fixture.mjs';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { handleGateway } from '../../gateway/worker.ts';
import { randomBase64Url, sha256Base64Url } from '../../lib/utils/encoding.ts';
import { invoke, tools } from '../../agents/service.mjs';
import { candidateId } from '../../lib/domain/reports.ts';

async function fixture(n = 0, sample = undefined) {
  const { files, first, second, third } = sample ?? (await questionFixture());
  for (let i = 0; i < n; i++) {
    const task = 'agent-unrelated-' + i;
    files['inbox/2024/09/02/' + task + '.json'] = JSON.stringify({
      date: '2024-09-02',
      task,
      items: [],
    });
  }
  const repo = createFakeGitHub({
    ownerRepo: 'reader/research',
    repoId: 1729,
    initialFiles: files,
  });
  const transport = createGitHubTransport({
    ownerRepo: repo.ownerRepo,
    token: 'synthetic',
    fetchImpl: repo.fetch,
  });
  const store = createMemoryLocalStore();
  const engine = new SyncEngine({
    store,
    getTransport: () => transport,
  });
  await engine.sync();
  const token = randomBase64Url(32),
    key = 'agt:' + (await sha256Base64Url(token));
  const env = {
    DATA_REPO: repo.ownerRepo,
    DATA_REPO_ID: '1729',
    GITHUB_VAULT_TOKEN: 'synthetic',
    OWNER_ID: '12345',
    AGT_KV: {
      async get(k) {
        return k === key ? { agent: 'cedar', createdAt: 1, expiresAt: 0 } : null;
      },
    },
  };
  const gateway = {
    YANJIAN_GATEWAY_URL: 'https://gateway.example.org',
    YANJIAN_AGENT_TOKEN: token,
  };
  const direct = {
    YANJIAN_REPO: repo.ownerRepo,
    YANJIAN_REPO_ID: '1729',
    YANJIAN_GITHUB_TOKEN: 'synthetic',
  };
  const fetcher = (url, init) => handleGateway(new Request(url, init), env, repo.fetch);
  const call = (input, kind = 'gateway') =>
    kind === 'gateway'
      ? invoke('relations', input, gateway, fetcher)
      : invoke('relations', input, direct, repo.fetch);
  const human = async () => {
    const feed = await projectFeed(store.getSnapshot().state);
    return indexQuestionRelations(feed.records, feed.items)('Q');
  };
  return { repo, engine, human, first, second, third, call, env, fetcher, token };
}

test('question lookup returns only explicit links, nested discussion and review outcomes, with separate source reads', async () => {
  const { repo, call, first, second, third } = await fixture(1001);
  const reportBlobs = new Set(
    await Promise.all(
      Object.entries(repo.filesAtHead())
        .filter(([p]) => p.startsWith('inbox/'))
        .map(([, t]) => gitBlobSha(t)),
    ),
  );
  for (const kind of ['gateway', 'direct']) {
    repo.requestLog.length = 0;
    const page = await call({ id: 'Q' }, kind);
    const reportReads = repo.requestLog.filter(
      (r) =>
        r.url.includes('/contents/inbox/') ||
        (r.url.includes('/git/blobs/') && reportBlobs.has(r.url.split('/').at(-1))),
    ).length;
    console.log(
      kind,
      '1,005 reports',
      repo.requestLog.length,
      'GETs,',
      reportReads,
      'report reads',
    );
    assert.equal(reportReads, 3);
    assert.equal(page.question.id, 'Q');
    assert.deepEqual(
      page.linked.map((x) => x.id),
      ['I', 'N', 'P'],
    );
    assert.deepEqual(
      page.discussion.map((d) => [d.id, d.about, d.depth, d.status]),
      [
        [first, 'Q', 1, 'accepted'],
        [second, first, 2, 'dismissed'],
        [third, second, 3, 'pending'],
      ],
    );
    assert.equal(page.discussion[1].reason, 'Sample too small');
    assert.equal(page.discussion[2].source, 'cloud');
    assert.ok(!JSON.stringify(page).includes('"body"'));
    assert.ok(
      repo.requestLog.length < 32,
      kind + ' requests ' + repo.requestLog.length,
    );
    assert.ok(repo.requestLog.every((r) => r.method === 'GET'));
    assert.equal(page.next, null);
    const full = await call({ id: 'Q', candidate: second }, kind);
    assert.equal(full.discussion[0].body, 'Small pilot, no replication.');
    assert.equal(full.discussion.length, 1);
    const firstPage = await call({ id: 'Q', limit: 2 }, kind);
    assert.equal(firstPage.next, 2);
    const lastPage = await call({ id: 'Q', offset: firstPage.next, limit: 2 }, kind);
    assert.equal(lastPage.next, null);
    assert.equal(lastPage.discussion[0].id, third);
    assert.equal(lastPage.linked[0].id, 'P');
  }
});

test('large date-path moves and rollbacks keep the discussion index usable on all readers', async (t) => {
  const { repo, call, engine, first } = await fixture(51);
  const original = repo.filesAtHead();
  const edits = {};
  for (const [path, raw] of Object.entries(original)) {
    const loc = reportLocation(path);
    if (!loc) continue;
    edits[path] = null;
    edits[path === loc.legacy ? loc.dated : loc.legacy] = raw;
  }
  await repo.externalCommit(edits);
  const root = await mkdtemp(join(tmpdir(), 'yanjian-path-move-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [p, raw] of Object.entries(repo.filesAtHead())) {
    const dest = join(root, p);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, raw);
  }
  const local = () => invoke('relations', { id: 'Q' }, { YANJIAN_DIR: root });
  const page = await local();
  assert.equal(page.discussionTotal, 3);
  const row = page.discussion.find((d) => d.id === first);
  assert.ok(edits[row.path]);
  for (const kind of ['direct', 'gateway']) {
    repo.requestLog.length = 0;
    const { sha, ...reading } = await call({ id: 'Q' }, kind);
    if (sha) assert.equal(sha, repo.head());
    assert.deepEqual(reading, page);
    assert.ok(repo.requestLog.length < 32);
  }
  await writeFile(join(root, row.path), edits[row.path] + ' ');
  await assert.rejects(local(), /index incomplete/);

  // An actual content change at a new path still consumes delta budget.
  const update = JSON.parse(edits[row.path]);
  update.items[0].title = 'Revised reply';
  await repo.externalCommit({ [row.path]: JSON.stringify(update) });
  for (const kind of ['direct', 'gateway']) {
    const revised = await call({ id: 'Q' }, kind);
    assert.ok(revised.discussion.some((d) => d.title === 'Revised reply'));
  }
  await repo.externalCommit({ [row.path]: edits[row.path] });
  await engine.sync();
  await repo.externalCommit(Object.fromEntries(Object.keys(edits).map((p) => [p, original[p] ?? null])));
  assert.equal((await call({ id: 'Q' })).discussionTotal, 3);
});

test('CLI and MCP read relations offline from a checkout with identical responses', async (t) => {
  const { repo, second, human, call } = await fixture();
  const root = await mkdtemp(join(tmpdir(), 'yanjian-relations-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [p, raw] of Object.entries(repo.filesAtHead())) {
    const target = join(root, p);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, raw);
  }
  const env = { YANJIAN_DIR: root };
  const program = (name) =>
    fileURLToPath(new URL('../../agents/' + name + '.mjs', import.meta.url));
  const tool = tools(env).find((x) => x.name === 'yanjian_relations');
  assert.equal(tool.annotations.readOnlyHint, true);
  const page = await invoke('relations', { id: 'Q' }, env);
  const visible = await human();
  const view = (r) => [
    r.id,
    r.about,
    r.depth,
    r.cycle,
    r.missing,
    r.title,
    r.status,
    r.reason,
    r.source,
  ];
  for (const source of [
    page,
    await call({ id: 'Q' }),
    await call({ id: 'Q' }, 'direct'),
  ]) {
    assert.deepEqual(
      source.linked.map((r) => r.id),
      visible.linked.map((r) => r.id),
    );
    assert.deepEqual(
      source.discussion.map(view),
      visible.discussion.map(({ item, ...edge }) => view({ ...item, ...edge })),
    );
  }
  const cli = spawnSync(process.execPath, [program('cli'), 'relations', 'Q'], {
    env,
    encoding: 'utf8',
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout), page);
  const mcp = spawnSync(process.execPath, [program('mcp')], {
    input:
      JSON.stringify({
        jsonrpc: '2.0',
        id: 0,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      }) +
      '\n' +
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: tool.name, arguments: { id: 'Q' } },
      }) +
      '\n',
    env,
    encoding: 'utf8',
  });
  assert.equal(mcp.status, 0);
  assert.deepEqual(
    JSON.parse(JSON.parse(mcp.stdout.trim().split('\n').at(-1)).result.content[0].text),
    page,
  );
  const selected = spawnSync(
    process.execPath,
    [program('cli'), 'relations', 'Q', '--candidate=' + second],
    { env, encoding: 'utf8' },
  );
  assert.equal(
    JSON.parse(selected.stdout).discussion[0].body,
    'Small pilot, no replication.',
  );
});

test('backdated submissions, current aliases, restored decisions, legacy paths and deletion are visible before republishing', async () => {
  const { repo, engine, call, second, third } = await fixture(105);
  const alias = 'AUTO-2026-01-04-agent-cloud-1';
  const originalPath = 'inbox/2026/01/02/agent-ocean.json';
  const old = 'inbox/2026-01-02-agent-ocean.json';
  const date = '2025-11-29',
    task = 'agent-recheck';
  const item = {
    title: 'Independent replay',
    body: 'Complete late reply.',
    topic: 'Verification',
    url: '',
    category: '研究',
    about: alias,
  };
  const late = { date, task, items: [item] };
  const id = await candidateId(late, item);
  const latePath = 'inbox/' + date + '-' + task + '.json';
  const live = repo.readFileAtHead(originalPath);
  await repo.externalCommit({
    [latePath]: JSON.stringify(late),
    [old]: live,
    'data/aliases.json': JSON.stringify({ [third]: alias }),
    'data/decisions/2026-01.json': JSON.stringify({ version: 1, items: {} }),
    'data/feedback.json': JSON.stringify({ version: 1, items: [] }),
  });
  const head = repo.head();
  for (const kind of ['direct', 'gateway']) {
    repo.requestLog.length = 0;
    const page = await call({ id: 'Q' }, kind);
    assert.deepEqual(page.discussion.map((c) => c.id).slice(-3), [second, alias, id]);
    assert.equal(page.discussion[1].status, 'pending');
    assert.equal(page.discussion[1].reason, '');
    assert.equal(page.discussion[1].path, originalPath);
    assert.equal(page.discussion[3].depth, 4);
    assert.ok(repo.requestLog.length < 38);
    assert.ok(!repo.requestLog.some((r) => r.url.includes('agent-unrelated')));
    if (kind === 'gateway') {
      assert.equal(page.sha, head);
      assert.ok(
        repo.requestLog
          .filter((r) => r.url.includes('/contents/'))
          .every((r) => new URL(r.url).searchParams.get('ref') === head),
      );
    }
    const full = await call({ id: 'Q', candidate: id }, kind);
    assert.equal(full.discussion[0].body, item.body);
  }
  await repo.externalCommit({ [originalPath]: null });
  assert.equal((await call({ id: 'Q' })).discussion[1].path, old);
  await engine.sync();
  await repo.externalCommit({ [old]: null });
  assert.equal((await call({ id: 'Q' })).discussionTotal, 1);
  await assert.rejects(call({ id: 'Q', candidate: id }), /not found in this question/);
});

test('reject invalid, unbound or corrupt input, never report an incomplete thread as empty', async () => {
  const { repo, env, token, fetcher, call } = await fixture();
  const request = (params, auth = token, method = 'GET') =>
    fetcher('https://gateway.example.org/api/agent/v1/relations?' + params, {
      method,
      headers: { Authorization: 'Bearer ' + auth },
    });
  assert.equal((await request('id=Q', 'bad')).status, 401);
  assert.equal((await request('id=Q', token, 'POST')).status, 404);
  for (const q of [
    '',
    'id=../Q',
    'id=Q&id=P',
    'id=Q&offset=-1',
    'id=Q&limit=0',
    'id=Q&limit=13',
    'id=Q&extra=1',
    'id=Q&candidate=missing&offset=1',
  ]) {
    assert.equal((await request(q)).status, 400, q);
  }
  for (const data of [
    { id: 'Q', limit: 1.5 },
    { id: 'Q', offset: -1 },
    { id: 'Q', candidate: '../other' },
    { id: 'P' },
    { id: 'missing' },
  ]) {
    await assert.rejects(call(data));
    await assert.rejects(call(data, 'direct'));
  }
  assert.equal((await request('id=P')).status, 404);
  const good = await request('id=Q');
  assert.equal(good.status, 200);
  assert.match(good.headers.get('cache-control'), /no-store/);
  env.DATA_REPO_ID = '1730';
  assert.equal((await request('id=Q')).status, 403);
  env.DATA_REPO_ID = '1729';
  const catalog = repo.readFileAtHead('data/discussions.json');
  await repo.externalCommit({ 'data/discussions.json': 'bad' });
  assert.equal((await request('id=Q')).status, 409);
  await repo.externalCommit({
    'data/discussions.json': catalog,
    'inbox/2025/12/30/agent-cedar.json': '{}',
  });
  assert.equal((await request('id=Q')).status, 409);
  await repo.externalCommit({
    'inbox/2025/12/30/agent-cedar.json': null,
    'data/aliases.json': JSON.stringify({
      [(await questionFixture()).first]: 'malformed',
    }),
  });
  assert.equal((await request('id=Q')).status, 409);
});

test('bound old unindexed libraries, verify changed history and use sharded record previews once without fetching Markdown', async () => {
  const { files, entries, first } = await questionFixture();
  for (const [path, content] of await buildLibraryIndex(
    viewOf({ version: 1, entries }),
    true,
  ))
    files[path] = content;
  const inventory = new Map(
    await Promise.all(
      Object.keys(files).map(async (p) => [p, await gitBlobSha(files[p])]),
    ),
  );
  const calls = [];
  const reader = {
    read: async (p) => {
      calls.push(p);
      return files[p] ?? null;
    },
    list: async () => inventory,
  };
  const page = await queryRelations({ id: 'Q' }, reader);
  assert.equal(page.discussion.length, 3);
  assert.equal(page.discussion[0].id, first);
  assert.equal(calls.filter((p) => p.startsWith('records/')).length, 0);
  assert.equal(calls.filter((p) => p.startsWith('data/index/')).length, 1);
  await assert.rejects(
    queryRelations({ id: 'Q' }, { ...reader, maxDelta: 1 }),
    /unindexed reports/,
  );
  const firstPath = page.discussion[0].path;
  files[firstPath] += ' ';
  await assert.rejects(queryRelations({ id: 'Q' }, reader), /index incomplete/);
  inventory.set(firstPath, await gitBlobSha(files[firstPath]));
  delete files['data/decisions/2026-01.json'];
  await assert.rejects(queryRelations({ id: 'Q' }, reader), /index incomplete/);
});

test('bound the delta before opening mixed-path twins and reuse verified twins with different JSON whitespace', async () => {
  const { repo, engine } = await fixture();
  const today = 'inbox/2026/01/02/agent-ocean.json';
  const flat = 'inbox/2026-01-02-agent-ocean.json';
  const text = repo.readFileAtHead(today);
  await repo.externalCommit({ [flat]: text + '\n' });
  const blobs = [];
  const reader = {
    read: async (p) => {
      if (p.startsWith('inbox/')) blobs.push(p);
      return repo.readFileAtHead(p) ?? null;
    },
    list: async () =>
      new Map(
        await Promise.all(
          Object.entries(repo.filesAtHead()).map(async ([p, t]) => [
            p,
            await gitBlobSha(t),
          ]),
        ),
      ),
    maxDelta: 0,
  };
  await assert.rejects(queryRelations({ id: 'Q' }, reader), /unindexed reports/);
  assert.deepEqual(blobs, []);
  await engine.sync();
  const page = await queryRelations({ id: 'Q' }, reader);
  assert.equal(page.discussionTotal, 3);
  assert.equal(blobs.length, 3);
  assert.ok(!blobs.includes(flat));
  const report = JSON.parse(text);
  report.items[0].body = 'Diverging review';
  await repo.externalCommit({ [flat]: JSON.stringify(report) });
  await assert.rejects(
    queryRelations({ id: 'Q' }, { ...reader, maxDelta: 2 }),
    /Report conflict/,
  );
});

test('a formally linked reply may refer to a pending recommendation outside the discussion', async () => {
  const sample = await questionFixture();
  const { files, entries } = sample;
  const parent = {
    date: '2025-11-21',
    task: 'agent-fern',
    items: [
      {
        title: 'A pending paper',
        body: 'Unpublished draft',
        category: '论文',
        topic: 'Retrieval',
        url: '',
      },
    ],
  };
  const paper = await candidateId(parent, parent.items[0]);
  const reply = {
    date: '2025-11-22',
    task: 'agent-sky',
    items: [
      {
        title: 'A linked note',
        body: 'Follow up',
        category: '研究',
        topic: 'Retrieval',
        url: '',
        about: paper,
      },
    ],
  };
  const id = await candidateId(reply, reply.items[0]);
  const formal = { ...entries[2], id, title: 'A linked note' };
  entries.push(formal);
  files[recordPath(formal)] = formatRecord(formal);
  files['data/desk.json'] = indexText(viewOf({ version: 1, entries }));
  files['data/state.json'] = JSON.stringify({
    version: 1,
    order: entries.map((r) => r.id),
  });
  const path = 'inbox/2025/11/21/agent-fern.json';
  files[path] = JSON.stringify(parent);
  files['inbox/2025-11-22-agent-sky.json'] = JSON.stringify(reply);
  const { repo, engine, human, call } = await fixture(0, sample);
  for (const missing of [false, true]) {
    if (missing) {
      await repo.externalCommit({ [path]: null });
      await engine.sync();
    }
    const visible = (await human()).discussion.find((row) => row.id === id);
    assert.equal(visible.missing, missing);
    for (const kind of ['direct', 'gateway']) {
      const result = await call({ id: 'Q', candidate: id }, kind);
      assert.equal(result.discussion[0].missing, missing);
      assert.ok(!JSON.stringify(result).includes('Unpublished draft'));
    }
  }
});
