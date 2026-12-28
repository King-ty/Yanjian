import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { validateReport, candidateId } from '../../lib/domain/reports.ts';
import {
  parseWorkspaceFromFiles,
  serializeWorkspaceFiles,
  emptyWorkspace,
} from '../../lib/domain/workspace.ts';
import { projectFeed } from '../../lib/domain/projection.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import {
  createDayFeedLoader,
  createAllInboxFeedLoader,
} from '../../gateway/repo-io.ts';
import { invoke } from '../../agents/service.mjs';
const old = 'inbox/2026-12-28-agent-news-01.json';
const dated = 'inbox/2026/12/28/agent-news-01.json';
const earlier = 'inbox/2026/11/30/daily.json';
const earlyFlat = 'inbox/2026-12-01-weekly.json';
const day = '2026-12-28';
function report(date = day, task = 'agent-news-01', title = date) {
  return {
    date,
    task,
    items: [
      {
        category: '论文',
        title,
        url: 'https://example.com/' + date,
        topic: 'Science',
        body: 'Notes for ' + date,
      },
    ],
  };
}
async function files() {
  return {
    ...Object.fromEntries(await serializeWorkspaceFiles(emptyWorkspace())),
    [old]: JSON.stringify(report()),
    [dated]: JSON.stringify(report(), null, 2),
    [earlier]: JSON.stringify(report('2026-11-30', 'daily')),
    [earlyFlat]: JSON.stringify(report('2026-12-01', 'weekly')),
  };
}
async function local(t, rows) {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'yanjian-day-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  for (const [p, body] of Object.entries(rows)) {
    const path = join(base, p);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  return { YANJIAN_DIR: base };
}
function remote(rows) {
  const fake = createFakeGitHub({ initialFiles: rows });
  const transport = createGitHubTransport({
    ownerRepo: fake.ownerRepo,
    token: 'synthetic',
    fetchImpl: fake.fetch,
  });
  const read = async (path, head) =>
    (await transport.readFilesAt(head, [path])).get(path);
  return { fake, transport, read };
}
test('date directory validates exact calendar date, topic and batch without changing candidate IDs', async () => {
  assert.equal(validateReport(report(), dated), true);
  for (const p of [
    'inbox/2026/02/30/agent-news-01.json',
    'inbox/2026/12/27/agent-news-01.json',
    'inbox/2026/12/28/daily.json',
    'inbox/2026/12-28-agent-news-01.json',
    'inbox/2026-12-28/agent-news-01.json',
    'inbox/2026/12/28/../daily.json',
  ])
    assert.equal(validateReport(report(), p), false);
  const rows = await files();
  const { state } = parseWorkspaceFromFiles(new Map(Object.entries(rows)));
  const feed = await projectFeed(state);
  assert.deepEqual(
    feed.items.map((i) => i.date),
    [day, '2026-12-01', '2026-11-30'],
  );
  assert.equal(feed.items[0].id, await candidateId(report(), report().items[0]));
});
test('CLI follows only the selected day and paginates old cursors across a move', async (t) => {
  const input = await files();
  const env = await local(t, input);
  const one = await invoke('inbox', { date: day }, env);
  assert.equal(one.totalFiles, 1);
  assert.equal(one.items.length, 1);
  rmSync(join(env.YANJIAN_DIR, dated));
  const page = await invoke('inbox', { limit: 1 }, env);
  writeFileSync(join(env.YANJIAN_DIR, dated), input[dated]);
  rmSync(join(env.YANJIAN_DIR, old));
  const after = await invoke('inbox', { cursor: page.nextCursor, limit: 1 }, env);
  assert.equal(after.items[0].date, '2026-12-01');
  const every = await invoke('inbox', {}, env);
  assert.deepEqual(
    every.items.map((x) => x.date),
    [day, '2026-12-01', '2026-11-30'],
  );
});
test('Git Trees date query visits day + metadata, omits older subtrees, and reports both layouts once', async () => {
  const { transport, fake, read } = remote(await files());
  const sha = await transport.getBranchHead('main');
  const directories = {};
  const all = await transport.listTrackedPaths(sha, { directories });
  assert.ok(all.has(earlier));
  fake.requestLog.length = 0;
  const load = createDayFeedLoader(transport, 'main', read);
  const result = await load(day, sha);
  assert.deepEqual(result.reportPaths, [dated]);
  assert.ok(
    !fake.requestLog.some((r) =>
      r.url.endsWith('/git/trees/' + directories['inbox/2026/11']),
    ),
  );
  assert.equal((await result.loadItems({ path: dated })).items.length, 1);
  const list = await createAllInboxFeedLoader(transport, 'main', read)(sha);
  assert.equal(list.reportPaths.length, 3);
});
test('different content under one logical name stops readers, never overwrites or double-counts', async (t) => {
  const rows = {
    ...(await files()),
    [dated]: JSON.stringify(report(day, undefined, 'Other')),
  };
  const env = await local(t, rows);
  await assert.rejects(invoke('inbox', { date: day }, env), /conflict|冲突|不同/i);
  const { transport, read } = remote(rows);
  await assert.rejects(
    createDayFeedLoader(transport, 'main', read)(day),
    /conflict|冲突|不同/i,
  );
  await assert.rejects(
    async () =>
      projectFeed(parseWorkspaceFromFiles(new Map(Object.entries(rows))).state),
    /conflict|冲突|不同/i,
  );
});

