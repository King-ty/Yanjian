import test from 'node:test';
import assert from 'node:assert/strict';

import { createActions } from '../../lib/usecases.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { emptyWorkspace } from '../../lib/domain/workspace.ts';

function rec(id, kind = 'note', extra = {}) {
  return {
    id,
    kind,
    title: 'Title ' + id,
    topic: 'T',
    url: 'https://example.com/' + id,
    starred: false,
    updatedAt: '2026-12-25T00:00:00.000Z',
    links: [],
    body: 'Body ' + id,
    ...extra,
  };
}

function seedState(records = {}, extra = {}) {
  const st = emptyWorkspace();
  return {
    ...st,
    records,
    ...extra,
  };
}

test('dismiss trims reason, setReason alias, accept link/kind rules and saveRecord kind immutability', async () => {
  const store = createMemoryLocalStore();
  const calls = [];
  const actions = createActions({
    store,
    onLocalEdit: () => calls.push('edit'),
    now: () => new Date('2026-12-25T12:00:00.000Z'),
    deviceId: 'dev-1',
  });

  await assert.rejects(actions.dismiss('bad id with spaces!'), /Invalid candidate id/);
  await actions.dismiss('C1', '  太浅  ' + 'x'.repeat(60));
  const d = store.getSnapshot().state.decisions.C1;
  assert.equal(d.status, 'dismissed');
  assert.equal(d.reason.length, 40);
  assert.equal(d.deviceId, 'dev-1');

  await actions.setReason('C1', '重复');
  assert.equal(store.getSnapshot().state.decisions.C1.reason, '重复');
  await actions.restore('C1');
  assert.equal(store.getSnapshot().state.decisions.C1, undefined);

  // Seed question Q1 via accept with category 论文 -> kind paper; category other -> note.
  const qid = await actions.accept({ id: 'Q1', category: '其他', title: 'Question One', topic: 'Agents', url: '', body: 'q body' });
  assert.equal(qid, 'Q1');
  assert.equal(store.getSnapshot().state.records.Q1.kind, 'note');
  // Turn Q1 into question for link targets.
  await store.transact((tx) => tx.putRecord(rec('Q1', 'question', { title: 'Real Question' })));

  // Paper default kind from 论文 + about link default.
  await actions.accept(
    { id: 'P1', category: '论文', title: 'Paper', topic: '', url: 'https://arxiv.org/abs/2601.1', body: 'abs', about: 'Q1' },
    {},
  );
  assert.equal(store.getSnapshot().state.records.P1.kind, 'paper');
  assert.deepEqual(store.getSnapshot().state.records.P1.links, ['Q1']);

  // Explicit overrides.links wins over item.about; starred override honored.
  await actions.accept(
    { id: 'P2', category: '论文', title: 'P2', topic: '', url: '', body: 'b', about: 'Q1' },
    { links: [], starred: true, kind: 'idea' },
  );
  assert.equal(store.getSnapshot().state.records.P2.kind, 'idea');
  assert.deepEqual(store.getSnapshot().state.records.P2.links, []);
  assert.equal(store.getSnapshot().state.records.P2.starred, true);

  // Invalid links: self-link, non-question target, >32 links.
  await assert.rejects(
    actions.accept({ id: 'SELF', category: '笔记', title: 's', topic: '', url: '', body: '' }, { links: ['SELF'] }),
    /指向自身/,
  );
  await assert.rejects(
    actions.accept({ id: 'BADL', category: '笔记', title: 's', topic: '', url: '', body: '' }, { links: ['P1'] }),
    /必须是已收录的研究问题/,
  );
  await assert.rejects(
    actions.saveRecord(rec('MORE', 'note', { links: Array.from({ length: 33 }, (_, i) => 'L' + i) })),
    /上限/,
  );
  // Invalid record (blank title after trim).
  await assert.rejects(
    actions.accept({ id: 'BLANK', category: '笔记', title: '   ', topic: '', url: '', body: '' }),
    /收录字段不合法/,
  );

  // saveRecord cannot change kind of existing record; trims title; cleans tombstone & decision.
  await actions.dismiss('REC1', 'old');
  await actions.saveRecord(rec('REC1', 'note', { title: '  Clean Title  ' }));
  assert.equal(store.getSnapshot().state.records.REC1.title, 'Clean Title');
  assert.equal(store.getSnapshot().state.decisions.REC1, undefined);
  await assert.rejects(actions.saveRecord(rec('REC1', 'paper')), /不可修改/);

  // toggleStar existing and missing.
  await actions.toggleStar('REC1');
  assert.equal(store.getSnapshot().state.records.REC1.starred, true);
  await assert.rejects(actions.toggleStar('NOPE'), /记录不存在/);
  assert.ok(calls.length >= 6);
});

