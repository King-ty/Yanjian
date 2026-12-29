// Run with npm run test:live:sync. The runner supplies authentication only
// after checking repository identity and the current leased branch.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createActions } from '../../lib/usecases.ts';
import { isolatedBranch, reviewFixture } from './live-repo.mjs';

async function device(run, name) {
  const store = createMemoryLocalStore();
  await store.open();
  const counts = { heads: 0, bodies: 0, commits: 0, requests: 0 };
  const faults = {};
  const transport = createGitHubTransport({
    ownerRepo: run.repo,
    token: 'local-only',
    async fetchImpl(input, init) {
      const url = new URL(input);
      const body = init.body ? JSON.parse(init.body) : undefined;
      const write = body?.operationName === 'CreateCommitOnBranch';
      counts.requests++;
      if (url.pathname.includes('/git/ref/heads/')) counts.heads++;
      if (
        url.pathname.includes('/contents/') ||
        url.pathname.includes('/git/blobs/') ||
        (body && !write)
      )
        counts.bodies++;
      if (write && faults.race) {
        const other = faults.race;
        delete faults.race;
        await other();
        assert.notEqual(run.tip(), body.variables.input.expectedHeadOid);
        // Do not send a stale mutation through the branch lease guard.
        return Response.json({
          errors: [{ type: 'STALE_OBJECT', message: 'expectedHeadOid changed' }],
        });
      }
      const response = await run.forward(url, init.method || 'GET', body);
      if (write) {
        counts.commits++;
        if (faults.drop) {
          delete faults.drop;
          await response.arrayBuffer();
          throw new TypeError('Injected lost receipt');
        }
      }
      return response;
    },
  });
  const engine = new SyncEngine({
    store,
    branch: run.branch,
    deviceId: name,
    getTransport: () => transport,
    lock: {
      run(fn) {
        return fn();
      },
    },
  });
  const actions = createActions({ store, deviceId: name, onLocalEdit() {} });
  return {
    counts,
    transport,
    faults,
    actions,
    sync: () => engine.sync(),
    snap: () => store.getSnapshot(),
  };
}

const note = (id, title) => ({
  id,
  title,
  kind: 'note',
  body: 'Synthetic ' + id,
  topic: 'Review',
  url: '',
  links: [],
  starred: false,
  updatedAt: '2026-01-12T09:00:00Z',
});
const record = (d, id) => d.snap().state.records[id];
async function noChange(d) {
  const revision = d.snap().revision;
  const before = { ...d.counts };
  assert.equal((await d.sync()).status, 'noop');
  assert.equal(d.counts.heads, before.heads + 1);
  assert.equal(d.counts.requests, before.requests + 1);
  assert.equal(d.snap().revision, revision);
}
export async function verifyMatrix(run, report = () => {}) {
  const a = await device(run, 'first');
  const b = await device(run, 'second');
  await a.sync();
  await b.sync();
  await noChange(a);
  report('Unchanged: one version lookup, no downloads or local revision changes.');
  await a.actions.saveRecord(note('LOCAL', 'First'));
  const bodies = a.counts.bodies;
  await a.sync();
  assert.equal(a.counts.bodies, bodies);
  assert.match(await run.read('records/note/LOCAL.md'), /First/);
  const tip = run.tip();
  await b.sync();
  assert.equal(record(b, 'LOCAL').title, 'First');
  assert.equal(run.tip(), tip);
  report('Local only: zero downloads. Remote only: imported with no new commit.');
  await b.actions.saveRecord(note('SECOND', 'Other'));
  await a.actions.saveRecord(note('LOCAL', 'Revised'));
  await b.sync();
  await a.sync();
  assert.equal(record(a, 'SECOND').title, 'Other');
  assert.match(await run.read('records/note/LOCAL.md'), /Revised/);
  await b.sync();
  await a.actions.saveRecord(note('LOCAL', 'Local choice'));
  await b.actions.saveRecord(note('LOCAL', 'Remote choice'));
  await b.sync();
  await a.sync();
  assert.ok(a.snap().conflicts.some((c) => c.entityId === 'LOCAL'));
  assert.match(await run.read('records/note/LOCAL.md'), /Remote choice/);
  await a.actions.resolveConflict('records:LOCAL', 'local');
  await a.sync();
  assert.match(await run.read('records/note/LOCAL.md'), /Local choice/);
  assert.equal(a.snap().conflicts.length, 0);
  report(
    'Concurrent edits: disjoint changes merged. Same field protected until explicit resolution.',
  );
  await b.sync();
  await a.actions.saveRecord(note('RACEA', 'First writer'));
  await b.actions.saveRecord(note('RACEB', 'Second writer'));
  a.faults.race = () => b.sync();
  await a.sync();
  assert.equal(a.faults.race, undefined);
  assert.equal(record(a, 'RACEB').title, 'Second writer');
  assert.match(await run.read('records/note/RACEA.md'), /First writer/);
  report(
    'Real competing commit with injected stale-head response: both edits survived.',
  );
  await a.actions.saveRecord(note('LOST', 'Survives'));
  const prior = run.tip();
  const mutations = a.counts.commits;
  a.faults.drop = true;
  try {
    await a.sync();
  } catch (error) {
    assert.ok(['ambiguous', 'retry'].includes(error.kind));
  }
  await a.sync();
  assert.equal(a.counts.commits, mutations + 1);
  assert.equal((await run.commit()).parents[0].sha, prior);
  assert.match(await run.read('records/note/LOST.md'), /Survives/);
  report('Dropped one real mutation response: recovery produced no duplicate commit.');
  const changes = Object.entries(reviewFixture(88))
    .slice(1)
    .map(([path, content]) => ({ path, content }));
  assert.equal(changes.length, 10);
  await b.transport.commitFiles({
    branch: run.branch,
    expectedHeadOid: run.tip(),
    headline: 'Synthetic incoming reports',
    opId: crypto.randomUUID(),
    changes,
  });
  const external = run.tip();
  await a.sync();
  assert.equal(Object.keys(a.snap().state.reports).length, 11);
  assert.equal((await run.commit()).parents[0].sha, external);
  const catalog = await run.read('data/discussions.json');
  for (const { path } of changes) assert.ok(catalog.includes(path));
  await noChange(a);
  report('Ten reports: one index refresh, next sync did no work.');
}
export async function liveMatrix(report) {
  await isolatedBranch((run) => verifyMatrix(run, report), { files: reviewFixture(8) });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  liveMatrix((line) => console.log(line))
    .then(() => console.log('Sync matrix passed. Fixture removed.'))
    .catch((e) => {
      const lines = [
        ...String(e.stack).matchAll(/live-(?:repo|sync)\.mjs:\d+:\d+/g),
      ].map((m) => m[0]);
      console.error('Sync matrix failed', e.name, e.kind ?? '', lines.join(' '));
      process.exitCode = 1;
    });
}
