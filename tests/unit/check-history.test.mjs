import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCheck,
  readCheckHistory,
  isCheckSuccess,
} from '../../lib/domain/check-history.ts';

const at = Date.UTC(2026, 3, 1),
  row = { at, ms: 412, result: 'no-new', found: 0, status: 200 };
test('watch history accepts only normalized metadata and keeps the most recent twenty', () => {
  const poison = 'SYNTHETIC_UNSAFE';
  const rows = Array.from({ length: 21 }, (_, i) => ({
    ...row,
    at: at - i,
    token: poison,
    raw: { owner: poison },
  }));
  const history = readCheckHistory(rows);
  assert.equal(history.length, 20);
  assert.deepEqual(history[0], row);
  assert.equal(history.at(-1).at, at - 19);
  assert.ok(!JSON.stringify(history).includes(poison));
  assert.deepEqual(readCheckHistory(undefined), []);
  assert.deepEqual(readCheckHistory([null, {}, row]), [row]);
  for (const invalid of [
    null,
    '',
    [],
    true,
    {},
    { result: poison },
    { at: 0 },
    { at: 1e16 },
    { ms: -1 },
    { ms: 3.1 },
    { ms: 90000000 },
    { found: -1 },
    { found: 1e12 },
    { status: 88 },
    { status: Infinity },
    { status: 600 },
    { status: '200' },
  ]) {
    assert.equal(
      parseCheck(
        invalid === null ||
          Array.isArray(invalid) ||
          typeof invalid !== 'object' ||
          Object.keys(invalid).length === 0
          ? invalid
          : { ...row, ...invalid },
      ),
      null,
    );
  }
  for (const result of ['baseline', 'no-new', 'notified', 'foreground-no-notify'])
    assert.ok(isCheckSuccess(result));
  for (const result of [
    'unauthorized',
    'limited',
    'incomplete',
    'fetch-failed',
    'not-configured',
    'disabled',
    'notify-blocked',
    'credential-unavailable',
    'unsupported',
  ]) {
    assert.ok(!isCheckSuccess(result));
    assert.ok(parseCheck({ ...row, result, status: 0 }));
  }
});
