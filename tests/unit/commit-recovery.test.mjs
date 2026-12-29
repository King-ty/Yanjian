import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { pendingCommit } from '../../lib/sync/commit-recovery.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';

async function session(t) {
  const fake = createFakeGitHub({ initialFiles: { 'interests.md': 'original' } });
  const transport = createGitHubTransport({
    ownerRepo: fake.ownerRepo,
    token: 'test-github-token',
    fetchImpl: fake.fetch,
  });
  const factory = new IDBFactory();
  const dbName = 'recovery-' + crypto.randomUUID();
  let store;
  const open = async () => {
    store?.close();
    store = createIndexedDbStore({ factory, dbName });
    await store.open();
    return new SyncEngine({
      store,
      getTransport: () => transport,
      lock: { run: (work) => work() },
      sleep: async () => {},
    });
  };
  t.after(() => store?.close());
  const edit = (text) => store.transact((tx) => tx.setInterests(text));
  const engine = await open();
  await engine.sync();
  await edit('first');
  fake.hooks.dropResponseAfterCommit = true;
  await assert.rejects(engine.sync(), (e) => e.kind === 'retry');
  assert.equal(fake.readFileAtHead('interests.md'), 'first');
  assert.equal(store.getSnapshot().meta.unverifiedOps.length, 1);
  return {
    fake,
    transport,
    edit,
    open,
    snapshot: () => store.getSnapshot(),
    meta: (change) => store.transact((tx) => tx.updateMeta(change)),
  };
}

for (const next of ['third', 'original']) {
  test(
    'lost reply then further edits survive a restart including a revert to ' + next,
    async (t) => {
      const { fake, transport, edit, open, snapshot } = await session(t);
      const accepted = fake.head();
      const count = fake.commitCount();
      await edit('second');
      await edit(next);
      const engine = await open();
      const find = transport.findCommitByOpId;
      transport.findCommitByOpId = (ref, op) => {
        assert.equal(ref, accepted);
        return find(ref, op);
      };
      const result = await engine.sync();
      assert.equal(result.conflictCount, 0);
      assert.equal(fake.readFileAtHead('interests.md'), next);
      assert.equal(fake.commitCount(), count + 1);
      assert.equal(snapshot().state.interests, next);
      assert.equal(snapshot().meta.pendingCommit, undefined);
      assert.deepEqual(snapshot().meta.unverifiedOps, []);
      assert.equal(snapshot().meta.pendingEdits, 0);
      assert.equal((await engine.sync()).pushedFiles, 0);
    },
  );
}

test('a concurrent edit after the lost reply still conflicts, even if it restores the old value', async (t) => {
  const { fake, transport, edit, open, snapshot } = await session(t);
  const accepted = fake.head();
  await edit('mine');
  await fake.externalCommit({ 'interests.md': 'original' });
  const engine = await open();
  const read = transport.readFilesAt;
  const reads = [];
  transport.readFilesAt = (sha, paths) => {
    if (sha === accepted) {
      reads.push(paths);
      if (reads.length === 1) throw Error('historical read failed');
    }
    return read(sha, paths);
  };
  await assert.rejects(engine.sync(), /historical read failed/);
  assert.ok(snapshot().meta.pendingCommit);
  assert.equal(snapshot().meta.unverifiedOps.length, 1);
  assert.equal(snapshot().state.interests, 'mine');
  const out = await engine.sync();
  assert.equal(out.conflictCount, 1);
  assert.deepEqual(reads, [['interests.md'], ['interests.md']]);
  const [c] = snapshot().conflicts;
  assert.deepEqual([c.base, c.local, c.remote], ['first', 'mine', 'original']);
  assert.equal(fake.readFileAtHead('interests.md'), 'original');
  assert.equal(snapshot().meta.pendingCommit, undefined);
  assert.deepEqual(snapshot().meta.unverifiedOps, []);
});

test('a different remote field and a later local edit both survive recovery', async (t) => {
  const { fake, edit, open, snapshot } = await session(t);
  await edit('later');
  await fake.externalCommit({
    'data/aliases.json': JSON.stringify({ previous: 'linked' }),
  });
  const engine = await open();
  const out = await engine.sync();
  assert.equal(out.conflictCount, 0);
  assert.equal(fake.readFileAtHead('interests.md'), 'later');
  assert.deepEqual(snapshot().state.aliases, { previous: 'linked' });
});

test('an operation ID on its own cannot vouch for different content', async (t) => {
  const { fake, edit, open, snapshot } = await session(t);
  const opId = snapshot().meta.unverifiedOps[0];
  await edit('local');
  await fake.externalCommit({ 'interests.md': 'other' }, 'Yanjian-Op-ID: ' + opId);
  const out = await (await open()).sync();
  assert.equal(out.conflictCount, 1);
  assert.equal(fake.readFileAtHead('interests.md'), 'other');
  assert.equal(snapshot().state.interests, 'local');
});

test('a second missing reply replaces the proof and leaves the newest edit pending', async (t) => {
  const { fake, edit, open, snapshot } = await session(t);
  const first = snapshot().meta.pendingCommit;
  assert.deepEqual(Object.keys(first).sort(), ['digest', 'opId']);
  const engine = await open();
  await edit('second');
  fake.hooks.dropResponseAfterCommit = true;
  await assert.rejects(engine.sync(), (e) => e.kind === 'retry');
  const second = snapshot().meta.pendingCommit;
  assert.notEqual(second.opId, first.opId);
  assert.notEqual(second.digest, first.digest);
  assert.deepEqual(snapshot().meta.unverifiedOps, [second.opId]);
  await edit('third');
  assert.equal((await (await open()).sync()).conflictCount, 0);
  assert.equal(fake.readFileAtHead('interests.md'), 'third');
});

test('recovery is scoped, order independent and includes record deletions', async () => {
  const path = 'records/note/N1.md';
  const files = new Map([
    [path, 'one'],
    ['interests.md', 'two'],
    ['data/state.json', 'three'],
  ]);
  const verify = (scope, files, changes) => pendingCommit(scope, 'op', files, changes);
  const proof = await verify('scope', files, [
    { path, content: null },
    { path: 'data/desk.json', content: 'generated' },
  ]);
  const expected = new Map([
    ['data/state.json', 'three'],
    ['interests.md', 'two'],
  ]);
  assert.deepEqual(proof, await verify('scope', expected, []));
  assert.notDeepEqual(proof, await verify('scope', files, []));
  assert.notDeepEqual(proof, await verify('other', expected, []));
});

test('a mismatched proof for an earlier commit cannot mask a competing edit', async (t) => {
  const { fake, edit, open, snapshot, meta } = await session(t);
  await meta({
    pendingCommit: { ...snapshot().meta.pendingCommit, digest: 'damaged' },
  });
  await edit('mine');
  await fake.externalCommit({ 'interests.md': 'other' });
  const out = await (await open()).sync();
  assert.equal(out.conflictCount, 1);
  assert.equal(snapshot().conflicts[0].base, 'original');
  assert.equal(fake.readFileAtHead('interests.md'), 'other');
});
