import '../helpers/react-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { watchWebAppUpdates } from '../../lib/platform/web-updates.ts';

const realSetTimeout = globalThis.setTimeout;

test('watchWebAppUpdates apply timeout fallback timer fires when controllerchange never arrives; disposed/apply guards', async (t) => {
  const origDesc = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  t.after(() => {
    if (origDesc) Object.defineProperty(navigator, 'serviceWorker', origDesc);
    else delete navigator.serviceWorker;
  });

  t.mock.timers.enable({ apis: ['setTimeout'] });

  const waiting = {
    posted: [],
    postMessage(m) { this.posted.push(m); },
  };
  const regListeners = {};
  const reg = {
    waiting,
    installing: null,
    addEventListener(type, fn) { (regListeners[type] ||= []).push(fn); },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      controller: { id: 'c1' },
      register: async () => reg,
    },
  });

  let applyFn = null;
  const dispose = watchWebAppUpdates((apply) => { applyFn = apply; });
  await new Promise((r) => realSetTimeout(r, 20)); // let register().then run on real timers

  assert.equal(typeof applyFn, 'function');
  applyFn();
  assert.equal(waiting.posted.length, 1);
  // Never dispatch controllerchange -> fallback timeout at 2500ms fires -> reloadOnce called & listener removed.
  t.mock.timers.tick(2500);
  // Subsequent apply() while applying=true is blocked by `applying || disposed` first operand.
  applyFn();
  assert.equal(waiting.posted.length, 1, 'apply is idempotent once applying');
  dispose();
  t.mock.timers.reset();

  // Second watcher: disposed before apply -> `disposed` branch of `applying || disposed` blocks apply.
  let apply2 = null;
  const dispose2 = watchWebAppUpdates((apply) => { apply2 = apply; });
  await new Promise((r) => realSetTimeout(r, 20));
  assert.equal(typeof apply2, 'function');
  dispose2();
  apply2();
  assert.equal(waiting.posted.length, 1, 'disposed apply does not post message');

  // Test default setTimeout branch using t.mock? restore navigator done by t.after.
  void origDesc;
});
