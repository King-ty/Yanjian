import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { makeDataset } from '../../scripts/benchmark-data.mjs';
import { formatRecord } from '../../lib/domain/records.ts';
const retry = async () => {};
async function open(fake, factory, dbName = 'one', scope = 123456) {
  const store = createIndexedDbStore({ factory, dbName });
  await store.open();
  const transport = createGitHubTransport({
    ownerRepo: fake.ownerRepo,
    token: 'fake',
    fetchImpl: fake.fetch,
  });
  const engine = new SyncEngine({
    store,
    getTransport: () => transport,
    lock: { run: (fn) => fn() },
    expectedRepoId: scope,
    sleep: retry,
  });
  const get = transport.readFilesAt;
  const requested = [];
  transport.readFilesAt = (ref, paths) => {
    requested.push(...paths);
    return get(ref, paths);
  };
  return { store, transport, engine, requested };
}
const data = () => makeDataset(80, 6);
async function stopAt(first, n) {
  const get = first.transport.readFilesAt;
  let done = 0;
  first.transport.readFilesAt = async (ref, paths) => {
    if (done >= n) throw Error('offline');
    const res = await get(ref, paths);
    done += paths.length;
    return res;
  };
  const before = first.store.getSnapshot();
  await assert.rejects(first.engine.sync(), /offline/);
  assert.equal(first.store.getSnapshot(), before);
  assert.equal(done, n);
}
test('a restart reuses only verified paths in this workspace, even when the remote advances', async () => {
  const factory = new IDBFactory();
  const fake = createFakeGitHub({ initialFiles: await data() });
  const first = await open(fake, factory);
  await first.store.transact((tx) => tx.setInterests('Offline draft'));
  await stopAt(first, 60);
  const staged = new Set(first.requested);
  const p = [...staged].find((x) => x.startsWith('records/'));
  const more = 'records/note/RECENT.md';
  const text = fake.readFileAtHead(p);
  first.store.close();
  await fake.externalCommit({
    [p]: text + '\nupdate\n',
    [more]: formatRecord({
      id: 'RECENT',
      kind: 'note',
      title: 'New',
      topic: 'Data',
      url: '',
      links: [],
      updatedAt: '2026-12-24T00:00:00.000Z',
      body: 'new',
      starred: false,
    }),
  });
  const second = await open(fake, factory);
  await second.engine.sync();
  assert.deepEqual(
    second.requested.filter((x) => staged.has(x)),
    [p],
  );
  assert.ok(second.requested.includes(more));
  assert.ok(second.store.getSnapshot().state.records.RECENT);
  assert.equal(second.store.getSnapshot().state.interests, 'Offline draft');
  assert.equal((await second.store.downloads.read([...staged])).size, 0);
  second.store.close();
});
test('wrong SHA, truncated response and a failed checkpoint preserve the previous library', async () => {
  for (const kind of ['corrupt', 'missing', 'quota']) {
    const fake = createFakeGitHub({ initialFiles: await data() });
    const factory = new IDBFactory();
    const first = await open(fake, factory);
    const before = first.store.getSnapshot();
    if (kind === 'quota')
      first.store.downloads.save = async () => {
        throw Error('quota');
      };
    else {
      const get = first.transport.readFilesAt;
      first.transport.readFilesAt = async (ref, paths) => {
        const res = await get(ref, paths);
        res.set(paths[0], kind === 'corrupt' ? 'bad' : null);
        return res;
      };
    }
    await assert.rejects(first.engine.sync(), /校验|缺失|quota/);
    assert.equal(first.store.getSnapshot(), before);
    first.store.close();
  }
});
test('a different workspace or repo cannot claim staged files, and tampered bytes are fetched again', async () => {
  const factory = new IDBFactory();
  const fake = createFakeGitHub({ initialFiles: await data() });
  const first = await open(fake, factory);
  await stopAt(first, 60);
  const received = first.requested;
  const bad = received[0];
  const swapped = received[1];
  const cache = await first.store.downloads.read(received);
  assert.equal(cache.size, 60);
  await first.store.downloads.save(
    new Map([
      [bad, { ...cache.get(bad), text: 'changed' }],
      [swapped, { ...cache.get(swapped), scope: 'other' }],
    ]),
  );
  first.store.close();
  const separate = await open(fake, factory, 'two');
  await separate.engine.sync();
  assert.ok(separate.requested.length >= 80);
  separate.store.close();
  const second = await open(fake, factory);
  await second.engine.sync();
  assert.deepEqual(
    second.requested.filter((p) => received.includes(p)).sort(),
    [bad, swapped].sort(),
  );
  second.store.close();
});
