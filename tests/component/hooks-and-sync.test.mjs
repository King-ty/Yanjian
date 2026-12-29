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
    getSyncSchedule:()=>({minutes:10,daily:true,checkRemote:false,times:['09:00','20:00']}),
    setSyncSchedule:()=>{},
    onTimeChange:()=>{},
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
  let fail;
  controller.exportLocalBackup = () => new Promise((_, reject) => { fail = reject; });
  const button = findButton('导出本机备份', view.container);
  await clickEl(button);
  assert.equal(button.disabled, true);
  await actFlush(() => fail(new Error('private-field-value')));
  assert.equal(button.disabled, false);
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

test('restore preview switches input and mode, refreshes stale results and sanitizes errors',async t=>{
 t.after(cleanupDom);
 const {controller}=makeSyncController();
 const log=[];
 const flags={error:'',fail:''};
 controller.listLocalSnapshots=async()=>[{at:1000,id:'POINT',reason:'manual'}];
 controller.cancelRestore=()=>log.push('cancel');
 controller.previewRestore=async(input,mode)=>{
   if(flags.error)throw Error(flags.error);
   log.push({input,mode});
   const stat={added:2,changed:0,onlyHere:1};
   return {id:'PREVIEW',partial:mode==='merge',pending:null,source:mode==='merge'?null:{ownerRepo:'owner/name',branch:'main',expectedRepoId:23},exportedAt:'2026-01-01T00:00:00Z',conflicts:1,diff:{records:stat,reports:stat,aliases:stat,decisions:stat,tombstones:stat,settingsChanged:true}};
 };
 controller.confirmRestore=async id=>{log.push(id);if(flags.fail)throw Error(flags.fail);};
 const {container}=await renderInDom(React.createElement(ControllerContext.Provider,{value:controller},React.createElement(SyncSection)));
 const click=label=>clickEl(findButton(label,container));
 const upload=async file=>{
   const el=container.querySelector('input[type=file]');
   Object.defineProperty(el,'files',{value:[file],configurable:true});
   await actFlush(()=>el.dispatchEvent(new window.Event('change',{bubbles:true})));
 };
 await upload({size:129*1024*1024});
 await click('预览恢复差异');
 assert.match(textOf(container),/无法预览/);
 await upload({size:90,text:async()=>'data'});
 for(const msg of ['备份归属不符','只支持合并','同名报告']){
  flags.error=msg;await click('预览恢复差异');assert.match(textOf(container),new RegExp(msg.slice(0,4)));
 }
 flags.error='';
 await click('预览恢复差异');
 assert.deepEqual(log.at(-1),{input:{file:'data'},mode:'merge'});
 assert.match(textOf(container),/新增 2/);
 await clickEl(container.querySelectorAll('input[type=radio]')[1]);
 await click('预览恢复差异');
 assert.match(textOf(container),/owner\/name/);
 flags.fail='资料已变化';await click('确认恢复到本机');
 assert.match(textOf(container),/已重新计算/);
 flags.error='SECRET';await click('确认恢复到本机');
 assert.doesNotMatch(textOf(container),/SECRET/);
 assert.match(textOf(container),/恢复未完成/);
 await click('取消');
 flags.error=flags.fail='';
 await click('查看历史快照');await click('恢复此快照');
 await click('预览恢复差异');
 assert.deepEqual(log.at(-1),{input:{snapshot:'POINT'},mode:'merge'});
 await click('确认恢复到本机');
 assert.match(textOf(container),/尚未上传/);
 await click('完成核对');
 assert.ok(container.querySelector('input[type=file]'));
});

test('schedule controls validate minutes and report persistence errors without exposing details',async t=>{
 t.after(cleanupDom);
 const {controller}=makeSyncController();
 const saved=[];
 controller.setSyncSchedule=patch=>saved.push(patch);
 const {container}=await renderInDom(React.createElement(ControllerContext.Provider,{value:controller},React.createElement(SyncSection)));
 const input=container.querySelector('input[type=number]');
 assert.equal(input.value,'10');
 await typeInto(input,'0');
 await blur(input);
 assert.equal(input.getAttribute('aria-invalid'),'true');
 assert.equal(saved.length,0);
 await typeInto(input,'3');
 await blur(input);
 const [,remote,daily]=container.querySelectorAll('input[type=checkbox]');
 await clickEl(remote);await clickEl(daily);
 assert.deepEqual(saved,[{minutes:3},{checkRemote:true},{daily:false}]);
 controller.setSyncSchedule=()=>{throw Error('hidden')};
 await clickEl(findButton('添加时间点',container));
 assert.match(container.textContent,/时间设置保存失败/);
 assert.doesNotMatch(container.textContent,/hidden/);
});
