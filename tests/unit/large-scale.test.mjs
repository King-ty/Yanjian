import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import {
  formatRecord,
  indexText,
  viewOf,
  stateText,
  recordPath,
} from '../../lib/domain/records.ts';
import {
  parseWorkspaceFromFiles,
  emptyWorkspace,
} from '../../lib/domain/workspace.ts';
import { projectFeed } from '../../lib/domain/projection.ts';
import { mergeWorkspaces } from '../../lib/sync/merge.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createActions } from '../../lib/usecases.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';

export function buildLargeRepoFiles({ recordCount = 2000, reportCount = 30, itemsPerReport = 8 } = {}) {
  const entries = [];
  const recordsById = new Map();
  const kinds = ['question', 'paper', 'note', 'idea'];
  const qIds = [];
  for (let i = 0; i < recordCount; i++) {
    const kind = kinds[i % 4];
    const id = 'R' + String(i).padStart(5, '0');
    if (kind === 'question') qIds.push(id);
  }
  for (let i = 0; i < recordCount; i++) {
    const kind = kinds[i % 4];
    const id = 'R' + String(i).padStart(5, '0');
    const links = qIds.length && kind !== 'question' && i % 3 === 0 ? [qIds[i % qIds.length]] : [];
    const r = {
      id,
      kind,
      title: `Record ${id} ${kind} topic study`,
      topic: 'Topic' + (i % 12),
      url: `https://example.com/${kind}/${i}`,
      starred: i % 10 === 0,
      updatedAt: new Date(Date.parse('2026-12-01T00:00:00.000Z') + i * 60000).toISOString(),
      links,
      body: `Detailed research notes for ${id}. `.repeat(20),
    };
    entries.push(r);
    recordsById.set(id, r);
  }
  const dismissed = [];
  const desk = { version: 1, entries, dismissed };
  const files = {
    ...Object.fromEntries(entries.map((r) => [recordPath(r), formatRecord(r)])),
    'data/desk.json': indexText(viewOf(desk)),
    'data/state.json': stateText(desk),
    'data/aliases.json': '{}\n',
    'interests.md': '# Large benchmark interests\n',
  };
  for (let i = 0; i < reportCount; i++) {
    const date = i % 2 === 0 ? '2026-12-24' : '2026-12-25';
    const task = 'agent-s' + i;
    const items = [];
    for (let j = 0; j < itemsPerReport; j++) {
      items.push({
        title: `Candidate ${i}-${j} on agents`,
        category: '论文',
        url: `https://arxiv.org/abs/25${String(10 + (i % 80))}.${String(10000 + ((i * 13 + j) % 89999))}v1`,
        topic: 'Agents',
        body: 'Summary body ' + i + '-' + j,
      });
    }
    const rep = { date, task, items };
    files[`inbox/${date}-${task}.json`] = JSON.stringify(rep);
  }
  return { files, entries, recordsById, firstQid: qIds[0] };
}

test('large workspace (2,000 records, 2,000+ candidates): parse, project, merge scale and merge correctness', async (t) => {
  const { files } = buildLargeRepoFiles({ recordCount: 2000, reportCount: 300, itemsPerReport: 8 });
  const t0 = performance.now();
  const { state } = parseWorkspaceFromFiles(files);
  const parseMs = performance.now() - t0;
  assert.equal(Object.keys(state.records).length, 2000);
  assert.ok(Object.keys(state.reports).length >= 250);

  const t1 = performance.now();
  const feed = await projectFeed(state);
  const projMs = performance.now() - t1;
  assert.equal(feed.records.length, 2000);
  assert.ok(feed.items.length >= 1500, 'projected candidates present');
  assert.equal(feed.counts.total, feed.items.length);

  // Three-way merge at scale with 100 local edits + 100 disjoint remote edits -> no conflicts, all preserved
  const local = { ...state, records: { ...state.records } };
  const remote = { ...state, records: { ...state.records } };
  const keys = Object.keys(state.records);
  for (let i = 0; i < 100; i++) {
    local.records[keys[i]] = { ...local.records[keys[i]], title: 'Local edit ' + i };
    remote.records[keys[i + 500]] = { ...remote.records[keys[i + 500]], topic: 'RemoteTopic' + i };
  }
  const t2 = performance.now();
  const merged = mergeWorkspaces(state, local, remote);
  const mergeMs = performance.now() - t2;
  assert.equal(merged.conflicts.length, 0, 'disjoint field/record edits at scale merge conflict-free');
  assert.equal(merged.state.records[keys[0]].title, 'Local edit 0');
  assert.equal(merged.state.records[keys[550]].topic, 'RemoteTopic50');

  console.log(`[scale 2000 records / ${feed.items.length} candidates] parse=${parseMs.toFixed(0)}ms project=${projMs.toFixed(0)}ms merge=${mergeMs.toFixed(0)}ms`);
  t.diagnostic(`large-scale timings: parse=${parseMs.toFixed(0)}ms project=${projMs.toFixed(0)}ms merge=${mergeMs.toFixed(0)}ms`);

  // Generous regression ceilings (CI-safe; actual measured typically well below 1s)
  assert.ok(parseMs < 15000, 'parse within ceiling');
  assert.ok(projMs < 10000, 'project within ceiling');
  assert.ok(mergeMs < 10000, 'merge within ceiling');
});