test('deleteRecord cleans backlinks and writes tombstone; listDeletedRecords and restoreDeletedRecord edge branches', async () => {
  const store = createMemoryLocalStore();
  const actions = createActions({ store, now: () => new Date('2026-12-25T12:00:00.000Z') });
  await store.transact((tx) => {
    tx.putRecord(rec('Q1', 'question'));
    tx.putRecord(rec('N1', 'note', { links: ['Q1'] }));
    tx.putRecord(rec('N2', 'note', { links: [] }));
  });

  // Deleting non-existent id is a no-op (returns undefined).
  assert.equal(await actions.deleteRecord('MISSING'), undefined);

  // Delete Q1 -> N1's backlink removed, tombstone created, forced backup saved.
  await actions.deleteRecord('Q1');
  assert.deepEqual(store.getSnapshot().state.records.N1.links, []);
  assert.equal(store.getSnapshot().state.tombstones.Q1.kind, 'question');
  assert.ok(store.getSnapshot().state.records.Q1 === undefined);

  // Also delete N1 with NO links anywhere else, then delete another item so we get >1 backups.
  await actions.deleteRecord('N1');

  // Tombstone whose record still exists must be filtered out of listDeletedRecords.
  await store.transact((tx) => tx.putTombstone({ id: 'N2', kind: 'note', deletedAt: '2026-12-25T01:00:00.000Z', deviceId: 'd' }));

  // Wrap readBackup so the first backup returns null (exercises !snapState continue branch).
  const origRead = store.readBackup.bind(store);
  let first = true;
  store.readBackup = async (id) => {
    if (first) { first = false; return null; }
    return origRead(id);
  };

  const deleted = await actions.listDeletedRecords();
  const ids = deleted.map((d) => d.tombstone.id).sort();
  assert.deepEqual(ids, ['N1', 'Q1']);
  assert.ok(deleted.every((d) => d.record && d.record.id === d.tombstone.id));
  assert.equal(deleted.some((d) => d.tombstone.id === 'N2'), false, 'live record tombstone excluded');

  // Restore N1 (its link Q1 is now deleted -> liveLinks filtered out -> links becomes []).
  assert.equal(await actions.restoreDeletedRecord('N1'), true);
  assert.equal(store.getSnapshot().state.records.N1 !== undefined, true);
  assert.deepEqual(store.getSnapshot().state.records.N1.links, []);
  assert.equal(store.getSnapshot().state.tombstones.N1, undefined);

  // Restore unknown id -> false; tombstone without backup content -> false.
  assert.equal(await actions.restoreDeletedRecord('NO_SUCH'), false);
  await store.transact((tx) => tx.putTombstone({ id: 'NO_BACKUP', kind: 'idea', deletedAt: '2026-12-25T02:00:00.000Z', deviceId: 'd' }));
  assert.equal(await actions.restoreDeletedRecord('NO_BACKUP'), false);
  assert.deepEqual(await store.getSnapshot().state.records['NO_BACKUP'], undefined);

  // Deleting a question when another record STILL links to it cleans backlink (N2 linking Q2).
  await store.transact((tx) => tx.putRecord(rec('Q2', 'question')));
  await store.transact((tx) => tx.putRecord(rec('N3', 'note', { links: ['Q2'] })));
  await actions.deleteRecord('Q2');
  assert.deepEqual(store.getSnapshot().state.records.N3.links, []);
});

test('saveIntegrations/saveInterests validation and project()', async () => {
  const store = createMemoryLocalStore();
  let notified = 0;
  const actions = createActions({ store, onLocalEdit: () => notified++ });
  await assert.rejects(actions.saveIntegrations({ version: 99 }), /格式不正确/);
  await assert.rejects(actions.saveInterests('x'.repeat(256 * 1024 + 1)), /内容过长/);
  await assert.rejects(actions.saveInterests(null), /内容过长/);
  await actions.saveInterests('# Topics');
  assert.equal(store.getSnapshot().state.interests, '# Topics');
  const feed = await actions.project();
  assert.ok(Array.isArray(feed.items));
  assert.ok(notified >= 1);
});

