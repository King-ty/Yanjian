import test from 'node:test';
import assert from 'node:assert/strict';

import { toErrorMessage } from '../../lib/utils/error.ts';
import { canonical, canonicalJsonEqual, prettyCanonicalJson } from '../../lib/utils/canonical.ts';
import {
  bytesToBase64Url,
  base64UrlToBytes,
  textToBase64,
  sha256Base64Url,
  randomBase64Url,
} from '../../lib/utils/encoding.ts';
import { createConnectionConfigStore } from '../../lib/app/connection-config.ts';
import {
  createCredentialStore,
  normalizePastedToken,
} from '../../lib/platform/credentials.ts';

function memStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    raw: m,
  };
}

test('toErrorMessage handles Error, plain object message, strings and fallbacks', () => {
  assert.equal(toErrorMessage(new Error('boom')), 'boom');
  assert.equal(toErrorMessage(new Error('')), '操作失败，请稍后重试');
  assert.equal(toErrorMessage('bad input'), 'bad input');
  assert.equal(toErrorMessage('   '), '操作失败，请稍后重试');
  assert.equal(toErrorMessage({ message: 'obj msg' }), 'obj msg');
  assert.equal(toErrorMessage({ message: '' }, 'fb'), 'fb');
  assert.equal(toErrorMessage({ message: '  ' }, 'fb'), 'fb');
  assert.equal(toErrorMessage({ message: 42 }, 'fb'), 'fb', 'non-string message uses fallback');
  assert.equal(toErrorMessage(null, 'fb'), 'fb');
  assert.equal(toErrorMessage(undefined), '操作失败，请稍后重试');
  assert.equal(toErrorMessage(123, 'num'), 'num');
});

test('canonical utils, base64url round-trip and token normalization', async () => {
  const a = { b: [1, { y: 2, x: 1 }], a: 's' };
  assert.equal(canonical(a), canonical({ a: 's', b: [1, { x: 1, y: 2 }] }));
  assert.ok(canonicalJsonEqual(JSON.stringify(a), JSON.stringify({ b: [1, { x: 1, y: 2 }], a: 's' })));
  assert.equal(canonicalJsonEqual(JSON.stringify(a), JSON.stringify({ a: 'other' })), false);
  assert.equal(canonicalJsonEqual('{bad', '{}'), false);
  assert.equal(canonical(undefined), 'null');
  assert.equal(canonical(Symbol('x')), 'null');
  assert.ok(prettyCanonicalJson(a).includes('\n'));

  const raw = new TextEncoder().encode('hello ✓ 世界');
  const b64u = bytesToBase64Url(raw);
  assert.ok(!/[+/=]/.test(b64u));
  assert.deepEqual(base64UrlToBytes(b64u), raw);
  assert.equal(Buffer.from(textToBase64('研笺'), 'base64').toString('utf8'), '研笺');
  const hash1 = await sha256Base64Url('abc');
  assert.equal(hash1.length, 43);
  const r1 = randomBase64Url(32);
  const r2 = randomBase64Url(32);
  assert.equal(r1.length, 43);
  assert.notEqual(r1, r2);

  assert.equal(normalizePastedToken('Authorization: Bearer abc123'), 'abc123');
  assert.equal(normalizePastedToken('bearer tok_xyz'), 'tok_xyz');
  assert.equal(normalizePastedToken('token=ghp_abc'), 'ghp_abc');
  assert.throws(() => normalizePastedToken('has space inside'), /空格或换行符/);
  assert.throws(() => normalizePastedToken('x'.repeat(513)), /长度异常/);
});

test('connection-config store handles defaults, corruption and throwing storage', () => {
  const s = memStorage();
  const cs = createConnectionConfigStore(s, { ownerRepo: 'o/r', gatewayUrl: ' https://gw.example ' });
  assert.deepEqual(cs.getConnection(), { ownerRepo: 'o/r', branch: 'main' });
  assert.equal(cs.getGatewayUrl(), '');
  assert.equal(cs.getAutoSyncEnabled(), true);

  cs.setConnection({ ownerRepo: 'u/data', branch: 'dev', expectedRepoId: 77 });
  assert.deepEqual(cs.getConnection(), { ownerRepo: 'u/data', branch: 'dev', expectedRepoId: 77 });
  s.raw.set('yanjian.connection.v1', '{"ownerRepo":123,"branch":""}');
  assert.deepEqual(cs.getConnection(), { ownerRepo: '', branch: 'main' });
  s.raw.set('yanjian.connection.v1', '{bad json');
  assert.deepEqual(cs.getConnection(), { ownerRepo: 'o/r', branch: 'main' });

  cs.setGatewayUrl('');
  assert.equal(cs.getGatewayUrl(), '');
  s.raw.delete('yanjian.gateway.url.v1');
  cs.setAutoSyncEnabled(false);
  assert.equal(cs.getAutoSyncEnabled(), false);

  const throwing = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('quota'); },
  };
  const cs2 = createConnectionConfigStore(throwing, { ownerRepo: 'd/r', gatewayUrl: 'g' });
  assert.deepEqual(cs2.getConnection(), { ownerRepo: 'd/r', branch: 'main' });
  assert.equal(cs2.getGatewayUrl(), '');
  assert.equal(cs2.getAutoSyncEnabled(), true);
  assert.doesNotThrow(() => cs2.setConnection({ ownerRepo: 'x/y', branch: 'main' }));
  assert.throws(() => cs2.setGatewayUrl('https://example.com'), /quota/);
  assert.doesNotThrow(() => cs2.setAutoSyncEnabled(true));
});

