import '../helpers/react-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

import { createBrowserCredentialStore } from '../../lib/platform/browser-credentials.ts';
import { createWebPlatform } from '../../lib/platform/index.ts';
import { watchWebAppUpdates } from '../../lib/platform/web-updates.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { actFlush } from '../helpers/react-env.mjs';

test('browser-credentials in jsdom uses window storage and storage events', async (t) => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  t.after(() => { window.localStorage.clear(); window.sessionStorage.clear(); });

  const store = createBrowserCredentialStore();
  const saved = store.save('zotero', { token: 'secret-z-key', remembered: false });
  assert.equal(saved.remembered, false);
  const rawLocal = window.localStorage.getItem('yanjian.cred.v1.zotero');
  assert.ok(!rawLocal.includes('secret-z-key'), 'unremembered token never in localStorage');
  assert.ok(window.sessionStorage.getItem('yanjian.cred.v1.zotero').includes('secret-z-key'));
  assert.equal(store.read('zotero').token, 'secret-z-key');

  const events = [];
  const unsub = store.observe((slot) => events.push(slot));
  window.dispatchEvent(new window.StorageEvent('storage', { key: 'yanjian.cred.v1.zotero' }));
  window.dispatchEvent(new window.StorageEvent('storage', { key: 'unrelated' }));
  assert.deepEqual(events, ['zotero']);
  unsub();

  // remembered save removes session item and writes token to localStorage.
  store.save('github', { token: 'gh-remembered-tok', remembered: true });
  assert.equal(window.sessionStorage.getItem('yanjian.cred.v1.github'), null);
  assert.ok(window.localStorage.getItem('yanjian.cred.v1.github').includes('gh-remembered-tok'));
});

test('watchWebAppUpdates full SW registration, updatefound/statechange, apply once, dispose and catch', async (t) => {
  const originalDesc = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  t.after(() => {
    if (originalDesc) Object.defineProperty(navigator, 'serviceWorker', originalDesc);
    else delete navigator.serviceWorker;
  });

  const mkReg = (withWaiting) => {
    const listeners = {};
    const waiting = {
      posted: [],
      postMessage(msg) { this.posted.push(msg); },
    };
    const installingListeners = {};
    const sw = {
      state: 'installing',
      addEventListener(type, fn) { (installingListeners[type] ||= []).push(fn); },
    };
    const reg = {
      waiting: withWaiting ? waiting : null,
      installing: null,
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      emitUpdateFound() { for (const fn of listeners.updatefound || []) fn(); },
    };
    return { reg, waiting, listeners, sw, installingListeners };
  };

  // 1) Existing waiting SW + controller on mount -> immediate onUpdateReady.
  {
    const m = mkReg(true);
    let applyFn = null;
    let calls = 0;
    const swContainer = {
      controller: { id: 'ctrl-1' },
      register: async (url, opts) => {
        assert.ok(url.endsWith('/Yanjian/sw.js'));
        assert.equal(opts.scope, '/Yanjian/');
        return m.reg;
      },
    };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: swContainer });
    const dispose = watchWebAppUpdates((apply) => { calls++; applyFn = apply; });
    await actFlush();
    assert.equal(calls, 1, 'existing waiting SW triggers onUpdateReady on mount');

    // Apply once -> posts SKIP_WAITING; second call is no-op due to applying guard.
    applyFn();
    applyFn();
    assert.equal(m.waiting.posted.length, 1);
    assert.deepEqual(m.waiting.posted[0], { type: 'YANJIAN_SKIP_WAITING' });

    // controllerchange fires reloadOnce -> removes listener -> second event doesn't re-enter (reload is noop-logged by VirtualConsole).
    window.dispatchEvent(new window.Event('controllerchange'));
    window.dispatchEvent(new window.Event('controllerchange'));
    dispose();
  }

  // 2) updatefound -> installing null branch; installing statechange non-installed & installed without controller; then valid installed.
  {
    const m = mkReg(false);
    let controllerVal = null;
    let calls = 0;
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        get controller() { return controllerVal; },
        register: async () => m.reg,
      },
    });
    const dispose = watchWebAppUpdates(() => { calls++; });
    await actFlush();
    assert.equal(calls, 0, 'no waiting worker initially -> no update callback');

    m.reg.installing = null;
    m.reg.emitUpdateFound(); // if (!sw) return branch

    m.reg.installing = m.sw;
    m.reg.emitUpdateFound(); // attaches statechange listener
    m.sw.state = 'installing';
    for (const fn of m.installingListeners.statechange) fn();
    assert.equal(calls, 0, 'non-installed state does not trigger checkWaiting');

    m.sw.state = 'installed';
    for (const fn of m.installingListeners.statechange) fn();
    assert.equal(calls, 0, 'installed but no controller -> checkWaiting sees no controller -> no callback');

    // Now set controller & reg.waiting -> installed statechange triggers update.
    controllerVal = { id: 'ctrl' };
    m.reg.waiting = m.waiting;
    for (const fn of m.installingListeners.statechange) fn();
    assert.equal(calls, 1);

    dispose();
  }

  // 3) Dispose before register promise resolves -> `.then` sees disposed and returns early.
  {
    const m = mkReg(true);
    let resolveReg;
    const registerPromise = new Promise((r) => { resolveReg = r; });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: { id: 'c' }, register: () => registerPromise },
    });
    let calls = 0;
    const dispose = watchWebAppUpdates(() => { calls++; });
    dispose(); // disposed = true before register resolves
    resolveReg(m.reg);
    await actFlush();
    assert.equal(calls, 0, 'disposed before registration resolves -> ignored');
  }

  // 4) register rejects -> catch swallows error silently.
  {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: null, register: async () => { throw new Error('sw denied'); } },
    });
    assert.doesNotThrow(() => {
      const d = watchWebAppUpdates(() => {});
      d();
    });
    await actFlush(); // allow rejection .catch to run without unhandled rejection
  }
});

test('createWebPlatform default openExternal (https window.open & obsidian href) and downloadFile via anchor', async () => {
  const store = createMemoryLocalStore();
  const origOpen = window.open;
  const origCreateObj = URL.createObjectURL;
  const origRevokeObj = URL.revokeObjectURL;
  const origClick = window.HTMLAnchorElement.prototype.click;
  const winOpenCalls = [];
  const clickedLinks = [];
  window.open = (...args) => { winOpenCalls.push(args); return null; };
  URL.createObjectURL = () => 'blob:mock-url-123';
  URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () {
    clickedLinks.push({ download: this.download, href: this.getAttribute('href') });
  };

  try {
    const p = createWebPlatform({ workspace: store, credentials: undefined });
    assert.ok(p.credentials, 'default browser credential store created');
    p.openExternal('https://example.com/page');
    assert.deepEqual(winOpenCalls, [['https://example.com/page', '_blank', 'noopener,noreferrer']]);
    assert.doesNotThrow(() => p.openExternal('obsidian://open?vault=V&file=F'));

    p.downloadFile('backup.json', '{"a":1}', 'application/json');
    assert.deepEqual(clickedLinks, [{ download: 'backup.json', href: 'blob:mock-url-123' }]);
    // default type parameter branch (type omitted -> default 'application/json').
    p.downloadFile('plain.json', '{}');
    assert.equal(clickedLinks.length, 2);
  } finally {
    window.open = origOpen;
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevokeObj;
    window.HTMLAnchorElement.prototype.click = origClick;
  }
});
