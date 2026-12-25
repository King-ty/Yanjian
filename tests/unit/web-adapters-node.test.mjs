import test from 'node:test';
import assert from 'node:assert/strict';

import { createBrowserCredentialStore } from '../../lib/platform/browser-credentials.ts';
import { createWebPlatform, getPlatform, setPlatformForTests } from '../../lib/platform/index.ts';
import { watchWebAppUpdates } from '../../lib/platform/web-updates.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';

test('browser-credentials without window uses in-memory fallback and noop observe', () => {
  assert.equal(typeof window, 'undefined');
  const store = createBrowserCredentialStore();
  const s1 = store.save('github', { token: 'tok-1', remembered: true });
  assert.equal(s1.token, 'tok-1');
  assert.equal(store.read('github').token, 'tok-1');
  const s2 = store.save('zotero', { token: 'tok-z', remembered: false });
  assert.equal(store.read('zotero').token, 'tok-z');
  assert.equal(s2.remembered, false);
  store.clear('github');
  assert.equal(store.read('github').token, '');
  const unsub = store.observe(() => {});
  assert.doesNotThrow(() => unsub());
});

test('createWebPlatform in pure Node (no window) has safe openExternal/downloadFile no-ops and defaults', async () => {
  const store = createMemoryLocalStore();
  const creds = createBrowserCredentialStore();
  const customFetch = async () => new Response('custom', { status: 200 });
  const lock = { run: (fn) => fn() };
  const p = createWebPlatform({ workspace: store, credentials: creds, fetch: customFetch, syncLock: lock });
  assert.equal(p.kind, 'web');
  assert.equal(p.workspace, store);
  assert.equal(p.credentials, creds);
  assert.equal(await (await p.fetch('https://example.com')).text(), 'custom');
  assert.equal(p.syncLock, lock);
  assert.equal(typeof p.now(), 'number');
  assert.doesNotThrow(() => p.openExternal('https://example.com'));
  assert.doesNotThrow(() => p.downloadFile('a.json', '{}'));

  // Default syncLock & now & fetch when not overridden (workspace & credentials passed to skip real IDB).
  const pDefaults = createWebPlatform({ workspace: store, credentials: creds });
  assert.equal(typeof pDefaults.syncLock.run, 'function');
  assert.equal(typeof pDefaults.now(), 'number');

  // getPlatform / setPlatformForTests cache.
  setPlatformForTests(p);
  assert.equal(getPlatform(), p);
  setPlatformForTests(null);
  // Non-null getPlatform with null cache creates a web platform singleton (uses default workspace adapter without opening IDB).
  const created = getPlatform();
  assert.equal(created.kind, 'web');
  assert.equal(getPlatform(), created, 'cached platform singleton returned on second call');
  setPlatformForTests(null);
});

test('watchWebAppUpdates without window or without serviceWorker returns noop disposer', () => {
  const dispose = watchWebAppUpdates(() => {});
  assert.equal(typeof dispose, 'function');
  assert.doesNotThrow(() => dispose());
});
