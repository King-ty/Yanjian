#!/usr/bin/env node
// Large-scale benchmark report (run via `npm run bench`). Reports timings and memory deltas
// and fails only on scalability structural invariant violations (not on wall-clock thresholds).

import { performance } from 'node:perf_hooks';
import { makeDataset, verifySample } from './benchmark-data.mjs';
import { writeFileSync } from 'node:fs';
import { parseWorkspaceFromFiles } from '../lib/domain/workspace.ts';
import { projectFeed } from '../lib/domain/projection.ts';
import { mergeWorkspaces } from '../lib/sync/merge.ts';
import { SyncEngine } from '../lib/sync/engine.ts';
import { createGitHubTransport } from '../lib/sync/github-transport.ts';
import { createMemoryLocalStore } from '../lib/platform/memory-store.ts';
import { createActions } from '../lib/usecases.ts';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';

function mb(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1);
}

async function runScale(recordCount, reportCount) {
  console.log(
    `\n=== Scale: ${recordCount} records, ${reportCount} inbox reports (~${reportCount * 8} candidate items) ===`,
  );
  const files = await makeDataset(recordCount, reportCount);
  global.gc?.();

  const heap0 = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  const { state, warnings } = parseWorkspaceFromFiles(files);
  const parseMs = performance.now() - t0;
  const heapAfterParse = process.memoryUsage().heapUsed;

  if (warnings.length) throw new Error('Sample parse warning: ' + warnings[0]);
  const sample = await verifySample(state, recordCount, reportCount);
  const t1 = performance.now();
  const feed = await projectFeed(state);
  const projMs = performance.now() - t1;

  const local = {
    ...state,
    records: {
      ...state.records,
      [Object.keys(state.records)[0]]: {
        ...Object.values(state.records)[0],
        title: 'Local edit',
      },
    },
  };
  const remote = {
    ...state,
    records: {
      ...state.records,
      [Object.keys(state.records)[1]]: {
        ...Object.values(state.records)[1],
        topic: 'Remote topic',
      },
    },
  };
  const t2 = performance.now();
  const m = mergeWorkspaces(state, local, remote);
  const mergeMs = performance.now() - t2;
  if (m.conflicts.length !== 0)
    throw new Error('Unexpected merge conflicts on disjoint edits');

  // SyncEngine pipeline against in-memory fake GitHub
  const fake = createFakeGitHub({ ownerRepo: 'bench/scale', initialFiles: files });
  const baseT = createGitHubTransport({
    ownerRepo: 'bench/scale',
    token: 'tok',
    batchInitial: !process.argv.includes('--single-file'),
    fetchImpl: fake.fetch,
    concurrency: 8,
  });
  const treeCounterStart = fake.requestLog.length;

  const store = createMemoryLocalStore();
  const engine = new SyncEngine({
    store,
    getTransport: () => baseT,
    lock: { run: (fn) => fn() },
    branch: 'main',
    now: () => Date.now(),
    deviceId: 'bench',
    sleep: async () => {},
  });
  const t3 = performance.now();
  await engine.sync();
  const initialSyncMs = performance.now() - t3;
  const initialRequests = fake.requestLog.length - treeCounterStart;
  const treeCalls = fake.requestLog
    .slice(treeCounterStart)
    .filter((r) => r.url.includes('/git/trees/')).length;

  const prior = store.getSnapshot();
  const checkStart = performance.now();
  const beforeCheck = fake.requestLog.length;
  const unchanged = await engine.sync();
  const unchangedMs = performance.now() - checkStart;
  const unchangedRequests = fake.requestLog.length - beforeCheck;
  const unchangedWrites = store.getSnapshot().revision - prior.revision;
  if (
    unchanged.status !== 'noop' ||
    (!process.argv.includes('--measure-baseline') &&
      (unchangedRequests !== 1 ||
        unchangedWrites !== 0 ||
        store.getSnapshot() !== prior))
  )
    throw Error('unchanged head must use a single request and zero local writes');

  let pullBlobsOnIncr = 0;
  const tBase = baseT.readFilesAt;
  baseT.readFilesAt = async (ref, paths) => {
    pullBlobsOnIncr += paths.length;
    return tBase(ref, paths);
  };
  // Note SyncEngine captured transport reference from getTransport() each call — it calls this.getTransport() per sync, returning baseT with patched readFilesAt.
  const feedForTarget = await projectFeed(store.getSnapshot().state);
  const pendingTarget = feedForTarget.items.find((x) => x.status === 'pending');
  const actions = createActions({ store });
  const incrementalStart = fake.requestLog.length;
  const t4 = performance.now();
  await actions.dismiss(pendingTarget.id, 'bench');
  const outIncr = await engine.sync();
  const incrSyncMs = performance.now() - t4;

  const rows = [
    ['parseWorkspaceFromFiles', parseMs, ''],
    ['projectFeed', projMs, `${feed.items.length} candidates`],
    ['mergeWorkspaces (disjoint edits)', mergeMs, ''],
    ['SyncEngine initial pull', initialSyncMs, `treeCalls=${treeCalls}`],
    [
      'SyncEngine unchanged',
      unchangedMs,
      `requests=${unchangedRequests}, writes=${unchangedWrites}`,
    ],
    [
      'SyncEngine incremental dismiss+sync',
      incrSyncMs,
      `pushedFiles=${outIncr.pushedFiles}, extraBlobPaths=${pullBlobsOnIncr}`,
    ],
  ];
  for (const [name, ms, note] of rows) {
    console.log(`  ${name.padEnd(36)} ${ms.toFixed(1).padStart(9)} ms   ${note}`);
  }
  console.log(`  Heap delta during parse: +${mb(heapAfterParse - heap0)} MB`);

  // Structural invariants (fail benchmark if violated)
  if (fake.requestLog.some((r) => r.url.includes('recursive=1')))
    throw new Error('recursive=1 used in benchmark');
  if (pullBlobsOnIncr !== 0)
    throw new Error('incremental dismiss triggered extra blob downloads');
  if (outIncr.pushedFiles > 5)
    throw new Error('incremental dismiss pushed too many files');
  return {
    sample,
    metrics: {
      parseMs,
      projectMs: projMs,
      mergeMs,
      initialSyncMs,
      incrSyncMs,
      heapBytes: heapAfterParse - heap0,
      peakRssBytes: process.resourceUsage().maxRSS * 1024,
      initialRequests,
      unchangedRequests,
      unchangedWrites,
      unchangedMs,
      treeCalls,
      incrementalRequests: fake.requestLog.length - incrementalStart,
      extraBlobPaths: pullBlobsOnIncr,
      pushedFiles: outIncr.pushedFiles,
    },
  };
}

const sizes = process.argv.includes('--quick')
  ? [[80, 6]]
  : [
      [1000, 200],
      [5000, 1000],
    ];
const result = [];
for (const [records, reports] of sizes) result.push(await runScale(records, reports));
const out = process.argv.indexOf('--json');
if (out >= 0)
  writeFileSync(process.argv[out + 1], JSON.stringify(result, null, 2) + '\n');
console.log('\nBenchmark structural checks all passed.');
