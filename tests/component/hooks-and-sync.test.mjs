import {
  renderInDom,
  cleanupDom,
  clickEl,
  typeInto,
  blur,
  actFlush,
  findButton,
  textOf,
  resetHash,
} from '../helpers/react-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { useState } from 'react';
import { useHashRoute } from '../../hooks/use-hash-route.ts';
import { usePagedList } from '../../hooks/use-paged-list.ts';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import { SyncSection } from '../../components/settings/sync-section.tsx';

test('useHashRoute hook syncs with location hash, hashchange and navigate', async (t) => {
  t.after(cleanupDom);
  resetHash('#library?record=Q_12');
  function Probe() {
    const { route, navigate } = useHashRoute();
    return React.createElement(
      'div',
      null,
      React.createElement('output', { id: 'cur' }, route.page + ':' + (route.recordId || '')),
      React.createElement('button', { id: 'go-lib', onClick: () => navigate('library', { recordId: 'R-1' }) }, 'lib'),
      React.createElement('button', { id: 'same', onClick: () => navigate('library', { recordId: 'R-1' }) }, 'same'),
      React.createElement('button', { id: 'bad-id', onClick: () => navigate('library', { recordId: '<bad>' }) }, 'bad'),
    );
  }
  const view = await renderInDom(React.createElement(Probe));
  const cur = () => view.container.querySelector('#cur').textContent;
  assert.equal(cur(), 'library:Q_12');

  await clickEl(view.container.querySelector('#go-lib'));
  assert.equal(cur(), 'library:R-1');
  assert.equal(window.location.hash, '#library?record=R-1');

  await clickEl(view.container.querySelector('#same'));
  assert.equal(cur(), 'library:R-1');

  await clickEl(view.container.querySelector('#bad-id'));
  assert.equal(cur(), 'library:');

  await actFlush(() => {
    window.location.hash = '#settings';
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  });
  assert.equal(cur(), 'settings:');

  await actFlush(() => {
    window.location.hash = '#unknown-page';
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  });
  assert.equal(cur(), 'inbox:');
});

test('usePagedList pages items and resets window when filterKey changes', async (t) => {
  t.after(cleanupDom);
  const items = Array.from({ length: 7 }, (_, i) => 'item-' + i);
  function Probe() {
    const [key, setKey] = useState('all');
    const p = usePagedList(items, key, 3);
    return React.createElement(
      'div',
      null,
      React.createElement('output', { id: 'p' }, `${p.shownCount}/${p.total}:${p.hasMore}:${p.shown.join(',')}`),
      React.createElement('button', { id: 'more', onClick: p.loadMore }, 'more'),
      React.createElement('button', { id: 'filter', onClick: () => setKey('other') }, 'filter'),
    );
  }
  const view = await renderInDom(React.createElement(Probe));
  const out = () => view.container.querySelector('#p').textContent;
  assert.equal(out(), '3/7:true:item-0,item-1,item-2');
  await clickEl(view.container.querySelector('#more'));
  assert.equal(out(), '6/7:true:item-0,item-1,item-2,item-3,item-4,item-5');
  await clickEl(view.container.querySelector('#more'));
  assert.equal(out(), '7/7:false:item-0,item-1,item-2,item-3,item-4,item-5,item-6');
  await clickEl(view.container.querySelector('#filter'));
  assert.equal(out(), '3/7:true:item-0,item-1,item-2');
});

import { createAppearanceCoordinator } from '../../lib/app/appearance-coordinator.ts';

function makeSyncController(overrides = {}) {
  const calls = { autoSync: [], interests: [], export: 0 };
  const state = {
    autoSyncEnabled: true,
    interests: '# Initial interests',
    ...overrides,
  };
  const controller = {
    ...createAppearanceCoordinator({
      storage: { getItem: () => null, setItem: () => {} },
      getSystemLanguages: () => ['zh-CN'],
      isSystemDark: () => false,
    }).api,
    subscribe: () => () => {},
    getState: () => state,
    setAutoSyncEnabled: (v) => calls.autoSync.push(v),
    exportLocalBackup: () => { calls.export++; },
    actions: {
      saveInterests: async (text) => { calls.interests.push(text); },
    },
  };
  return { controller, calls };
}

test('SyncSection toggles autoSync, only saves dirty interests on blur, exports backup', async (t) => {
  t.after(cleanupDom);
  const { controller, calls } = makeSyncController();
  const view = await renderInDom(
    React.createElement(ControllerContext.Provider, { value: controller }, React.createElement(SyncSection)),
  );
  const checkbox = view.container.querySelector('input[type="checkbox"]');
  assert.equal(checkbox.checked, true);
  await clickEl(checkbox);
  assert.deepEqual(calls.autoSync, [false]);

  const ta = view.container.querySelector('textarea');
  assert.equal(ta.value, '# Initial interests');
  await blur(ta);
  assert.deepEqual(calls.interests, []);

  await typeInto(ta, '# Updated interests');
  await blur(ta);
  assert.deepEqual(calls.interests, ['# Updated interests']);
  await blur(ta);
  assert.deepEqual(calls.interests, ['# Updated interests']);

  await clickEl(findButton('导出本机备份', view.container));
  assert.equal(calls.export, 1);
  controller.exportLocalBackup=async()=>{throw Error('private-field-value');};
  await clickEl(findButton('导出本机备份', view.container));
  assert.match(view.container.querySelector('[role="alert"]').textContent,/备份失败/);
  assert.equal(textOf(view.container).includes('private-field-value'),false);
  assert.ok(textOf(view.container).includes('同步与本地数据'));
});

test('snapshot history creates, lists, exports from the selected row and reports storage failures',async t=>{
 t.after(cleanupDom);
 const {controller}=makeSyncController();
 const snapshots=[];
 const sent=[];
 controller.createLocalSnapshot=async()=>{
  snapshots.push(...['manual','auto','pre-restore'].map((reason,i)=>({at:1000+i,id:'ID'+i,reason,records:3,bytes:2300})));
 };
 controller.listLocalSnapshots=async()=>snapshots.slice();
 controller.exportLocalBackup=async id=>sent.push(id);
 const {container}=await renderInDom(React.createElement(ControllerContext.Provider,{value:controller},React.createElement(SyncSection)));
 const click=label=>clickEl(findButton(label,container));
 await click('查看历史快照');assert.match(textOf(container),/暂无本机快照/);
 await click('收起历史快照');
 await click('创建本机快照');
 assert.match(textOf(container),/3 条记录 · 3 KB/);
 await click('导出此快照');
 assert.deepEqual(sent,['ID0']);
 controller.createLocalSnapshot=async()=>{throw Error('quota');};
 await click('创建本机快照');
 assert.match(textOf(container),/无法处理快照/);
});