import { SyncEngine } from '../../lib/sync/engine.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { computeReviewStats } from '../../lib/domain/stats.ts';
import { workspaceArchive, openBackup } from '../../lib/domain/backup.ts';
import { execFileSync } from 'node:child_process';
test('incremental pull sees late reports for an older month, while a conflicting duplicate leaves the old library intact', async (t) => {
  const rows = await files();
  const { transport, fake } = remote(rows);
  const store = createMemoryLocalStore();
  const engine = new SyncEngine({
    store,
    getTransport: () => transport,
    expectedRepoId: 123456,
    lock: { run: (fn) => fn() },
  });
  await engine.sync();
  const before = store.getSnapshot();
  const sha = before.base.cache.directories['inbox/2026/12'];
  const past = 'inbox/2026/11/29/weekly.json';
  await fake.externalCommit({ [past]: JSON.stringify(report('2026-11-29', 'weekly')) });
  fake.requestLog.length = 0;
  await engine.sync();
  assert.ok(!fake.requestLog.some((r) => r.url.endsWith('/git/trees/' + sha)));
  const snap = store.getSnapshot();
  assert.ok(snap.state.reports[past]);
  assert.equal((await computeReviewStats(snap.state, null)).overview.total, 4);
  const restored = await openBackup(
    JSON.stringify(
      await workspaceArchive({
        state: snap.state,
        pending: 0,
        exportedAt: null,
        conflicts: [],
        source: null,
      }),
    ),
  );
  assert.deepEqual(
    (await projectFeed(restored.state)).items,
    (await projectFeed(snap.state)).items,
  );
  const env = await local(t, { ...rows, [past]: fake.readFileAtHead(past) });
  const verification = JSON.parse(
    execFileSync(process.execPath, ['scripts/library.mjs', 'verify', env.YANJIAN_DIR], {
      encoding: 'utf8',
    }),
  );
  assert.equal(verification.reports, 4);
  const count = fake.commitCount();
  await fake.externalCommit({
    [dated]: JSON.stringify(report(day, undefined, 'changed')),
  });
  await assert.rejects(engine.sync(), /conflict|不同/i);
  assert.equal(fake.commitCount(), count + 1);
  assert.equal(store.getSnapshot().base.headOid, snap.base.headOid);
  assert.deepEqual(store.getSnapshot().state, snap.state);
});
test('a date filter reads only that day, deliberately ignoring unrelated bad copies and malformed paths', async (t) => {
  const rows = await files();
  rows['inbox/2026-11-30-daily.json'] = '{}';
  const env = await local(t, rows);
  assert.equal((await invoke('inbox', { date: day }, env)).items.length, 1);
  await assert.rejects(invoke('inbox', {}, env), /conflict/i);
  const { transport } = remote(rows);
  await assert.rejects(
    transport.listTrackedPaths(await transport.getBranchHead('main'), {
      date: '2026-02-30',
    }),
    /Invalid inbox date/,
  );
});

test('GitHub Agent reader pins the root, follows the selected day and compares both raw copies', async () => {
  const { fake, transport } = remote(await files());
  const dirs = {};
  await transport.listTrackedPaths(await transport.getBranchHead('main'), {
    directories: dirs,
  });
  fake.requestLog.length = 0;
  const env = {
    YANJIAN_REPO: fake.ownerRepo,
    YANJIAN_REPO_ID: '123456',
    YANJIAN_GITHUB_TOKEN: 'synthetic',
  };
  const fetch = async (url, init) => {
    if (!url.includes('/git/blobs/')) return fake.fetch(url, init);
    const sha = url.split('/').at(-1);
    const blob = fake.blobs.get(sha);
    return Response.json({
      sha,
      encoding: 'base64',
      content: blob.toString('base64'),
      size: blob.length,
    });
  };
  const result = await invoke('inbox', { date: day }, env, fetch);
  assert.equal(result.totalFiles, 1);
  assert.equal(result.items[0].date, day);
  assert.equal(
    fake.requestLog.filter((r) => r.url.endsWith('/git/trees/main')).length,
    1,
  );
  assert.ok(
    !fake.requestLog.some((r) => r.url.endsWith('/git/trees/' + dirs['inbox/2026/11'])),
  );
  const full = await invoke('inbox', {}, env, fetch);
  assert.equal(full.items.length, 3);
});
