import '../helpers/react-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

import {
  renderInDom,
  cleanupDom,
  clickEl,
  typeInto,
  changeSelect,
  findButton,
  textOf,
  actFlush,
} from '../helpers/react-env.mjs';
import { createMockController } from '../helpers/mock-controller.mjs';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import { RecordEditorDialog } from '../../components/record-editor-dialog.tsx';
import { InboxDetailDialog } from '../../components/inbox-detail-dialog.tsx';

const questionRec = {
  id: 'Q1', kind: 'question', title: 'Research Question 1', topic: 'AI',
  url: '', starred: false, updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'qb',
};

const baseRec = {
  id: 'R1', kind: 'note', title: 'Original Note', topic: 'LLM',
  url: 'https://example.com/r1', starred: false,
  updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'Original body',
};

// Body portal query: Base UI portals render into document.body.
function portalText() { return textOf(document.body); }
function findPortalButton(text) { return findButton(text, document.body); }

test('RecordEditorDialog new mode edits fields, links and saves; save error stays in dialog', async (t) => {
  t.after(cleanupDom);
  let saveBehavior = async () => {};
  const saved = [];
  let closed = 0;
  const { controller } = createMockController({}, {
    actions: {
      saveRecord: async (r) => { saved.push(r); return saveBehavior(r); },
    },
  });

  const view = await renderInDom(
    React.createElement(ControllerContext.Provider, { value: controller },
      React.createElement(RecordEditorDialog, {
        initial: { record: { ...baseRec, id: 'NEW1', title: '' }, isNew: true },
        questions: [questionRec],
        onClose: () => { closed++; },
      })),
  );
  void view;
  assert.ok(portalText().includes('新建正式库记录'));
  const kindSel = document.querySelector('[role="dialog"] select') || document.body.querySelector('select');
  assert.equal(kindSel.disabled, false, 'kind editable for new record');

  const inputs = [...document.body.querySelectorAll('[role="dialog"] input:not([type="checkbox"]), input:not([type="checkbox"])')];
  // Find by value or placeholder for robustness.
  const byValue = (v) => [...document.body.querySelectorAll('input')].find((i) => i.value === v);
  void inputs; void byValue;

  await typeInto(byValue('LLM'), 'Agents Topic');
  const titleInput = [...document.body.querySelectorAll('input')].find((i) => i.closest('label')?.textContent?.includes('标题'));
  await typeInto(titleInput, '  New Record Title  ');
  await changeSelect(kindSel, 'idea');
  // Toggle question checkbox on and off then on.
  const qCheck = document.body.querySelector('[role="dialog"] input[type="checkbox"]') || [...document.body.querySelectorAll('input[type="checkbox"]')].find((c) => c.closest('label')?.textContent?.includes('Research Question 1'));
  await clickEl(qCheck);
  await clickEl(qCheck);
  await clickEl(qCheck);
  // Star checkbox
  const starCheck = [...document.body.querySelectorAll('input[type="checkbox"]')].find((c) => c.closest('label')?.textContent?.includes('星标'));
  await clickEl(starCheck);

  // Force save failure first.
  saveBehavior = async () => { throw new Error('关联目标必须是已收录的研究问题'); };
  await clickEl(findPortalButton('保存'));
  assert.ok(portalText().includes('关联目标必须是已收录的研究问题'));
  assert.equal(closed, 0);

  // Now succeed -> closes and passes edited fields.
  saveBehavior = async () => {};
  await clickEl(findPortalButton('保存'));
  assert.equal(closed, 1);
  const last = saved.at(-1);
  assert.equal(last.title, '  New Record Title  ', 'dialog passes raw state; usecase trims');
  assert.equal(last.kind, 'idea');
  assert.equal(last.topic, 'Agents Topic');
  assert.deepEqual(last.links, ['Q1']);
  assert.equal(last.starred, true);
});

