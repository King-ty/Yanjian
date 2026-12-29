import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyncReceipt } from '../../lib/app/sync-receipt.ts';

test('only counters and confirmation times persist, separately for each workspace', () => {
  const m = new Map();
  let writes = 0;
  const s = {
    getItem: (k) => m.get(k),
    setItem: (k, v) => {
      writes++;
      m.set(k, v);
    },
  };
  const a = createSyncReceipt(s, 'a');
  a.update(0, 8);
  assert.equal(writes, 0);
  a.update(4, 8);
  const reload = createSyncReceipt(s, 'a');
  const result = reload.read();
  assert.deepEqual(result.staged, { done: 4, total: 8 });
  result.staged.done = 8;
  assert.equal(reload.read().staged.done, 4);
  assert.deepEqual(createSyncReceipt(s, 'b').read(), { lastSuccess: 0, staged: null });
  reload.confirm(100, false);
  assert.equal(writes, 2);
  const saved = createSyncReceipt(s, 'a');
  assert.deepEqual(saved.read(), { lastSuccess: 100, staged: null });
  saved.confirm(200, true);
  assert.equal(writes, 2);
  assert.equal(saved.read().lastSuccess, 200);
  assert.equal(createSyncReceipt(s, 'a').read().lastSuccess, 100);
});
test('invalid counters, impossible dates and storage failures never change sync behavior', () => {
  const s = {
    getItem: () => '{',
    setItem: () => {
      throw Error('full');
    },
  };
  const a = createSyncReceipt(s, 'a');
  a.update(1, 3);
  assert.equal(a.read().staged.done, 1);
  const bad = createSyncReceipt(
    {
      getItem: () =>
        JSON.stringify({ lastSuccess: 1e20, staged: { done: 3, total: 1 } }),
    },
    'b',
  );
  assert.deepEqual(bad.read(), { lastSuccess: 0, staged: null });
  createSyncReceipt().confirm(100, false);
});