test('SyncEngine initial pull on 2,000-record repo uses non-recursive trees and <=20-path batches; incremental dismiss does ZERO extra blob downloads', async (t) => {
  const { files } = buildLargeRepoFiles({ recordCount: 2000, reportCount: 20, itemsPerReport: 4 });
  const fake = createFakeGitHub({ ownerRepo: 'o/big-repo', initialFiles: files });
  const store = createMemoryLocalStore();
  const baseTransport = createGitHubTransport({
    ownerRepo: 'o/big-repo', token: 'tok', fetchImpl: fake.fetch, concurrency: 8,
  });

  let readCalls = 0;
  let totalPathsRead = 0;
  let maxBatch = 0;
  const transport = {
    ...baseTransport,
    readFilesAt: async (ref, paths) => {
      readCalls++;
      totalPathsRead += paths.length;
      maxBatch = Math.max(maxBatch, paths.length);
      return baseTransport.readFilesAt(ref, paths);
    },
  };

  const engine = new SyncEngine({
    store,
    getTransport: () => transport,
    lock: { run: (fn) => fn() },
    branch: 'main',
    now: () => Date.now(),
    deviceId: 'scale-test',
    sleep: async () => {},
  });

  const commitsBefore = fake.commitCount();
  const filesBeforeInitial = fake.filesAtHead();
  const t0 = performance.now();
  const initial = await engine.sync();
  const initialMs = performance.now() - t0;
  assert.equal(initial.status, 'synced');
  assert.equal(Object.keys(store.getSnapshot().state.records).length, 2000);
  const afterInitialFiles = fake.filesAtHead();
  const initialChanged = Object.keys(afterInitialFiles).filter((p) => afterInitialFiles[p] !== filesBeforeInitial[p]);
  assert.ok(fake.commitCount() - commitsBefore <= 1, 'at most one small metadata bridge commit on initial pull');
  assert.ok(initialChanged.length <= 5, 'initial bridge touches at most a few small metadata files (got ' + initialChanged.length + ')');
  assert.ok(initialChanged.every((p) => !p.startsWith('records/') && !p.startsWith('inbox/')), 'never bulk-rewrites records/ or immutable inbox/ on initial pull: ' + initialChanged.join(','));
  for (const path of ['data/state.json', 'data/desk.json'])
    assert.ok(afterInitialFiles[path] === filesBeforeInitial[path], 'unchanged verified legacy view: ' + path);
  assert.ok(maxBatch <= 20, `readFilesAt batches capped at <=20 paths (max was ${maxBatch})`);
  assert.ok(readCalls < 2000 / 5, `batched download uses far fewer calls than files (calls=${readCalls} for ~2000 files)`);
  assert.ok(fake.requestLog.every((r) => !r.url.includes('recursive=1')), 'never calls recursive=1 full-tree API');
  // inbox/ listed non-recursively in one tree call, records subdirs listed per kind — bounded tree calls
  const treeCalls = fake.requestLog.filter((r) => r.url.includes('/git/trees/')).length;
  assert.ok(treeCalls <= 20, `non-recursive directory tree listings bounded (treeCalls=${treeCalls})`);

  // Incremental dismiss on unchanged remote -> zero blob downloads needed from pull phase
  readCalls = 0;
  totalPathsRead = 0;
  const inboxBefore = fake.readFileAtHead('inbox/2026-12-24-agent-s0.json');
  const deskBefore = fake.readFileAtHead('data/desk.json');
  const actions = createActions({ store });
  // Pick a candidate from projected feed
  const feed = await projectFeed(store.getSnapshot().state);
  const target = feed.items.find((x) => x.status === 'pending');
  assert.ok(target, 'found pending candidate in large feed');

  const t1 = performance.now();
  await actions.dismiss(target.id, '大库增量测试');
  const out = await engine.sync();
  const incrMs = performance.now() - t1;
  assert.ok(out.pushedFiles > 0 && out.pushedFiles <= 5, `dismiss pushes only small decision/feedback files (${out.pushedFiles})`);
  assert.equal(readCalls, 0, `incremental push with unchanged remote downloads ZERO blobs via readFilesAt (got ${readCalls})`);
  assert.equal(fake.readFileAtHead('data/desk.json'), deskBefore, 'dismiss never rewrites desk.json on large repo');
  assert.equal(fake.readFileAtHead('inbox/2026-12-24-agent-s0.json'), inboxBefore, 'immutable inbox untouched');
  assert.ok(incrMs < 20000, 'incremental dismiss+sync within generous ceiling');
  console.log(`[engine 2000 records] initialPull=${initialMs.toFixed(0)}ms (treeCalls=${treeCalls}, maxBatch=${maxBatch}), incrDismiss=${incrMs.toFixed(0)}ms (pushedFiles=${out.pushedFiles}, pullBlobs=${readCalls})`);
});
