#!/usr/bin/env node
// Large-scale benchmark report (run via `npm run bench`). Reports timings and memory deltas
// and fails only on scalability structural invariant violations (not on wall-clock thresholds).

import { performance } from 'node:perf_hooks';
import {
  formatRecord, indexText, viewOf, stateText, recordPath,
} from '../lib/domain/records.ts';
import { parseWorkspaceFromFiles } from '../lib/domain/workspace.ts';
import { projectFeed } from '../lib/domain/projection.ts';
import { mergeWorkspaces } from '../lib/sync/merge.ts';
import { SyncEngine } from '../lib/sync/engine.ts';
import { createGitHubTransport } from '../lib/sync/github-transport.ts';
import { createMemoryLocalStore } from '../lib/platform/memory-store.ts';
import { createActions } from '../lib/usecases.ts';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';

function makeDataset(recordCount, reportCount, itemsPerReport = 8) {
  const entries = [];
  const qIds = [];
  const kinds = ['question', 'paper', 'note', 'idea'];
  for (let i = 0; i < recordCount; i++) {
    const id = 'R' + String(i).padStart(6, '0');
    const kind = kinds[i % 4];
    if (kind === 'question') qIds.push(id);
  }
  for (let i = 0; i < recordCount; i++) {
    const kind = kinds[i % 4];
    const id = 'R' + String(i).padStart(6, '0');
    entries.push({
      id, kind, title: `Benchmark record ${id} ${kind}`,
      topic: 'Topic' + (i % 20),
      url: `https://example.com/${kind}/${i}`,
      starred: i % 20 === 0,
      updatedAt: '2026-12-24T00:00:00.000Z',
      links: kind !== 'question' && qIds.length && i % 4 === 0 ? [qIds[i % qIds.length]] : [],
      body: `Research notes body ${id}. `.repeat(25),
    });
  }
  const desk = { version: 1, entries, dismissed: [] };
  const files = {
    ...Object.fromEntries(entries.map((r) => [recordPath(r), formatRecord(r)])),
    'data/desk.json': indexText(viewOf(desk)),
    'data/state.json': stateText(desk),
    'data/aliases.json': '{}\n',
    'interests.md': '# Benchmark interests\n',
  };
  for (let i = 0; i < reportCount; i++) {
    const task = 'agent-b' + i;
    const items = Array.from({ length: itemsPerReport }, (_, j) => ({
      title: `Cand ${i}-${j}`, category: '论文',
      url: `https://arxiv.org/abs/26${String(10 + (i % 80))}.${String(10000 + ((i * 17 + j) % 89999))}-${j}`,
      topic: 'Agents', body: 'abstract ' + i + '-' + j,
    }));
    files[`inbox/2026-12-25-${task}.json`] = JSON.stringify({ date: '2026-12-25', task, items });
  }
  return files;
}

function mb(bytes) { return (bytes / (1024 * 1024)).toFixed(1); }

async function runScale(recordCount, reportCount) {
  console.log(`\n=== Scale: ${recordCount} records, ${reportCount} inbox reports (~${reportCount * 8} candidate items) ===`);
  const files = makeDataset(recordCount, reportCount);
  global.gc?.();

  const heap0 = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  const { state } = parseWorkspaceFromFiles(files);
  const parseMs = performance.now() - t0;
  const heapAfterParse = process.memoryUsage().heapUsed;

  const t1 = performance.now();
  const feed = await projectFeed(state);
  const projMs = performance.now() - t1;

  const local = { ...state, records: { ...state.records, [Object.keys(state.records)[0]]: { ...Object.values(state.records)[0], title: 'Local edit' } } };
  const remote = { ...state, records: { ...state.records, [Object.keys(state.records)[1]]: { ...Object.values(state.records)[1], topic: 'Remote topic' } } };
  const t2 = performance.now();
  const m = mergeWorkspaces(state, local, remote);
  const mergeMs = performance.now() - t2;
  if (m.conflicts.length !== 0) throw new Error('Unexpected merge conflicts on disjoint edits');

  // SyncEngine pipeline against in-memory fake GitHub
  const fake = createFakeGitHub({ ownerRepo: 'bench/scale', initialFiles: files });
  const baseT = createGitHubTransport({ ownerRepo: 'bench/scale', token: 'tok', fetchImpl: fake.fetch, concurrency: 8 });
  const treeCounterStart = fake.requestLog.length;

  const store = createMemoryLocalStore();
  const engine = new SyncEngine({
    store, getTransport: () => baseT, lock: { run: (fn) => fn() }, branch: 'main',
    now: () => Date.now(), deviceId: 'bench', sleep: async () => {},
  });
  const t3 = performance.now();
  await engine.sync();
  const initialSyncMs = performance.now() - t3;
  const treeCalls = fake.requestLog.slice(treeCounterStart).filter((r) => r.url.includes('/git/trees/')).length;

  let pullBlobsOnIncr = 0;
  const tBase = baseT.readFilesAt;
  baseT.readFilesAt = async (ref, paths) => { pullBlobsOnIncr += paths.length; return tBase(ref, paths); };
  // Note SyncEngine captured transport reference from getTransport() each call — it calls this.getTransport() per sync, returning baseT with patched readFilesAt.
  const feedForTarget = await projectFeed(store.getSnapshot().state);
  const pendingTarget = feedForTarget.items.find((x) => x.status === 'pending');
  const actions = createActions({ store });
  const t4 = performance.now();
  await actions.dismiss(pendingTarget.id, 'bench');
  const outIncr = await engine.sync();
  const incrSyncMs = performance.now() - t4;

  const rows = [
    ['parseWorkspaceFromFiles', parseMs, ''],
    ['projectFeed', projMs, `${feed.items.length} candidates`],
    ['mergeWorkspaces (disjoint edits)', mergeMs, ''],
    ['SyncEngine initial pull', initialSyncMs, `treeCalls=${treeCalls}`],
    ['SyncEngine incremental dismiss+sync', incrSyncMs, `pushedFiles=${outIncr.pushedFiles}, extraBlobPaths=${pullBlobsOnIncr}`],
  ];
  for (const [name, ms, note] of rows) {
    console.log(`  ${name.padEnd(36)} ${ms.toFixed(1).padStart(9)} ms   ${note}`);
  }
  console.log(`  Heap delta during parse: +${mb(heapAfterParse - heap0)} MB`);

  // Structural invariants (fail benchmark if violated)
  if (fake.requestLog.some((r) => r.url.includes('recursive=1'))) throw new Error('recursive=1 used in benchmark');
  if (pullBlobsOnIncr !== 0) throw new Error('incremental dismiss triggered extra blob downloads');
  if (outIncr.pushedFiles > 5) throw new Error('incremental dismiss pushed too many files');
}

await runScale(1000, 200);
await runScale(5000, 1000);
console.log('\nBenchmark structural checks all passed.');