test('RecordEditorDialog existing mode disables kind, two-step delete and cancel/close paths', async (t) => {
  t.after(cleanupDom);
  const deleted = [];
  let closed = 0;
  const { controller } = createMockController({}, {
    actions: { deleteRecord: async (id) => { deleted.push(id); } },
  });
  await renderInDom(
    React.createElement(ControllerContext.Provider, { value: controller },
      React.createElement(RecordEditorDialog, {
        initial: { record: { ...baseRec }, isNew: false },
        questions: [],
        onClose: () => { closed++; },
      })),
  );
  assert.ok(portalText().includes('编辑正式库记录'));
  const kindSel = document.body.querySelector('select');
  assert.equal(kindSel.disabled, true, 'kind disabled when editing existing record');
  assert.equal(document.body.querySelectorAll('input[type="checkbox"]').length, 1, 'only star checkbox when no questions');

  await clickEl(findPortalButton('删除'));
  assert.ok(findPortalButton('确认删除'));
  await clickEl(findPortalButton('确认删除'));
  assert.deepEqual(deleted, ['R1']);
  assert.equal(closed, 1);

  // Cancel button calls onClose without delete.
  await clickEl(findPortalButton('取消'));
  assert.equal(closed, 2);
  assert.equal(deleted.length, 1);

  // Close button (aria-label 关闭弹窗) triggers onOpenChange(false) -> onClose.
  const closeBtn = document.querySelector('button[aria-label="关闭弹窗"]');
  assert.ok(closeBtn);
  await clickEl(closeBtn);
  assert.equal(closed, 3);
});

test('InboxDetailDialog null detail renders nothing; edit accept flow with links and Zotero hint', async (t) => {
  t.after(cleanupDom);
  const accepted = [];
  let saveBehavior = async () => {};
  const { controller, calls } = createMockController({}, {
    actions: {
      accept: async (item, overrides) => {
        accepted.push({ item, overrides });
        return saveBehavior(item, overrides);
      },
    },
  });
  const acceptedTitles = [];
  let closed = 0;
  const dismissedQuick = [];
  const makeDetail = (over = {}) => ({
    id: 'C1', category: '论文', title: 'Cand Paper', topic: 'RAG', url: 'https://arxiv.org/abs/2601.1',
    date: '2026-12-25', task: 'daily', source: 'kimi', body: 'Abstract body', status: 'pending', about: 'Q1', ...over,
  });

  await renderInDom(
    React.createElement(ControllerContext.Provider, { value: controller },
      React.createElement(InboxDetailDialog, {
        detail: null, questions: [questionRec], zoteroKeyHint: null,
        onClose: () => { closed++; }, onQuickDismiss: (it) => dismissedQuick.push(it.id), onAccepted: (title) => acceptedTitles.push(title),
      })),
  );
  assert.equal(findPortalButton('确认收录'), undefined);

  // Re-render with detail open.
  await renderInDom(
    React.createElement(ControllerContext.Provider, { value: controller },
      React.createElement(InboxDetailDialog, {
        detail: makeDetail(), questions: [questionRec], zoteroKeyHint: 'ZKEY1234',
        onClose: () => { closed++; }, onQuickDismiss: (it) => dismissedQuick.push(it.id), onAccepted: (title) => acceptedTitles.push(title),
      })),
  );
  assert.ok(portalText().includes('已在你的 Zotero 文库中'));
  await clickEl(findPortalButton('在 Zotero 中打开'));
  assert.ok(calls.some((c) => c.method === 'openExternalUrl' && c.args[0] === 'zotero://select/library/items/ZKEY1234'));

  // Default kind for 论文 is paper, links includes about Q1.
  const dialog = document.querySelector('[role="dialog"]');
  const kindSel = dialog.querySelector('select');
  assert.equal(kindSel.value, 'paper');
  const qBox = [...dialog.querySelectorAll('input[type="checkbox"]')][0];
  assert.equal(qBox.checked, true);

  // Toggle Q1 off then on, then change kind and title, then submit.
  await clickEl(qBox);
  assert.equal(qBox.checked, false);
  await clickEl(qBox);
  await changeSelect(kindSel, 'question');
  const titleInput = [...dialog.querySelectorAll('input[type="text"], input:not([type])')].pop();
  await typeInto(titleInput, 'Edited Paper Title');
  await clickEl(findPortalButton('确认收录'));
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].overrides.kind, 'question');
  assert.equal(accepted[0].overrides.title, 'Edited Paper Title');
  assert.deepEqual(accepted[0].overrides.links, ['Q1']);
  assert.deepEqual(acceptedTitles, ['Edited Paper Title']);

  // Failure path shows error text.
  saveBehavior = async () => { throw new Error('收录字段不合法'); };
  await clickEl(findPortalButton('确认收录'));
  assert.ok(portalText().includes('收录字段不合法'));

  // Quick dismiss button present on pending items.
  await clickEl(findPortalButton('忽略此候选'));
  assert.deepEqual(dismissedQuick, ['C1']);
});

