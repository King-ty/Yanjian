import '../helpers/react-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { actFlush, renderInDom, cleanupDom, clickEl, resetHash, waitFor } from '../helpers/react-env.mjs';
import { createMockController } from '../helpers/mock-controller.mjs';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import { DemoModeContext } from '../../components/demo-context.tsx';
import { DemoBanner, DemoSection } from '../../components/demo-controls.tsx';
import YanjianApp from '../../components/yj-app.tsx';

test('DemoSection and DemoBanner render active/inactive states and fire callbacks', async (t) => {
  t.after(cleanupDom);
  const events = [];
  const ctx = { active: false, reset: async () => events.push('reset'), enter: async () => { events.push('enter'); }, exit: () => { events.push('exit'); } };
  const mock = createMockController();

  const tree = (value) =>
    React.createElement(
      DemoModeContext.Provider,
      { value },
      React.createElement(
        ControllerContext.Provider,
        { value: mock.controller },
        React.createElement(React.Fragment, null, React.createElement(DemoBanner), React.createElement(DemoSection)),
      ),
    );

  await renderInDom(tree(ctx));
  assert.equal(Boolean(document.querySelector('[data-testid="demo-banner"]')), false);
  await clickEl(document.querySelector('[data-testid="demo-load-settings"]'));
  assert.deepEqual(events, ['enter']);

  await renderInDom(tree({ ...ctx, active: true }));
  assert.ok(document.querySelector('[data-testid="demo-banner"]'));
  await clickEl(document.querySelector('[data-testid="demo-reset"]'));
  await clickEl(document.querySelector('[data-testid="demo-exit"]'));
  await clickEl(document.querySelector('[data-testid="demo-exit-settings"]'));
  assert.deepEqual(events, ['enter', 'reset', 'exit', 'exit']);
});

test('YanjianApp end-to-end demo session enter via inbox button and exit via banner', async (t) => {
  t.after(cleanupDom);
  resetHash('#inbox');
  const mock = createMockController();
  await renderInDom(React.createElement(YanjianApp, { controller: mock.controller }));
  await waitFor(() => document.querySelector('[data-testid="demo-load-inbox"]'), 3000, 'inbox demo button');
  await clickEl(document.querySelector('[data-testid="demo-load-inbox"]'));

  await waitFor(() => document.querySelector('[data-testid="demo-banner"]'), 4000, 'demo banner visible');
  await waitFor(() => (document.querySelector('[data-testid="inbox-stats"]')?.textContent || '').includes('12'), 4000, '12 demo candidates rendered');

  assert.equal(Boolean(document.querySelector('[data-action="original"]')), false);
  await clickEl(document.querySelector('[data-action="dismiss"]'));
  await waitFor(() => document.querySelector('[data-testid="inbox-stats"]')?.textContent?.includes('11'), 3000, 'review applied');
  await clickEl(document.querySelector('[data-testid="demo-reset"]'));
  await waitFor(() => document.querySelector('[data-testid="inbox-stats"]')?.textContent?.includes('12'), 3000, 'reset in place');
  await clickEl(document.querySelector('[data-testid="demo-exit"]'));
  await waitFor(() => !document.querySelector('[data-testid="demo-banner"]'), 3000, 'demo banner removed');
  await waitFor(() => document.querySelector('[data-testid="demo-load-inbox"]'), 3000, 'back to original controller');
});

test('YanjianApp unmount cleanup stops an active demo session and enter guard blocks duplicate calls', async (t) => {
  t.after(cleanupDom);
  resetHash('#settings');
  const mock = createMockController();
  await renderInDom(React.createElement(YanjianApp, { controller: mock.controller }));
  await waitFor(() => document.querySelector('[data-testid="demo-load-settings"]'), 3000, 'settings demo button');
  const load = document.querySelector('[data-testid="demo-load-settings"]');
  await clickEl(load);
  await clickEl(load).catch(() => {});
  await waitFor(() => document.querySelector('[data-testid="demo-banner"]'), 4000, 'demo started from settings');
  await waitFor(() => document.querySelector('[data-testid="candidate-list"]'), 4000, 'navigated to inbox list');
  await cleanupDom();
});


test('demo settings expose shared appearance only and exiting invalidates an in-flight reset',async t=>{
 t.after(cleanupDom);
 resetHash('#inbox');
 const mock=createMockController();
 await renderInDom(React.createElement(YanjianApp,{controller:mock.controller}));
 const id=name=>document.querySelector('[data-testid="'+name+'"]');
 await waitFor(()=>id('demo-load-inbox'));
 await clickEl(id('demo-load-inbox'));
 await waitFor(()=>id('demo-reset'));
 await actFlush(()=>{
   window.location.hash='#settings';
   window.dispatchEvent(new window.HashChangeEvent('hashchange'));
 });
 await waitFor(()=>id('demo-exit-settings'));
 assert.ok(id('appearance-section'));
 assert.ok(!id('github-privacy-link'));
 assert.equal(document.querySelectorAll('input[type=password]').length,0);
 await actFlush(()=>{
   id('demo-reset').click();
   id('demo-exit-settings').click();
 });
 await waitFor(()=>id('demo-load-inbox'));
 assert.ok(!id('demo-banner'));
 assert.equal(window.location.hash,'#inbox');
});
