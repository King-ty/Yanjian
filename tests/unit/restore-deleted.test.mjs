import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createActions } from '../../lib/usecases.ts';
import { formatRecord } from '../../lib/domain/records.ts';

test('deleted formal records can be listed from backup snapshots, restored in UI, and synced back to remote', async () => {
  const rec = {
    id: 'Rdel', kind: 'note', title: 'Important note to delete', topic: 'RL',
    url: 'https://example.com/del', starred: true, updatedAt: '2026-12-25T08:00:00.000Z', links: [], body: 'Full body content preserved in backups',
  };
  const fake = createFakeGitHub({
    initialFiles: {
      'records/note/Rdel.md': formatRecord(rec),
      'data/desk.json': JSON.stringify({ version: 1, entries: [rec] }) + '\n',
      'data/state.json': '{"version":1,"order":["Rdel"]}\n',
      'interests.md': '# Reading interests\n',
    },
  });
  const store = createIndexedDbStore({ factory: new IDBFactory(), dbName: 'restore-' + Math.random() });
  await store.open();
  const transport = createGitHubTransport({ ownerRepo: fake.ownerRepo, token: 'tok', fetchImpl: fake.fetch });
  const engine = new SyncEngine({ store, getTransport: () => transport, lock: { run: (w) => w() }, sleep: async () => {} });
  const actions = createActions({ store, deviceId: 'test-dev' });

  await engine.sync();
  await actions.deleteRecord('Rdel');
  await engine.sync();
  assert.equal(fake.readFileAtHead('records/note/Rdel.md'), null, 'deleted on remote with tombstone');
  assert.equal(store.getSnapshot().state.records.Rdel, undefined);

  const deleted = await actions.listDeletedRecords();
  assert.equal(deleted.length, 1);
  assert.equal(deleted[0].record?.title, 'Important note to delete');
  assert.equal(deleted[0].record?.body, 'Full body content preserved in backups');

  const restored = await actions.restoreDeletedRecord('Rdel');
  assert.equal(restored, true);
  assert.ok(store.getSnapshot().state.records.Rdel, 'record back in local state');
  assert.equal(store.getSnapshot().state.tombstones.Rdel, undefined, 'tombstone removed');

  await engine.sync();
  assert.ok(fake.readFileAtHead('records/note/Rdel.md')?.includes('Full body content preserved in backups'), 'restored record pushed to remote');
  assert.deepEqual(await actions.listDeletedRecords(), [], 'deleted list empty after restore');
});