test('resolveConflict covers records/decisions/aliases/preferences/manual/null/default branches', async () => {
  const rLocal = rec('R1', 'note', { title: 'Local title', links: ['Q_MISSING', 'Q_LIVE'] });
  const baseState = seedState({
    Q_LIVE: rec('Q_LIVE', 'question'),
  }, {
    aliases: { A_KEEP: 'old-alias', A_DEL: 'gone' },
    interests: 'base interests',
    decisions: { D1: { status: 'dismissed', reason: 'base', at: '2026-01-01', deviceId: 'd' }, D2: { status: 'dismissed', reason: 'd2', at: 't', deviceId: 'd' } },
  });

  const conflicts = [
    { id: 'c-rec-local', collection: 'records', entityId: 'R1', base: rec('R1'), local: rLocal, remote: rec('R1', 'note', { title: 'Remote' }) },
    { id: 'c-rec-remote-null', collection: 'records', entityId: 'R_DEL', base: rec('R_DEL', 'paper'), local: rec('R_DEL'), remote: null },
    { id: 'c-rec-fallback-kind', collection: 'records', entityId: 'R_KIND', base: null, local: null, remote: null },
    { id: 'c-rec-manual', collection: 'records', entityId: 'R_MAN', base: null, local: null, remote: null },
    { id: 'c-rec-invalid', collection: 'records', entityId: 'R_BAD', base: null, local: rec('R_BAD', 'note', { title: '' }), remote: null },
    { id: 'c-dec-local', collection: 'decisions', entityId: 'D1', base: null, local: { status: 'dismissed', reason: 'loc', at: 't', deviceId: 'x' }, remote: null },
    { id: 'c-dec-del', collection: 'decisions', entityId: 'D2', base: null, local: null, remote: null },
    { id: 'c-dec-manual', collection: 'decisions', entityId: 'D3', base: null, local: null, remote: null },
    { id: 'c-alias-local', collection: 'aliases', entityId: 'A_KEEP', base: null, local: 'mapped-1', remote: null },
    { id: 'c-alias-del', collection: 'aliases', entityId: 'A_DEL', base: null, local: null, remote: null },
    { id: 'c-pref-local', collection: 'preferences', entityId: 'interests', base: null, local: 'local interests', remote: null },
    { id: 'c-pref-default', collection: 'preferences', entityId: 'interests2', base: null, local: null, remote: null },
    { id: 'c-tomb-default', collection: 'tombstones', entityId: 'T1', base: null, local: null, remote: null },
  ];

  // Empty conflicts store -> resolve unknown id is a no-op.
  const store = createMemoryLocalStore({ state: baseState, conflicts: [] });
  const actions = createActions({ store, now: () => new Date('2026-12-25T13:00:00.000Z') });
  assert.equal(await actions.resolveConflict('missing', 'local'), undefined);

  const store2 = createMemoryLocalStore({ state: baseState, conflicts });
  const a2 = createActions({ store: store2, now: () => new Date('2026-12-25T13:00:00.000Z'), deviceId: 'dev-x' });

  await a2.resolveConflict('c-rec-local', 'local');
  assert.equal(store2.getSnapshot().state.records.R1.title, 'Local title');
  assert.deepEqual(store2.getSnapshot().state.records.R1.links, ['Q_LIVE'], 'dead links filtered in conflict resolution');

  await a2.resolveConflict('c-rec-remote-null', 'remote');
  assert.equal(store2.getSnapshot().state.records.R_DEL, undefined);
  assert.equal(store2.getSnapshot().state.tombstones.R_DEL.kind, 'paper');

  // Choice 'local' when local is null and base null -> kind fallback 'note' and record deleted/tombstoned.
  await a2.resolveConflict('c-rec-fallback-kind', 'local');
  assert.equal(store2.getSnapshot().state.tombstones.R_KIND.kind, 'note');

  await a2.resolveConflict('c-rec-manual', { record: rec('R_MAN', 'idea', { title: 'Merged', links: ['Q_LIVE'] }) });
  assert.equal(store2.getSnapshot().state.records.R_MAN.title, 'Merged');
  assert.equal(store2.getSnapshot().state.records.R_MAN.kind, 'idea');

  // Invalid merged record throws and leaves store conflict intact (transaction rolled back).
  await assert.rejects(a2.resolveConflict('c-rec-invalid', 'local'), /合并后的记录字段不合法/);
  assert.ok(store2.getSnapshot().conflicts.some((c) => c.id === 'c-rec-invalid'));

  await a2.resolveConflict('c-dec-local', 'local');
  assert.equal(store2.getSnapshot().state.decisions.D1.reason, 'loc');
  await a2.resolveConflict('c-dec-del', 'remote');
  assert.equal(store2.getSnapshot().state.decisions.D2, undefined);

  await a2.resolveConflict('c-dec-manual', { decision: { status: 'dismissed', reason: 'manual', at: 't', deviceId: 'd' } });
  assert.equal(store2.getSnapshot().state.decisions.D3.reason, 'manual');

  await a2.resolveConflict('c-alias-local', 'local');
  assert.equal(store2.getSnapshot().state.aliases.A_KEEP, 'mapped-1');
  await a2.resolveConflict('c-alias-del', 'remote');
  assert.equal(store2.getSnapshot().state.aliases.A_DEL, undefined);

  await a2.resolveConflict('c-pref-local', 'local');
  assert.equal(store2.getSnapshot().state.interests, 'local interests');
  await a2.resolveConflict('c-pref-default', { record: rec('X') });
  assert.equal(store2.getSnapshot().state.interests, '# Reading interests\n', 'null conflict.base falls back to default interests');

  await assert.rejects(a2.resolveConflict('c-tomb-default', 'local'), /该类型冲突请直接选择本机或远端版本/);
});
