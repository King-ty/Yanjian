import assert from 'node:assert/strict';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { createGitHubTransport } from '../lib/sync/github-transport.ts';
import { emptyWorkspace } from '../lib/domain/workspace.ts';
import { SyncEngine } from '../lib/sync/engine.ts';
import { createMemoryLocalStore } from '../lib/platform/memory-store.ts';
import { openLibraryIndex } from '../lib/domain/library-index.ts';
import { workspaceArchive, openBackup } from '../lib/domain/backup.ts';
import { performance } from 'node:perf_hooks';

export async function publishSample(entries) {
  const repo = createFakeGitHub();
  const first = repo.head();
  const state = emptyWorkspace();
  for (const entry of entries) state.records[entry.id] = entry;
  const store = createMemoryLocalStore({ state });
  const transport = createGitHubTransport({
    ownerRepo: repo.ownerRepo,
    token: 'test',
    fetchImpl: repo.fetch,
  });
  const engine = new SyncEngine({
    store,
    getTransport: () => transport,
    lock: { run: (f) => f() },
  });
  const begin = performance.now();
  const { commitSha, pushedFiles } = await engine.sync();
  const syncMs = Math.round(performance.now() - begin);
  assert.deepEqual(repo.commits.get(commitSha).parents, [first]);
  const treeWrites = repo.requestLog.filter(
    (r) => r.method === 'POST' && r.url.endsWith('/git/trees'),
  ).length;
  const refs = repo.requestLog.filter((r) => r.method === 'PATCH').length;
  assert.ok(treeWrites > 1);
  assert.equal(refs, 1);
  repo.requestLog.length = 0;
  assert.equal((await engine.sync()).pushedFiles, 0);
  assert.equal(repo.requestLog.length, 1);
  const files = repo.filesAtHead();
  const index = await openLibraryIndex(
    files['data/desk.json'],
    async (p) => files[p] ?? null,
  );
  const hit = await index.search({ query: '锚点匹配' });
  assert.equal(hit.total, 1);
  assert.equal(hit.items[0].id, entries.at(-1).id);
  const archive = JSON.stringify(
    await workspaceArchive({
      state,
      conflicts: [],
      exportedAt: '2026-12-25T00:00:00.000Z',
      pending: 0,
      source: null,
    }),
  );
  const restored = await openBackup(archive);
  assert.deepEqual(restored.state, state);
  return {
    syncMs,
    pushedFiles,
    treeWrites,
    refs,
    warmRequests: repo.requestLog.length,
    archiveBytes: Buffer.byteLength(archive),
    recordsChecked: entries.length,
  };
}
