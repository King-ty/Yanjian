import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheScope, sealBase } from '../../lib/sync/base-cache.ts';
import { createActions } from '../../lib/usecases.ts';
import { publishDiscussions } from '../../lib/sync/discussion-publication.ts';
import { sha256Hex } from '../../lib/utils/encoding.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDiscussionIndex,
  openDiscussionIndex,
  DISCUSSIONS_PATH,
  DiscussionIndexError,
} from '../../lib/domain/discussion-index.ts';
import { PART_BYTES } from '../../lib/domain/index-format.ts';
import { parseWorkspaceFromFiles } from '../../lib/domain/workspace.ts';
import { questionFixture } from '../helpers/question-fixture.mjs';
import { gitBlobSha } from '../../lib/sync/git-sha.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';

const read = (files) => openDiscussionIndex(async (p) => files.get(p) ?? null);
const sha = 'b'.repeat(40);
async function build(files) {
  const { state } = parseWorkspaceFromFiles(new Map(Object.entries(files)));
  const tracked = new Map(
    await Promise.all(
      Object.entries(files).map(async ([p, t]) => [p, await gitBlobSha(t)]),
    ),
  );
  return buildDiscussionIndex(state.reports, tracked, {
    inbox: sha,
    'inbox/2026': sha,
    records: sha,
  });
}

test('the portable index covers every immutable report without duplicating text, decisions or aliases', async () => {
  const { files, first, second, third } = await questionFixture();
  files['data/aliases.json'] = JSON.stringify({
    [first]: 'AUTO-2025-12-30-agent-cedar-1',
  });
  files['inbox/2026-03-01-daily.json'] = JSON.stringify({
    task: 'daily',
    date: '2026-03-01',
    items: [],
  });
  const packed = await build(files);
  assert.equal(packed.size, 1);
  const text = packed.get(DISCUSSIONS_PATH);
  assert.doesNotMatch(
    text,
    /Sample too small|Ranking and retrieval|replication|example.org|agent-cedar-1"/,
  );
  const { directories, reports } = await read(packed);
  assert.deepEqual(directories, { inbox: sha, 'inbox/2026': sha });
  assert.equal(reports.size, 5);
  assert.deepEqual(reports.get('inbox/2026-03-01-daily.json').edges, []);
  assert.deepEqual(reports.get('inbox/2026/01/04/agent-cloud.json').edges, [
    [third, second],
  ]);
  assert.deepEqual(reports.get('inbox/2025-12-30-agent-cedar.json').edges, [
    [first, 'Q'],
  ]);
  assert.deepEqual(
    await build(Object.fromEntries(Object.entries(files).reverse())),
    packed,
  );
  assert.equal((await read(new Map())).reports.size, 0);
  for (const bad of ['bad', '{}', text.replace(sha, 'c'.repeat(40))]) {
    await assert.rejects(
      read(new Map([[DISCUSSIONS_PATH, bad]])),
      DiscussionIndexError,
    );
  }
});

test('large catalogs split below the file limit and refuse missing or altered parts', async () => {
  const files = {};
  for (let i = 0; i < 9500; i++) {
    const task = 'agent-case-' + i;
    files['inbox/2025-01-01-' + task + '.json'] = JSON.stringify({
      task,
      date: '2025-01-01',
      items: [],
    });
  }
  const packed = await build(files);
  assert.ok(packed.size >= 3);
  for (const t of packed.values()) assert.ok(Buffer.byteLength(t) <= PART_BYTES);
  assert.equal((await read(packed)).reports.size, 9500);
  const part = [...packed.keys()].find((p) => p !== DISCUSSIONS_PATH);
  const text = packed.get(part);
  packed.delete(part);
  await assert.rejects(read(packed), DiscussionIndexError);
  packed.set(part, text.replace('case-', 'edit-'));
  await assert.rejects(read(packed), DiscussionIndexError);
});

