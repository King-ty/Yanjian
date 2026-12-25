import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createActions } from '../../lib/usecases.ts';
import { formatRecord } from '../../lib/domain/records.ts';

test('manual edited merge of conflicting record body propagates cleanly to remote and other device', async () => {
  const r0 = { id: 'N1', kind: 'note', title: 'T', topic: 'A', url: 'https://example.com/n', starred: false, updatedAt: '2026-12-25T01:00:00.000Z', links: [], body: 'base' };
  const fake = createFakeGitHub({ initialFiles: {
    'records/note/N1.md': formatRecord(r0),
    'data/desk.json': JSON.stringify({ version: 1, entries: [r0] }) + '\n',
    'data/state.json': '{"version":1,"order":["N1"]}\n',
  } });
  const mk = async (id) => {
    const store = createIndexedDbStore({ factory: new IDBFactory(), dbName: id + Math.random() });
    await store.open();
    const t = createGitHubTransport({ ownerRepo: fake.ownerRepo, token: 'tok', fetchImpl: fake.fetch });
    const engine = new SyncEngine({ store, getTransport: () => t, lock: { run: (w) => w() }, sleep: async () => {} });
    const actions = createActions({ store, deviceId: id });
    await engine.sync();
    return { store, engine, actions };
  };

  const d1 = await mk('d1');
  const d2 = await mk('d2');
  await d1.actions.saveRecord({ ...d1.store.getSnapshot().state.records.N1, body: 'LOCAL: alpha' });
  await d2.actions.saveRecord({ ...d2.store.getSnapshot().state.records.N1, body: 'REMOTE: beta' });
  await d1.engine.sync();
  await d2.engine.sync(); // d2 pulls d1 change -> body conflict, masked from push

  const conflicts = d2.store.getSnapshot().conflicts;
  assert.equal(conflicts.length, 1);
  const local = conflicts[0].local;
  const remote = conflicts[0].remote;

  // User edits a manual combined body merging both texts, and invalid link gets filtered safely.
  const combined = local.body + '\n\n---\n\n' + remote.body;
  await d2.actions.resolveConflict(conflicts[0].id, {
    record: { ...remote, title: 'Merged title', body: combined, links: ['NONEXISTENT_QUESTION'] },
  });
  assert.equal(d2.store.getSnapshot().conflicts.length, 0);

  for (let r = 0; r < 3; r++) { await d1.engine.sync(); await d2.engine.sync(); }
  assert.ok(fake.readFileAtHead('records/note/N1.md').includes('REMOTE: beta\n\n---\n\nLOCAL: alpha'));
  assert.equal(d1.store.getSnapshot().state.records.N1.title, 'Merged title');
  assert.deepEqual(d1.store.getSnapshot().state.records.N1.links, []);
});
