import test from 'node:test';
import assert from 'node:assert/strict';
import { convertLegacyAgentTokens } from '../../scripts/migrate-agent-tokens.mjs';

const id1 = 'A'.repeat(43);
const id2 = 'B'.repeat(43);
const id3 = 'C'.repeat(43);

test('convertLegacyAgentTokens whitelists fields, converts ISO/null expiry, skips expired', () => {
  const now = 1_700_000_000_000;
  const res = convertLegacyAgentTokens({
    tokens: [
      { id: id1, agent: 'claude-cron', createdAt: now - 10000, expiresAt: new Date(now + 3600_000).toISOString(), extraField: 'ignored' },
      { id: id2, agent: 'chatgpt', createdAt: now - 5000, expiresAt: null },
      { id: id3, agent: 'old-expired', createdAt: now - 90000, expiresAt: new Date(now - 1000).toISOString() },
    ],
  }, now);

  assert.equal(res.count, 2);
  assert.equal(res.skippedExpired, 1);
  assert.deepEqual(JSON.parse(res.entries[0].value), { agent: 'claude-cron', createdAt: now - 10000, expiresAt: now + 3600_000 });
  assert.deepEqual(JSON.parse(res.entries[1].value), { agent: 'chatgpt', createdAt: now - 5000, expiresAt: 0 });
  assert.equal(res.entries[0].key, 'agt:' + id1);
  for (const e of res.entries) assert.ok(!e.value.includes('extraField'));
});

test('convertLegacyAgentTokens rejects malformed ids, bad slugs, duplicates, bad input shape', () => {
  assert.throws(() => convertLegacyAgentTokens({ nope: 1 }), /tokens array/);
  assert.throws(() => convertLegacyAgentTokens({ tokens: [{ id: 'short', agent: 'ok-slug' }] }), /Invalid token id/);
  assert.throws(() => convertLegacyAgentTokens({ tokens: [{ id: id1, agent: '-bad' }] }), /Invalid agent slug/);
  assert.throws(() => convertLegacyAgentTokens({ tokens: [{ id: id1, agent: 'ok' }, { id: id1, agent: 'ok' }] }), /Duplicate token id/);
  assert.throws(() => convertLegacyAgentTokens({ tokens: [{ id: id1, agent: 'ok', expiresAt: 'not-a-date' }] }), /Unparseable expiresAt/);
});
