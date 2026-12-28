import { createIndexedDbStore } from '../lib/platform/web-store.ts';
import { createAppFacade } from '../lib/app/app-facade.ts';
import { createMemoryLocalStore } from '../lib/platform/memory-store.ts';
import { createCredentialStore } from '../lib/platform/credentials.ts';
import { emptyWorkspace } from '../lib/domain/workspace.ts';

const mem = () => {
  const m = new Map();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
  };
};
export function makeReports(count) {
  const reports = {};
  for (let i = 0; i < count; i += 8) {
    const task = 'agent-source' + i / 8;
    const report = {
      date: '2026-12-25',
      task,
      items: Array.from({ length: Math.min(8, count - i) }, (_, j) => ({
        title: 'Paper ' + (i + j),
        topic: 'Review',
        category: '论文',
        body: '摘要 ' + (i + j),
        url: 'https://example.com/papers/' + (i + j),
      })),
    };
    reports['inbox/' + report.date + '-' + task + '.json'] = report;
  }
  return reports;
}
export function createBenchFacade(store) {
  const storage = mem();
  const platform = {
    kind: 'web',
    workspace: store,
    credentials: createCredentialStore({ local: storage, session: mem() }),
    fetch() {
      throw Error('No network expected');
    },
    openExternal() {},
    downloadFile() {},
    syncLock: { run: (fn) => fn() },
    now: () => 1735200000000,
  };
  return createAppFacade({ platform, storage });
}
export async function profile(count, steps = 3, device = 'memory') {
  const reports = makeReports(count);
  const store =
    device === 'memory'
      ? createMemoryLocalStore({ state: { ...emptyWorkspace(), reports } })
      : createIndexedDbStore({ dbName: 'yj-benchmark-' + crypto.randomUUID() });
  if (device !== 'memory') {
    await store.open();
    await store.transact(
      (tx) => {
        for (const [path, r] of Object.entries(reports)) tx.addReport(path, r);
      },
      { remote: true },
    );
  }
  const facade = createBenchFacade(store);
  let calls = 0,
    changes = 0;
  const subtle = crypto.subtle,
    original = subtle.digest;
  const t0 = performance.now();
  let dispose;
  subtle.digest = function (...args) {
    calls++;
    return original.apply(subtle, args);
  };
  try {
    dispose = await facade.start();
    // A completed initial projection may be followed by a queued refresh.
    const coldMs = performance.now() - t0;
    const coldDigests = calls;
    const feed = () => facade.getState().feed;
    if (feed().counts.total !== count) throw new Error('Candidate count mismatch');
    const result = [];
    for (let step = 0; step < steps; step++) {
      const item = feed().items.find((i) => i.status === 'pending');
      let last = feed();
      let done;
      let timer;
      const completed = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Feed refresh timed out')), 30000);
        done = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      const unsub = facade.subscribe(() => {
        const current = feed();
        if (current !== last) {
          changes++;
          last = current;
        }
        if (current.items.find((i) => i.id === item.id)?.status === 'dismissed') done();
      });
      calls = 0;
      changes = 0;
      const start = performance.now();
      await facade.actions.dismiss(item.id, '无新意');
      await completed;
      const ms = performance.now() - start;
      await new Promise((resolve) => setTimeout(resolve, 0));
      result.push({ ms, hashes: calls, refreshes: changes });
      unsub();
    }
    return { device, candidates: count, coldMs, coldDigests, operations: result };
  } finally {
    subtle.digest = original;
    dispose?.();
  }
}