test('sync publishes only derived relations for new reports, no duplicate writes on a second device or status change', async () => {
  const { files } = await questionFixture();
  const repo = createFakeGitHub({ initialFiles: files });
  function device(store = createMemoryLocalStore()) {
    const transport = createGitHubTransport({
      ownerRepo: repo.ownerRepo,
      token: 'synthetic',
      fetchImpl: repo.fetch,
    });
    return new SyncEngine({ store, getTransport: () => transport });
  }
  const store = createMemoryLocalStore();
  const a = device(store);
  await a.sync();
  const text = repo.readFileAtHead(DISCUSSIONS_PATH);
  assert.ok(text);
  const before = repo.commitCount();
  await a.sync();
  await device().sync();
  assert.equal(repo.commitCount(), before);
  assert.equal(repo.readFileAtHead(DISCUSSIONS_PATH), text);
  const { third } = await questionFixture();
  await createActions({ store, now: () => new Date('2026-06-12T00:00:00Z') }).dismiss(
    third,
    'check latest',
  );
  assert.equal((await a.sync()).pushedFiles, 2);
  assert.equal(repo.readFileAtHead(DISCUSSIONS_PATH), text);
  const current = store.getSnapshot().base;
  const legacy = await sealBase(
    {
      ...current,
      fileShas: Object.fromEntries(
        Object.entries(current.fileShas).filter(([p]) => p !== DISCUSSIONS_PATH),
      ),
    },
    cacheScope(repo.ownerRepo, repo.branch, undefined, 2),
    current.cache.directories,
  );
  await store.transact((tx) => tx.setBase(legacy), { remote: true });
  repo.requestLog.length = 0;
  assert.equal((await a.sync()).pushedFiles, 0);
  assert.ok(
    !repo.requestLog.some(
      ({ url }) =>
        url.includes('/contents/inbox/') || url.includes('/contents/records/'),
    ),
  );
  assert.equal(JSON.parse(store.getSnapshot().base.cache.scope)[0], 3);
  const reportPath = 'inbox/2025/11/12/agent-test.json';
  const content = JSON.stringify({
    date: '2025-11-12',
    task: 'agent-test',
    items: [
      {
        about: third,
        category: '研究',
        title: 'New',
        url: '',
        topic: 'Test',
        body: 'Explanation',
      },
    ],
  });
  await repo.externalCommit({ [reportPath]: content });
  assert.equal((await a.sync()).pushedFiles, 1);
  assert.equal(
    (await read(new Map(Object.entries(repo.filesAtHead())))).reports.get(reportPath)
      .edges[0][1],
    third,
  );
  assert.equal(repo.readFileAtHead(reportPath), content);
  await repo.externalCommit({ [reportPath]: null });
  await a.sync();
  assert.equal(repo.readFileAtHead(DISCUSSIONS_PATH), text);
  await repo.externalCommit({ [DISCUSSIONS_PATH]: '{"personal":true}' });
  const commits = repo.commitCount();
  await assert.rejects(a.sync(), DiscussionIndexError);
  assert.equal(repo.commitCount(), commits);
});

test('catalog references and tree stamps reject path confusion and unverified deletions', async () => {
  const header = async (payload) =>
    JSON.stringify({
      version: 1,
      digest: await sha256Hex(JSON.stringify(payload)),
      payload,
    });
  const hash = '3'.repeat(64);
  const path = 'inbox/2025-01-01-daily.json';
  for (const payload of [
    { parts: ['../invalid'] },
    { parts: [hash, hash] },
    { rows: [['records', sha]] },
    { rows: [[path, sha, [['bad', 'Q']]]] },
    {
      rows: [
        [path, sha, []],
        [path, sha, []],
      ],
    },
    { rows: [[path, 'wrong', []]] },
  ]) {
    await assert.rejects(
      read(new Map([[DISCUSSIONS_PATH, await header(payload)]])),
      DiscussionIndexError,
    );
  }
  const catalog = await header({ parts: [hash] });
  const part = 'data/discussions/' + hash + '.json';
  const foreign = 'data/discussions/' + '4'.repeat(64) + '.json';
  const tracked = new Map([
    [DISCUSSIONS_PATH, await gitBlobSha(catalog)],
    [part, sha],
    [foreign, sha],
  ]);
  const changes = [];
  await publishDiscussions(
    changes,
    { readFilesAt: async () => new Map([[DISCUSSIONS_PATH, catalog]]) },
    sha,
    {},
    tracked,
    { reports: {} },
  );
  assert.deepEqual(
    changes.filter((c) => c.content === null),
    [{ path: part, content: null }],
  );
  await assert.rejects(
    publishDiscussions([], { readFilesAt: async () => new Map() }, sha, {}, tracked, {
      reports: {},
    }),
    DiscussionIndexError,
  );
  const malformed = await buildDiscussionIndex({}, new Map([[path, sha]]), {
    inbox: sha,
  });
  assert.deepEqual((await read(malformed)).directories, {});
});

test('offline rebuild publishes lookup data from original reports without modifying originals or replacing unrelated files', async (t) => {
  const { files } = await questionFixture();
  files['data/aliases.json']='{}';
  const dir = await mkdtemp(join(tmpdir(), 'yanjian-discussion-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    const out = join(dir, path);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, text);
  }
  const rebuild = () =>
    spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('../../scripts/library.mjs', import.meta.url)),
        'rebuild',
        dir,
      ],
      { encoding: 'utf8', env: {} },
    );
  const first = rebuild();
  assert.equal(first.status, 0, first.stderr);
  const output = join(dir, DISCUSSIONS_PATH);
  const result = await openDiscussionIndex(async (path) =>
    readFile(join(dir, path), 'utf8'),
  );
  assert.equal(result.reports.size, 4);
  assert.deepEqual(result.directories, {});
  const original = await readFile(output, 'utf8');
  assert.equal(rebuild().status, 0);
  assert.equal(await readFile(output, 'utf8'), original);
  for (const [path, raw] of Object.entries(files))
    if (path.startsWith('inbox/'))
      assert.equal(await readFile(join(dir, path), 'utf8'), raw);
  await writeFile(output, 'non-managed contents');
  assert.notEqual(rebuild().status, 0);
  assert.equal(await readFile(output, 'utf8'), 'non-managed contents');
});
