import test from 'node:test';
import assert from 'node:assert/strict';
import { createActions } from '../../lib/usecases.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { projectFeed } from '../../lib/domain/projection.ts';

const report = (date, title = date) => ({
  date, task: 'daily', items: [{ title, url: 'https://example.com/' + date, category: '论文', topic: 'Topics', body: 'Description' }],
});
const files = Object.fromEntries(['2026-11-30','2026-12-01'].map(date => ['inbox/'+date+'-daily.json', JSON.stringify(report(date))]));
const november = 'data/decisions/2026-11.json';
const december = 'data/decisions/2026-12.json';
const feedback = 'data/feedback.json';
const decision = { status: 'dismissed', reason: '不感兴趣', at: '2026-12-10T00:00:00.000Z', deviceId: 'A' };
function device(fake) {
  const store = createMemoryLocalStore();
  const transport = createGitHubTransport({ ownerRepo: fake.ownerRepo, token: 'synthetic', fetchImpl: fake.fetch });
  const engine = new SyncEngine({ store, getTransport: () => transport });
  return { store, engine, actions: createActions({ store, now: () => new Date(decision.at) }), feed: () => projectFeed(store.getSnapshot().state) };
}
test('restoring the last item in one month clears exactly its shard + feedback, including on a new device', async () => {
  const fake = createFakeGitHub({ initialFiles: files });
  const a = device(fake);
  await a.engine.sync();
  const [dec, nov] = (await a.feed()).items;
  const count = fake.requestLog.length;
  await a.actions.dismiss(nov.id, 'older');
  await a.actions.dismiss(dec.id, 'newer');
  assert.equal(fake.requestLog.length, count);
  await a.engine.sync();
  const before = fake.filesAtHead();
  assert.equal(JSON.parse(before[november]).items[nov.id].reason, 'older');
  const prev = fake.commitCount();
  await a.actions.restore(nov.id);
  await a.engine.sync();
  const after = fake.filesAtHead();
  assert.deepEqual(JSON.parse(after[november]), { version: 1, items: {} });
  assert.equal(before[december], after[december]);
  assert.deepEqual(Object.keys(after).filter(p => before[p] !== after[p]).sort(), [november,feedback]);
  assert.deepEqual(JSON.parse(after[feedback]).items.map(i => i.id), [dec.id]);
  assert.equal(fake.commitCount(), prev + 1);
  const b = device(fake);
  await b.engine.sync();
  assert.deepEqual((await b.feed()).items.map(i => [i.status,i.reason]), [['dismissed','newer'],['pending','']]);
  await a.engine.sync();
  assert.equal(fake.commitCount(), prev + 1, 'an empty shard stays stable');
});
test('incomplete or invalid managed files block sync without overwriting local or remote data', async () => {
  for (const [path, bad] of [
    [november, '{bad'], [november, JSON.stringify({version:1,items:{good:decision,broken:{}}})],
    [november, JSON.stringify({version:1,items:{'bad id':decision}})],
    [feedback, '[]'], ['data/aliases.json','[]'], ['data/aliases.json','{"broken":3}'],
    ['data/state.json','{oops'], ['data/tombstones.json','{bad'],
  ]) {
    const fake = createFakeGitHub({ initialFiles: files });
    const a = device(fake);
    await a.engine.sync();
    await a.actions.dismiss((await a.feed()).items[0].id,'local');
    await fake.externalCommit({ [path]: bad });
    const before = fake.commitCount();
    await assert.rejects(a.engine.sync(), /invalid|损坏|无效|缺失/i, path);
    assert.equal(fake.commitCount(), before);
    assert.equal(fake.readFileAtHead(path), bad);
    assert.notEqual(a.store.getSnapshot().meta.dirtySince, null);
    assert.equal((await a.feed()).items[0].reason,'local');
  }
});
