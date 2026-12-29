import test from 'node:test';
import assert from 'node:assert/strict';
import { failureLines } from '../../scripts/tap-failures.mjs';

const file = 'tests/unit/alpha.test.mjs';

test('a failure before a long passing tail keeps its location without local values', () => {
  const output = [
    'not ok 1 - private description',
    '  ---',
    "  location: '/scratch/private/" + file + ":31:2'",
    "  failureType: 'testTimeoutFailure'",
    "  error: 'private assertion payload'",
    '  ...',
    'ok 2 - ' + 'x'.repeat(10000),
  ].join('\n');
  const lines = failureLines(output, [file]);
  assert.equal(lines[0], 'not ok 1 · ' + file + ':31:2 · testTimeoutFailure');
  assert.doesNotMatch(lines.join(' '), /private|scratch|xxx/);
});

test('only discovered test files and known failure types enter the TAP summary', () => {
  const tap = [
    '    not ok 2 - first', '      location: C:\\temp\\tests\\unit\\alpha.test.mjs:8:1',
    '      failureType: private_detail', '      ...',
    'not ok 3 - next', "  location: 'tests/unit/not-in-run.test.mjs:1:1'",
    '  ...', 'not ok 4 - more',
  ].join('\r\n');
  const rows = failureLines(tap, [file], 2);
  assert.equal(rows[0], 'not ok 2 · ' + file + ':8:1');
  assert.equal(rows[1], 'not ok 3 · location unavailable');
  assert.match(rows[2], /omitted: 1$/);
  assert.doesNotMatch(rows.join(' '), /private_detail|not-in-run|temp/);
  assert.match(failureLines('malformed output', [file])[0], /No TAP failure/);
});
