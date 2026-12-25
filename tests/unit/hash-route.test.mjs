import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHashRoute, buildHash } from '../../hooks/use-hash-route.ts';

test('hash route parser and builder are pure and XSS-safe', () => {
  assert.deepEqual(parseHashRoute(''), { page: 'inbox' });
  assert.deepEqual(parseHashRoute('#inbox'), { page: 'inbox' });
  assert.deepEqual(parseHashRoute('#library?record=Q1'), { page: 'library', recordId: 'Q1' });
  assert.deepEqual(parseHashRoute('#library?record=<script>alert(1)</script>'), { page: 'library' }, 'unsafe record id dropped');
  assert.deepEqual(parseHashRoute('#settings?foo=bar'), { page: 'settings' });
  assert.equal(buildHash('library', { recordId: 'Q1' }), '#library?record=Q1');
  assert.equal(buildHash('settings'), '#settings');
  assert.equal(buildHash('library', { recordId: 'bad id!' }), '#library');
  assert.deepEqual(parseHashRoute('#stats'), { page: 'stats' });
  assert.deepEqual(parseHashRoute('#stats?foo=1'), { page: 'stats' });
  assert.equal(buildHash('stats'), '#stats');
});