test('InboxDetailDialog non-paper defaults kind note, ignores unknown about, hides dismiss for dismissed item', async (t) => {
  t.after(cleanupDom);
  const { controller } = createMockController();
  await renderInDom(
    React.createElement(ControllerContext.Provider, { value: controller },
      React.createElement(InboxDetailDialog, {
        detail: {
          id: 'C2', category: '开源', title: 'Repo Tool', topic: 'Infra', url: '',
          date: '2026-12-25', task: 'agent-x', source: '', body: 'b', status: 'dismissed', about: 'UNKNOWN_Q',
        },
        questions: [questionRec], zoteroKeyHint: null,
        onClose: () => {}, onQuickDismiss: () => {}, onAccepted: () => {},
      })),
  );
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(dialog.querySelector('select').value, 'note');
  const qBox = dialog.querySelector('input[type="checkbox"]');
  assert.equal(qBox.checked, false, 'about not in questions -> unchecked');
  assert.equal(findPortalButton('忽略此候选'), undefined, 'dismissed item has no quick dismiss button');
  assert.ok(portalText().includes('Repo Tool'));
  void actFlush;
});

test('question relations page independently, keep unsaved edits, follow feed changes and label cycles',async t=>{
 t.after(cleanupDom);
 const records=[questionRec,...Array.from({length:11},(_,i)=>({...baseRec,id:'F'+i,links:['Q1']}))];
 const reply=(id,about,status='pending')=>({id,about,status,source:'cedar',date:'2026-02-01',title:'Reply '+id,body:'Evidence '+id,url:'',reason:status==='dismissed'?'Too small':''});
 const items=[reply('F1','F1','accepted'),reply('F2','LOST','accepted'),reply('A','Q1'),reply('B','A','dismissed')];
 const {controller,setState}=createMockController({feed:{records,items,counts:{}}});
 await renderInDom(React.createElement(ControllerContext.Provider,{value:controller},React.createElement(RecordEditorDialog,{initial:{record:questionRec,isNew:false},questions:[],onClose:()=>{}})));
 const input=document.querySelector('textarea');
 await typeInto(input,'Unsaved research note');
 await clickEl(findPortalButton('关联资料 11'));
 const panel=document.querySelector('[data-testid=question-relations]');
 assert.equal(panel.querySelectorAll('li').length,10);
 await clickEl(findPortalButton('加载更多'));
 assert.equal(panel.querySelectorAll('li').length,11);
 const open=panel.querySelector('[data-relation="F0"] button');
 await clickEl(open);
 assert.ok(panel.textContent.includes(baseRec.body));
 assert.equal(panel.querySelector('a').href,baseRec.url);
 await clickEl(open);
 assert.ok(!panel.textContent.includes(baseRec.body));
 await clickEl(findPortalButton('评议与回复'));
 assert.equal(panel.querySelectorAll('li').length,4);
 for(const s of ['待确认','已忽略','已收录','循环引用','引用不存在','Too small','cedar'])assert.ok(panel.textContent.includes(s),s);
 await clickEl(panel.querySelector('[data-relation="B"] button'));
 assert.ok(panel.textContent.includes('Evidence B'));
 assert.equal(Boolean(panel.querySelector('a')),false);
 await setState({feed:{records:[questionRec],items:[],counts:{}}});
 assert.ok(panel.textContent.includes('此处还没有内容'));
 assert.equal(input.value,'Unsaved research note');
});
