import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeWorkspaces, pinConflictsForPush } from '../../lib/sync/merge.ts';
import { emptyWorkspace } from '../../lib/domain/workspace.ts';

const rec = (id, over = {}) => ({
  id,
  kind: 'note',
  title: 'Title ' + id,
  topic: 'RL',
  url: 'https://example.com/' + id,
  starred: false,
  updatedAt: '2026-12-20T00:00:00.000Z',
  links: [],
  body: 'body ' + id,
  ...over,
});

function stateWith(over) {
  return { ...emptyWorkspace(), ...over };
}

test('three-way record merge combines non-overlapping edits and union of link sets', () => {
  const q = rec('Q1', { kind: 'question' });
  const base = stateWith({ records: { Q1: q, R1: rec('R1', { links: ['Q1'] }) } });
  const local = stateWith({ records: { Q1: q, R1: rec('R1', { title: 'Local title', links: ['Q1'] }) } });
  const remote = stateWith({
    records: { Q1: q, R1: rec('R1', { topic: 'Agents', body: 'remote body', links: [] }) },
  });

  const res = mergeWorkspaces(base, local, remote);
  assert.equal(res.conflicts.length, 0);
  assert.equal(res.state.records.R1.title, 'Local title');
  assert.equal(res.state.records.R1.topic, 'Agents');
  assert.equal(res.state.records.R1.body, 'remote body');
  assert.deepEqual(res.state.records.R1.links, []);
});

test('conflicting field edits create conflict and pinConflictsForPush never leaks local choice', () => {
  const b = stateWith({ records: { R1: rec('R1', { body: 'base' }) } });
  const l = stateWith({ records: { R1: rec('R1', { body: 'local body' }) } });
  const r = stateWith({ records: { R1: rec('R1', { body: 'remote body' }) } });

  const res = mergeWorkspaces(b, l, r);
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0].id, 'records:R1');
  const masked = pinConflictsForPush(res.state, r, res.conflicts);
  assert.equal(masked.records.R1.body, 'remote body', 'outgoing push pinned to remote while conflict unresolved');
});

test('tombstone delete vs concurrent edit is conflict, delete vs untouched deletes cleanly, no resurrection', () => {
  const base = stateWith({ records: { R1: rec('R1') } });

  // Delete vs untouched -> delete wins, tombstone retained.
  const delOnlyL = stateWith({ tombstones: { R1: { id: 'R1', kind: 'note', deletedAt: '2026-12-25T01:00:00.000Z', deviceId: 'd1' } } });
  const keepR = stateWith({ records: { R1: rec('R1') } });
  const m1 = mergeWorkspaces(base, delOnlyL, keepR);
  assert.equal(m1.state.records.R1, undefined);
  assert.ok(m1.state.tombstones.R1);
  assert.equal(m1.conflicts.length, 0);

  // Delete vs concurrent edit -> conflict with both versions.
  const editR = stateWith({ records: { R1: rec('R1', { body: 'edited concurrently' }) } });
  const m2 = mergeWorkspaces(base, delOnlyL, editR);
  assert.equal(m2.conflicts.length, 1);
  assert.equal(m2.conflicts[0].collection, 'records');
  const masked2 = pinConflictsForPush(m2.state, editR, m2.conflicts);
  assert.ok(masked2.records.R1, 'remote edited record is not silently deleted while conflict open');
});

test('decisions: same dismiss with different reason tags merges tags; dismiss vs restore conflicts', () => {
  const d = (reason, at = '2026-12-25T02:00:00.000Z') => ({ status: 'dismissed', reason, at, deviceId: 'x' });
  const cid = 'AUTO-2026-12-25-daily-0123456789abcdef';
  const base = stateWith({ decisions: { [cid]: d('太浅') } });
  const local = stateWith({ decisions: { [cid]: d('太浅、已看过', '2026-12-25T03:00:00.000Z') } });
  const remote = stateWith({ decisions: { [cid]: d('太浅、重复', '2026-12-25T03:30:00.000Z') } });
  const m = mergeWorkspaces(base, local, remote);
  assert.equal(m.conflicts.length, 0);
  assert.ok(m.state.decisions[cid].reason.includes('已看过'));

  const lRestored = stateWith({ decisions: {} });
  const rChanged = stateWith({ decisions: { [cid]: d('太旧') } });
  const m2 = mergeWorkspaces(base, lRestored, rChanged);
  assert.equal(m2.conflicts.length, 1);
  assert.equal(m2.conflicts[0].collection, 'decisions');
});
