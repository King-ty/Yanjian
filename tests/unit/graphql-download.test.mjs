import test from 'node:test';
import assert from 'node:assert/strict';
import { graphReader } from '../../lib/sync/graphql-download.ts';
import { blobQuery } from '../../lib/sync/blob-query.ts';
import { gitBlobSha } from '../../lib/sync/git-sha.ts';
import { downloadChecked } from '../../lib/sync/downloads.ts';
import { SyncError } from '../../lib/sync/errors.ts';
import { checkBlobRead } from '../../scripts/qa/live-repo.mjs';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';

const target = 'sample/fixtures',
  head = 'a'.repeat(40);
async function make(n = 5, text = (i) => '论文' + i) {
  const paths = Array.from({ length: n }, (_, i) => 'records/note/' + i + '.md');
  const original = new Map(paths.map((p, i) => [p, text(i)]));
  const shas = new Map(
    await Promise.all(
      paths.map(async (path) => [path, await gitBlobSha(original.get(path))]),
    ),
  );
  const bySha = new Map(paths.map((p) => [shas.get(p), original.get(p)]));
  const requests = [],
    rest = [],
    saved = new Map(),
    progress = [],
    deadlines = [];
  const cfg = { edit: () => {}, fail: null };
  const readInitial = graphReader(
    target,
    async (raw) => {
      const body = JSON.parse(raw);
      assert.equal(checkBlobRead(body, target), true);
      requests.push(body);
      if (cfg.fail) throw cfg.fail;
      const repository = {};
      const variables = body.variables;
      for (let i = 0; variables['oid' + i]; i++) {
        const oid = variables['oid' + i],
          text = bySha.get(oid);
        repository['b' + i] = {
          oid,
          text,
          byteSize: Buffer.byteLength(text),
          isTruncated: false,
        };
      }
      const value = { data: { repository } };
      return cfg.edit(repository, value) ?? Response.json(value);
    },
    { defer: (time) => deadlines.push(time) },
  );
  const cache = {
    read: async () => saved,
    save: async (rows) => {
      for (const row of rows) saved.set(...row);
    },
  };
  const transport = {
    readInitial,
    async readFilesAt(ref, part) {
      assert.equal(ref, head);
      rest.push(...part);
      return new Map(part.map((p) => [p, original.get(p)]));
    },
  };
  const run = (initial = true) =>
    downloadChecked({
      initial,
      cache,
      scope: 'isolated',
      transport,
      head,
      paths,
      shas,
      progress: (n) => progress.push(n),
    });
  return { paths, requests, rest, saved, original, run, cfg, progress, deadlines };
}
test('pinned GraphQL aliases target only the configured QA repo and stop at the query cap', async () => {
  const d = await make(180);
  assert.deepEqual(await d.run(), d.original);
  assert.deepEqual(
    d.requests.map((b) => Object.keys(b.variables).length - 2),
    [32, 64, 80, 4],
  );
  assert.equal(d.rest.length, 0);
  const q = d.requests[0];
  assert.throws(() => blobQuery(81));
  assert.equal(checkBlobRead(q, 'other/scope'), false);
  for (const bad of [
    { ...q, extra: 1 },
    { ...q, query: q.query + ' mutation Extra{}' },
    { ...q, variables: { ...q.variables, oid0: 'main' } },
    { ...q, variables: { owner: 'sample', name: 'fixtures' } },
    { ...q, operationName: 'other' },
  ])
    assert.equal(checkBlobRead(bad, target), false);
  const inc = await make(20);
  await inc.run(false);
  assert.equal(inc.requests.length, 0);
  assert.equal(inc.rest.length, 20);
});
test('conflicting OID, UTF-8 length, truncated and missing aliases and corrupt bytes use REST individually', async () => {
  const d = await make(51);
  d.cfg.edit = (repo, payload) => {
    if (d.requests.length !== 1) return;
    repo.b0 = null;
    repo.b1.oid = head;
    repo.b2.isTruncated = true;
    repo.b3.byteSize++;
    repo.b4.text = '论文5';
    repo.b5.text = null;
    payload.errors = [{ type: 'NOT_FOUND' }];
  };
  assert.deepEqual(await d.run(), d.original);
  assert.equal(d.progress[1], 26);
  assert.deepEqual(d.rest, d.paths.slice(0, 6));
  assert.equal(Object.keys(d.requests[1].variables).length - 2, 16);
  const empty = await make();
  empty.cfg.edit = () => Response.json({ errors: [{}] });
  await empty.run();
  assert.equal(empty.rest.length, 5);
});
test('byte budget reduces the next batch after large responses and HTTP 413 halves the batch', async () => {
  const d = await make(40, (i) => 'x'.repeat(262144) + i);
  await d.run();
  assert.equal(Object.keys(d.requests[1].variables).length - 2, 3);
  const rejected = await make(40);
  rejected.cfg.fail = new SyncError('blocked', 'too large', { status: 413 });
  await rejected.run();
  assert.deepEqual(
    rejected.requests.map((b) => Object.keys(b.variables).length - 2),
    [32, 16, 8, 4],
  );
  assert.equal(rejected.rest.length, 40);
});
test('limits preserve verified aliases while forbidding immediate REST retries and resuming only missing objects', async () => {
  const d = await make();
  d.cfg.edit = (repo, payload) => {
    delete repo.b2;
    payload.errors = [{ type: 'RATE_LIMITED' }];
    return Response.json(payload, { headers: { 'retry-after': '3600' } });
  };
  const before = Date.now();
  await assert.rejects(
    d.run(),
    (e) => e.status === 429 && e.retryAt >= before + 3600000,
  );
  assert.equal(d.deadlines.length, 1);
  assert.equal(d.saved.size, 4);
  assert.equal(d.rest.length, 0);
  d.cfg.edit = () => {};
  await d.run();
  assert.equal(Object.keys(d.requests[1].variables).length, 3);
  assert.deepEqual(d.progress, [0, 4, 0, 4, 5]);
  for (const code of [401, 403, 429]) {
    const denied = await make();
    denied.cfg.fail = new SyncError(
      code === 401 ? 'unauthorized' : 'blocked',
      'denied',
      { status: code },
    );
    await assert.rejects(denied.run());
    assert.equal(denied.rest.length, 0);
  }
  const unavailable = await make();
  unavailable.cfg.fail = new SyntaxError();
  await unavailable.run();
  assert.equal(unavailable.rest.length, 5);
});
test('production transport opts in for an initial import, against the same tree objects', async () => {
  const files = { 'records/note/A.md': 'hello' };
  const repo = createFakeGitHub({ ownerRepo: target, initialFiles: files });
  const transport = createGitHubTransport({
    ownerRepo: target,
    token: 'synthetic',
    batchInitial: true,
    fetchImpl: repo.fetch,
  });
  const head = await transport.getBranchHead('main'),
    shas = await transport.listTrackedPaths(head);
  const paths = [...shas.keys()];
  const data = await downloadChecked({
    initial: true,
    scope: 'a',
    head,
    shas,
    paths,
    transport,
    progress: () => {},
  });
  assert.equal(data.get(paths[0]), 'hello');
  assert.ok(repo.requestLog.at(-1).url.endsWith('/graphql'));
});