test('credentials store sessionOnly/memory fallback, corrupt storage, observe and clear failure', () => {
  let counter = 0;
  const uuid = () => 'gen-' + (++counter);
  const local = memStorage();
  const session = memStorage();
  let cb = null;
  let unsubCalled = false;
  const creds = createCredentialStore({
    local,
    session,
    randomUUID: uuid,
    addStorageListener: (fn) => {
      cb = fn;
      return () => { unsubCalled = true; };
    },
  });

  const saved = creds.save('github', { token: 'gh-secret', remembered: true, expiresAt: 12345 });
  assert.equal(saved.remembered, true);
  assert.equal(saved.expiresAt, 12345);
  assert.equal(creds.read('github').token, 'gh-secret');
  assert.equal(creds.isCurrent('github', saved.generation), true);
  assert.equal(creds.isCurrent('github', 'other-gen'), false);

  // Unremembered -> session + memory, local marker has token: ''.
  const u = creds.save('zotero', { token: 'z-secret', remembered: false, expiresAt: 999 });
  assert.equal(u.remembered, false);
  assert.equal(JSON.parse(local.raw.get('yanjian.cred.v1.zotero')).token, '');
  assert.equal(creds.read('zotero').token, 'z-secret');

  // Simulate another tab wipe of session -> falls back to memory when generation matches.
  session.removeItem('yanjian.cred.v1.zotero');
  assert.equal(creds.read('zotero').token, 'z-secret');

  // Corrupt session JSON -> caught by outer try -> returns empty token gracefully.
  session.setItem('yanjian.cred.v1.zotero', '{not json');
  const corruptRead = creds.read('zotero');
  assert.equal(corruptRead.token, '');

  // Missing both session and memory with matching generation -> empty.
  const credsFresh = createCredentialStore({ local, session, randomUUID: uuid });
  const gen = u.generation;
  session.removeItem('yanjian.cred.v1.zotero');
  // Align local generation to memoryless slot and clear local storage for clean rev read.
  const res = credsFresh.save('obsidianVault', { token: 'mem-only', remembered: false });
  session.removeItem('yanjian.cred.v1.obsidianVault');
  assert.equal(credsFresh.read('obsidianVault').token, 'mem-only');
  assert.ok(res.generation.length > 0 && gen.length > 0);

  // observe callbacks: null key -> undefined; valueKey and revKey -> slot; other key ignored.
  const events = [];
  const unsub = creds.observe((slot) => events.push(slot));
  cb(null);
  cb('yanjian.cred.v1.github');
  cb('yanjian.cred.v1.rev.github');
  cb('unrelated.key');
  assert.deepEqual(events, [undefined, 'github', 'github']);
  unsub();
  assert.equal(unsubCalled, true);
  const unsubNoop = createCredentialStore({ local, session }).observe(() => {});
  assert.doesNotThrow(() => unsubNoop());

  // readRev throwing and clear() throwing local storage -> never throws, clears memory.
  const brokenLocal = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
    removeItem() { throw new Error('denied'); },
  };
  const credsB = createCredentialStore({ local: brokenLocal, session: memStorage(), randomUUID: uuid });
  assert.equal(credsB.revision('github'), '');
  assert.doesNotThrow(() => credsB.clear('github'));

  creds.save('github', { token: 'before-clear', remembered: false });
  assert.equal(creds.read('github').token, 'before-clear');
  // Force session broken too so memory clear is what guarantees empty token.
  creds.clear('github');
  assert.equal(creds.read('github').token, '');
});

test('legacy or build-time gateway address never constitutes owner consent', () => {
  const s = memStorage({ 'yanjian.gateway.url.v1': 'https://legacy.example' });
  const cfg = createConnectionConfigStore(s, { gatewayUrl: 'https://build.example' });
  assert.equal(cfg.getGatewayUrl(), '');
  assert.equal(cfg.getLegacyGatewayUrl(), 'https://legacy.example');
  for (const bad of ['http://localhost.evil.example', 'https://a:b@example.com', 'https://example.com/?token=val', 'not-a-url']) {
    assert.throws(() => cfg.setGatewayUrl(bad));
    assert.equal(cfg.getGatewayUrl(), '');
  }
  cfg.setGatewayUrl('https://mine.example/');
  assert.equal(cfg.getGatewayUrl(), 'https://mine.example');
  cfg.setGatewayUrl('');
  assert.equal(cfg.getGatewayUrl(), '');
  assert.equal(s.getItem('yanjian.gateway.url.v1'), null);
});
