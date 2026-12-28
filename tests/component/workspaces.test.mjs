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
  waitFor,
  resetHash,
} from '../helpers/react-env.mjs';
import { createMockController } from '../helpers/mock-controller.mjs';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import { calendarDay, dayOffset } from '../../lib/domain/inbox-groups.ts';
import InboxWorkspace from '../../components/inbox-workspace.tsx';
import MobileLinkDock from '../../components/mobile-link-dock.tsx';
import LibraryWorkspace from '../../components/library-workspace.tsx';
import StatsWorkspace from '../../components/stats-workspace.tsx';
import YanjianApp from '../../components/yj-app.tsx';

const wrap = (controller, el) => React.createElement(ControllerContext.Provider, { value: controller }, el);

const cand = (id, over = {}) => ({
  id, category: '论文', title: 'Candidate ' + id, topic: 'AI', url: 'https://example.com/' + id,
  date: '2026-12-25', task: 'daily', source: 'kimi', body: 'Body of ' + id, status: 'pending', reason: '', ...over,
});
const rec = (id, kind = 'note', over = {}) => ({
  id, kind, title: 'Record ' + id, topic: 'T', url: 'https://example.com/r/' + id,
  starred: false, updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'rec body ' + id, ...over,
});

test('InboxWorkspace tabs, search, source filter, dismiss+undo, accept+undo, reason tags and restore', async (t) => {
  t.after(cleanupDom);
  const items = [
    cand('C1', { about: 'Q_REC', category: '论文' }),
    cand('C2', { category: '研究', source: 'chatgpt', about: 'C3' }),
    cand('C3', { category: '开源', status: 'dismissed', reason: '无新意、太浅，灌水拼凑' }),
    cand('C4', { category: '新闻', status: 'accepted' }),
    cand('C5', { category: '兴趣', about: 'MISSING_ABOUT_X' }),
  ];
  const feed = {
    items,
    records: [rec('Q_REC', 'question')],
    counts: { pending: 3, accepted: 1, dismissed: 1, total: 5 },
  };
  let findMatchBehavior = async () => null;
  const { controller, calls,setState } = createMockController({ feed, githubConnected: true }, {
    findZoteroMatch: (...a) => findMatchBehavior(...a),
  });
  let goSettings = 0;
  const openedRecords = [];
  const view = await renderInDom(wrap(controller, React.createElement(InboxWorkspace, {
    goSettings: () => { goSettings++; },
    onOpenRecord: (id) => openedRecords.push(id),
  })));
  void view;

  const listCards = () => [...document.querySelectorAll('[data-testid="candidate-list"] ul > li')];
  assert.equal(listCards().length, 3, 'default pending tab shows 3 pending cards');
  assert.ok(document.querySelector('[data-testid="inbox-stats"]').textContent.includes('待确认 3'));

  // Dismiss C1 via card button -> undo banner appears -> undo restores C1.
  const filters = document.querySelector('[data-testid="inbox-filters-toggle"]');
  assert.equal(filters.getAttribute('aria-expanded'),'false');
  await clickEl(filters);
  assert.equal(filters.getAttribute('aria-expanded'),'true');
  const cardC1 = document.querySelector('[data-candidate-id="C1"]');
  await clickEl(cardC1.querySelector('[data-action="dismiss"]'));
  assert.ok(calls.some((c) => c.method === 'actions.dismiss' && c.args[0] === 'C1' && c.args[1] === ''));
  await setState({undo:{key:'step-1',kind:'dismiss',label:'Candidate C1',count:1}});
  assert.ok(document.body.textContent.includes('撤销'));
  await clickEl(findButton('撤销'));
  assert.ok(calls.some((c) => c.method === 'actions.undoReview' && c.args[0] === 'step-1'));
  await setState({undo:null});

  // Dismiss with reason chip button (不感兴趣) on C2 -> calls dismiss with tag.
  const cardC2 = document.querySelector('[data-candidate-id="C2"]');
  await clickEl(findButton('不感兴趣', cardC2));
  assert.ok(calls.some((c) => c.method === 'actions.dismiss' && c.args[0] === 'C2' && c.args[1] === '不感兴趣'));

  // Custom free-text reason on pending C2: empty submit is a no-op; Enter submits trimmed text; non-Enter does not.
  const c2Input = cardC2.querySelector('input[aria-label="自定义忽略理由"]');
  const expand = cardC2.querySelector('[data-action="show-reason"]');
  assert.equal(expand.getAttribute('aria-expanded'),'false');
  await clickEl(expand);
  assert.equal(expand.getAttribute('aria-expanded'),'true');
  assert.equal(document.activeElement===c2Input,true);
  const c2CustomBtn = cardC2.querySelector('[data-action="custom-reason"]');
  const c2CallsBefore = () => calls.filter((c) => c.method === 'actions.dismiss' && c.args[0] === 'C2').length;
  const beforeEmpty = c2CallsBefore();
  await clickEl(c2CustomBtn);
  assert.equal(c2CallsBefore(), beforeEmpty, 'empty custom submit ignored');
  await typeInto(c2Input, '  又是刷榜拼凑  ');
  await actFlush(() => {
    c2Input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    c2Input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'a', bubbles: true }));
  });
  assert.equal(c2CallsBefore(), beforeEmpty, 'non-Enter key does not submit');
  await actFlush(() => {
    c2Input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  assert.ok(calls.some((c) => c.method === 'actions.dismiss' && c.args[0] === 'C2' && c.args[1] === '又是刷榜拼凑'));
  await typeInto(c2Input, '增量太小');
  await clickEl(c2CustomBtn);
  assert.ok(calls.some((c) => c.method === 'actions.dismiss' && c.args[0] === 'C2' && c.args[1] === '增量太小'));

  // Quick accept C2 -> undo text 已收录：Candidate C2 -> click 撤销 restores.
  await clickEl(cardC2.querySelector('[data-action="accept"]'));
  await setState({undo:{key:'step-2',kind:'accept',label:'Candidate C2',count:1}});
  assert.ok(document.body.textContent.includes('已收录 · Candidate C2'));
  await clickEl(findButton('撤销'));
  assert.ok(calls.some((c) => c.method === 'actions.undoReview' && c.args[0] === 'step-2'));
  await setState({undo:null});

  // Switch to dismissed tab -> reason toggle chips (active aria-pressed, toggle off/on) + restore button.
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  await clickEl(tabs.find((b) => b.textContent.includes('已忽略')));
  const cardC3 = document.querySelector('[data-candidate-id="C3"]');
  assert.ok(cardC3);
  assert.equal(Boolean(cardC3.querySelector('[data-action="restore"]')), true, 'dismissed card has restore button');
  const tagBtn = (label) => [...cardC3.querySelectorAll('button[aria-pressed]')].find((b) => b.textContent.trim() === label);
  assert.equal(tagBtn('无新意').getAttribute('aria-pressed'), 'true');
  assert.equal(tagBtn('不感兴趣').getAttribute('aria-pressed'), 'false');
  await clickEl(tagBtn('无新意')); // removes 无新意 while preserving non-chip segments
  assert.ok(calls.some((c) => c.method === 'actions.dismiss' && c.args[0] === 'C3' && c.args[1] === '太浅、灌水拼凑'));
  await clickEl(tagBtn('不感兴趣')); // adds 不感兴趣
  assert.ok(calls.some((c) => c.method === 'actions.dismiss' && c.args[0] === 'C3' && c.args[1].includes('不感兴趣') && c.args[1].includes('太浅')));

  // Dismissed custom reason box initializes non-chip parts and saves combined activeTags + custom text.
  const c3Input = cardC3.querySelector('input[aria-label="自定义忽略理由"]');
  assert.equal(c3Input.value, '太浅、灌水拼凑');
  await typeInto(c3Input, '数据不公开');
  await clickEl(cardC3.querySelector('[data-action="custom-reason"]'));
  assert.ok(calls.some((c) => c.method === 'actions.dismiss' && c.args[0] === 'C3' && c.args[1] === '无新意、数据不公开'));

  await clickEl(cardC3.querySelector('[data-action="restore"]'));
  assert.ok(calls.some((c) => c.method === 'actions.restore' && c.args[0] === 'C3'));

  // Back to all tab; openAbout 1: about matches record Q_REC -> onOpenRecord.
  await clickEl(tabs.find((b) => b.textContent.includes('全部')));
  assert.equal(listCards().length, 5);
  await clickEl(document.querySelector('[data-candidate-id="C1"] [data-action="about"]'));
  assert.deepEqual(openedRecords, ['Q_REC']);

  // openAbout 2: about matches another candidate C3 (not in records) -> opens InboxDetailDialog for C3.
  findMatchBehavior = async () => ({ key: 'ZKEY99' });
  await clickEl(document.querySelector('[data-candidate-id="C2"] [data-action="about"]'));
  await actFlush();
  assert.ok(textOf(document.body).includes('已在你的 Zotero 文库中'), 'about candidate opened detail dialog with zotero hint');
  await clickEl(findButton('在 Zotero 中打开', document.body));
  assert.ok(calls.some((c) => c.method === 'openExternalUrl' && c.args[0] === 'zotero://select/library/items/ZKEY99'));
  await clickEl(document.querySelector('button[aria-label="关闭弹窗"]'));

  // findZoteroMatch rejection caught silently when opening detail via title button.
  findMatchBehavior = async () => { throw new Error('zotero offline'); };
  await clickEl(document.querySelector('[data-candidate-id="C1"] button.text-left'));
  await actFlush();
  assert.ok(document.body.querySelector('[role="dialog"]'), 'detail dialog opened despite zotero match failure');
  // Close via onQuickDismiss from inside detail dialog -> detail closed and undo shown.
  await clickEl(findButton('忽略此候选', document.body));
  assert.ok(!document.body.querySelector('[role="dialog"]'));

  // openAbout 3: unknown about id -> switches to all tab and fills search input with id.
  await clickEl(document.querySelector('[data-candidate-id="C5"] [data-action="about"]'));
  const searchInput = document.querySelector('input[aria-label="搜索候选"]');
  assert.equal(searchInput.value, 'MISSING_ABOUT_X');
  // Search narrows list to matching candidate C5.
  await typeInto(searchInput, 'Candidate C1');
  assert.equal(listCards().length, 1);
  await typeInto(searchInput, '');

  // Source select filter -> source = chatgpt (C2 only on all tab; note C1 has source kimi).
  const srcSel = document.querySelector('select[aria-label="按来源筛选"]');
  await changeSelect(srcSel, 'chatgpt');
  assert.equal(listCards().length, 1);
  assert.equal(listCards()[0].getAttribute('data-candidate-id'), 'C2');

  // Open original URL button calls controller.openExternalUrl.
  await clickEl(document.querySelector('button[aria-label="打开原文链接"]'));
  assert.ok(calls.some((c) => c.method === 'openExternalUrl' && c.args[0] === 'https://example.com/C2'));

  void goSettings;
});

test('InboxWorkspace pagination load-more, goSettings when disconnected and empty states', async (t) => {
  t.after(cleanupDom);
  const many = Array.from({ length: 55 }, (_, i) => cand('P' + i));
  const feed = { items: many, records: [], counts: { pending: 55, accepted: 0, dismissed: 0, total: 55 } };
  let goSettings = 0;
  const { controller } = createMockController({ feed, githubConnected: false, ready: true });
  const v1 = await renderInDom(wrap(controller, React.createElement(InboxWorkspace, { goSettings: () => { goSettings++; } })));
  assert.equal(document.querySelectorAll('[data-testid="candidate-list"] ul > li').length, 50);
  const moreBtn = document.querySelector('[data-action="load-more"]');
  await clickEl(moreBtn);
  assert.equal(document.querySelectorAll('[data-testid="candidate-list"] ul > li').length, 55);
  await clickEl(findButton('连接 GitHub 同步', v1.container));
  assert.equal(goSettings, 1);
  await v1.unmount();

  // Empty not-ready vs ready states.
  const { controller: c2 } = createMockController({ feed: { items: [], records: [], counts: { pending: 0, accepted: 0, dismissed: 0, total: 0 } }, ready: false });
  const v2 = await renderInDom(wrap(c2, React.createElement(InboxWorkspace, { goSettings: () => {} })));
  assert.ok(textOf(v2.container).includes('正在加载本机数据…'));
  await v2.unmount();

  const { controller: c3 } = createMockController({ feed: { items: [], records: [], counts: { pending: 0, accepted: 0, dismissed: 0, total: 0 } }, ready: true, githubConnected: true });
  const v3 = await renderInDom(wrap(c3, React.createElement(InboxWorkspace, { goSettings: () => {} })));
  assert.ok(textOf(v3.container).includes('这里暂时没有候选'));
  assert.ok(textOf(v3.container).includes('Agent 投递新报告后，点击右上角同步即可拉取。'));
});

test('LibraryWorkspace filters, stars, external push/link buttons, pagination, new/edit dialog and deleted restore', async (t) => {
  t.after(cleanupDom);
  const records = Array.from({ length: 53 }, (_, i) => rec('R' + i, ['question', 'paper', 'note', 'idea'][i % 4], {
    starred: i === 0, links: i === 5 ? ['R0', 'MISSING_LINK'] : [],
  }));
  const integrations = {
    version: 1,
    links: {
      R0: { zotero: { key: 'ZKEY1234' }, obsidian: { path: 'Dir/R0.md', vault: 'V' } },
    },
  };
  const mock = createMockController({
    feed: { items: [], records, counts: { pending: 0, accepted: 0, dismissed: 0, total: 0 } },
    integrations,
    pendingExternal: { 'zotero:R1': true, 'obsidian:R2': true },
  }, {
    listDeletedRecords: async () => [
      { tombstone: { id: 'DEL1', kind: 'note', deletedAt: '2026-12-24T10:00:00.000Z', deviceId: 'd' }, record: rec('DEL1', 'note', { title: 'Deleted Note Title' }) },
      { tombstone: { id: 'DEL_NO_CONTENT', kind: 'idea', deletedAt: '2026-12-23T10:00:00.000Z', deviceId: 'd' }, record: null },
    ],
  });
  const { controller, calls } = mock;
  let closeRecordCalls = 0;
  await renderInDom(wrap(controller, React.createElement(LibraryWorkspace, {
    initialRecordId: undefined,
    onCloseRecord: () => { closeRecordCalls++; },
  })));

  const items = () => [...document.querySelectorAll('[data-testid="library-list"] > li')];
  assert.equal(items().length, 50, 'windowed page size 50');
  await clickEl(findButton('加载更多'));
  assert.equal(items().length, 53);

  // Kind filter buttons.
  await clickEl([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '论文'));
  const paperOnly = items();
  assert.ok(paperOnly.length > 0 && paperOnly.every((li) => li.textContent.includes('论')));
  await clickEl([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '全部'));

  // Star-only filter.
  await clickEl(findButton('仅星标'));
  assert.equal(items().length, 1);
  await clickEl(findButton('仅星标'));

  // Search input filters.
  await typeInto(document.querySelector('input[aria-label="搜索正式库"]'), 'Record R52');
  assert.equal(items().length, 1);
  await typeInto(document.querySelector('input[aria-label="搜索正式库"]'), 'no-such-record-xyz');
  assert.ok(document.body.textContent.includes('正式库暂无匹配记录'));
  await typeInto(document.querySelector('input[aria-label="搜索正式库"]'), '');

  // Star toggle button aria labels.
  await clickEl(document.querySelector('button[aria-label="取消星标"]'));
  assert.ok(calls.some((c) => c.method === 'actions.toggleStar' && c.args[0] === 'R0'));
  await clickEl(document.querySelector('button[aria-label="加星标"]'));

  // External buttons: R0 has linked Zotero/Obsidian and linksTitles text; R1/R2 pending disabled labels.
  assert.ok(document.body.textContent.includes('已关联 Zotero'));
  assert.ok(document.body.textContent.includes('推送中…'));
  assert.ok(document.body.textContent.includes('写入中…'));
  assert.ok(document.body.textContent.includes('关联：Record R0'));
  await clickEl(findButton('在 Zotero 打开'));
  assert.ok(calls.some((c) => c.method === 'openExternalUrl' && c.args[0] === 'zotero://select/library/items/ZKEY1234'));
  await clickEl(findButton('在 Obsidian 打开'));
  assert.ok(calls.some((c) => c.method === 'openObsidianLink' && c.args[0] === 'R0'));
  // A non-pending push button (R3 推 Zotero) calls pushZotero.
  await clickEl(findButton('推 Zotero'));
  assert.ok(calls.some((c) => c.method === 'pushZotero'));
  await clickEl(findButton('推 Obsidian'));
  assert.ok(calls.some((c) => c.method === 'pushObsidian'));

  // New record dialog via 新建记录 -> opens modal -> close via 取消 calls onCloseRecord.
  await clickEl(findButton('新建记录'));
  assert.ok(document.body.textContent.includes('新建正式库记录'));
  await clickEl(findButton('取消', document.body.querySelector('[role="dialog"]') || document.body));
  assert.equal(closeRecordCalls, 1);

  // Open existing row via title button -> edit dialog; close via Close X.
  await clickEl(document.querySelector('button.text-left'));
  assert.ok(document.body.textContent.includes('编辑正式库记录'));
  await clickEl(document.querySelector('button[aria-label="关闭弹窗"]'));
  assert.equal(closeRecordCalls, 2);

  // Deleted records <details> toggle -> loads list -> restores one with content, disables one without.
  const details = document.querySelector('details');
  await actFlush(() => {
    details.open = true;
    details.dispatchEvent(new window.Event('toggle'));
  });
  await actFlush();
  assert.ok(document.body.textContent.includes('Deleted Note Title'));
  const restoreBtns = [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === '恢复');
  assert.equal(restoreBtns.length, 2);
  const disabledRestore = restoreBtns.find((b) => b.disabled);
  assert.ok(disabledRestore, 'deleted row without backup content has disabled restore');
  const enabledRestore = restoreBtns.find((b) => !b.disabled);
  await clickEl(enabledRestore);
  assert.ok(calls.some((c) => c.method === 'restoreDeletedRecord' && c.args[0] === 'DEL1'));
});

test('LibraryWorkspace initialRecordId opens editor on mount and works without onCloseRecord callback', async (t) => {
  t.after(cleanupDom);
  const records = [rec('INIT1', 'idea', { title: 'Initial Deep Link Record' })];
  const { controller } = createMockController({ feed: { items: [], records, counts: { pending: 0, accepted: 0, dismissed: 0, total: 0 } } });
  await renderInDom(wrap(controller, React.createElement(LibraryWorkspace, { initialRecordId: 'INIT1' })));
  assert.ok(document.body.textContent.includes('编辑正式库记录'), 'initialRecordId auto-opens editor');
  await clickEl(findButton('取消', document.body));
  assert.ok(!document.body.querySelector('[role="dialog"]'), 'closes cleanly without onCloseRecord prop');

  // Unknown initialRecordId -> no dialog initially; details with empty listDeletedRecords shows empty text.
  const { controller: c2 } = createMockController({ feed: { items: [], records, counts: { pending: 0, accepted: 0, dismissed: 0, total: 0 } } });
  await renderInDom(wrap(c2, React.createElement(LibraryWorkspace, { initialRecordId: 'NOPE_ID' })));
  assert.ok(!document.body.querySelector('[role="dialog"]'), 'unknown initialRecordId does not open editor');
  const detailsList = [...document.querySelectorAll('details')].pop();
  await actFlush(() => {
    detailsList.open = true;
    detailsList.dispatchEvent(new window.Event('toggle'));
  });
  assert.ok(document.body.textContent.includes('没有可恢复的已删除记录。'));
});

test('InboxWorkspace renders folded source badge, searches/filters folded metadata and opens folded detail via about', async (t) => {
  t.after(cleanupDom);
  const folded = [
    { id: 'G_MAIN', source: 'kimi', date: '2026-12-25', task: 'agent-kimi', title: 'Shared paper', body: 'Main body text' },
    { id: 'G_SUB', source: 'claude', date: '2026-12-24', task: 'agent-claude', title: 'Alt paper title', body: 'SpecialFoldedKeyword 来自 Claude 的理由' },
  ];
  const items = [
    cand('G_MAIN', { title: 'Shared paper', source: 'kimi', dedupKey: 'url:https://example.com/p', folded }),
    cand('ABOUT_ON_FOLDED', { title: 'Cross review pointing to folded sibling', about: 'G_SUB', source: 'other-src' }),
    cand('PLAIN1', { title: 'Plain candidate', source: 'solo-src' }),
  ];
  const feed = {
    items,
    records: [],
    counts: { pending: 3, accepted: 0, dismissed: 0, total: 3 },
  };
  const { controller } = createMockController({ feed, githubConnected: true });
  await renderInDom(wrap(controller, React.createElement(InboxWorkspace, {
    goSettings: () => {},
    onOpenRecord: () => {},
  })));

  const listCards = () => [...document.querySelectorAll('[data-testid="candidate-list"] ul > li')];
  assert.equal(listCards().length, 3);

  const gCard = document.querySelector('[data-candidate-id="G_MAIN"]');
  const badge = gCard.querySelector('[data-testid="folded-sources"]');
  assert.ok(badge, 'folded group badge rendered');
  assert.ok(badge.textContent.includes('同篇推荐 2 条') && badge.textContent.includes('kimi、claude'));
  assert.equal(document.querySelector('[data-candidate-id="PLAIN1"] [data-testid="folded-sources"]'), null, 'non-folded card has no badge');

  // Source filter includes folded sources from useMemo and matches via folded summary.
  const srcSel = document.querySelector('select[aria-label="按来源筛选"]');
  assert.ok([...srcSel.options].some((o) => o.value === 'claude'), 'folded source appears in dropdown options');
  await changeSelect(srcSel, 'claude');
  assert.equal(listCards().length, 1);
  assert.equal(listCards()[0].getAttribute('data-candidate-id'), 'G_MAIN');
  await changeSelect(srcSel, 'solo-src');
  assert.equal(listCards().length, 1);
  assert.equal(listCards()[0].getAttribute('data-candidate-id'), 'PLAIN1');
  await changeSelect(srcSel, '');

  // Keyword search reaches inside folded candidates' body, and can miss cleanly.
  const searchInput = document.querySelector('input[aria-label="搜索候选"]');
  await typeInto(searchInput, 'SpecialFoldedKeyword');
  assert.equal(listCards().length, 1);
  assert.equal(listCards()[0].getAttribute('data-candidate-id'), 'G_MAIN');
  await typeInto(searchInput, 'no-match-at-all-xyz');
  assert.equal(listCards().length, 0);
  await typeInto(searchInput, '');

  // about pointing to a folded sibling id opens the group detail dialog showing other rationales.
  const aboutCard = document.querySelector('[data-candidate-id="ABOUT_ON_FOLDED"]');
  await clickEl(aboutCard.querySelector('[data-action="about"]'));
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog, 'detail dialog opened from about pointing into folded summary');
  assert.ok(dialog.textContent.includes('同篇共 2 份推荐'));
  assert.ok(dialog.textContent.includes('SpecialFoldedKeyword 来自 Claude 的理由'));
  assert.ok(dialog.textContent.includes('Alt paper title'));

  await clickEl(document.querySelector('button[aria-label="关闭弹窗"]'));
});

function richStats(days = 14) {
  return {
    days,
    startDate: '2026-12-13',
    endDate: '2026-12-26',
    overview: { total: 12, accepted: 5, dismissed: 3, pending: 4, paperTotal:8, paperReviewed:6,paperAccepted:4, decidedAcceptRate: 2 / 3, aboutTotal: 3, aboutAccepted: 1, aboutPending: 1 },
    bySource: [
      { source: 'alpha', total: 8, accepted: 3, dismissed: 2, pending: 0, decidedAcceptRate: 0.6, aboutCount: 2, paperTotal:5,paperReviewed:5,paperDeliveries:6,exclusive:4,shared:1,repeats:1,repeatRate:1/6,trend:[{date:'2026-12-15',total:8,accepted:3,paperReviewed:5,decidedAcceptRate:0.6}] },
      { source: 'beta', total: 4, accepted: 0, dismissed: 0, pending: 3, decidedAcceptRate: null, aboutCount: 1,paperTotal:3,paperReviewed:0,paperDeliveries:3,exclusive:3,shared:0,repeats:0,repeatRate:0,trend:[{date:'2026-12-16',total:4,accepted:0,paperReviewed:0,decidedAcceptRate:null}] },
    ],
    reasons: [{ tag: '太浅', count: 2 }, { tag: '未填理由', count: 1 }],
    latency: { sameDay: 1, within1Day: 1, days2to3: 0, over3Days: 0, totalMeasured: 2 },
    positive: { starredRecords: 5, questionRecords: 2 },
  };
}

test('StatsWorkspace renders all sections, switches windows, manual refresh and renders empty/all-time state', async (t) => {
  t.after(cleanupDom);
  const seenArgs = [];
  const reviewStats = async (days = 14) => {
    seenArgs.push(days);
    return richStats(days);
  };
  const { controller } = createMockController({ githubConnected: true }, {
    actions: { reviewStats },
  });
  await renderInDom(wrap(controller, React.createElement(StatsWorkspace)));

  await waitFor(() => Boolean(document.querySelector('[data-testid="stats-overview"]')), 2500, 'stats loaded');
  const text = document.querySelector('[data-testid="stats-overview"]').textContent;
  assert.ok(text.includes('alpha') && text.includes('beta'));
  assert.ok(text.includes('已审收录率 60%') && text.includes('已审收录率67%'));
  assert.ok(text.includes('太浅') && text.includes('未填理由') && text.includes('星标记录'));
  assert.ok(text.includes('2026-12-13 至 2026-12-26'));
  assert.match(text,/已审收录率 暂无数据/);
  assert.match(text,/独家 4 篇 · 多来源 1 篇/);
  assert.match(text,/同来源重复 1 次 · 重复率 17%/);
  assert.match(text,/论文 8 篇 · 已审 6 篇 · 收录 4 篇/);
  await clickEl(document.querySelector('[data-testid="source-trend"] summary'));
  assert.equal(document.querySelector('[data-testid="source-trend"]').open,true);

  const callsBefore = seenArgs.length;
  assert.ok(callsBefore >= 1);

  await clickEl(findButton('近 7 天'));
  await waitFor(() => seenArgs.includes(7), 2500, '7d window requested');
  assert.equal(document.querySelector('button[aria-pressed="true"]').textContent.trim(), '近 7 天');

  await clickEl(findButton('全部时间'));
  await waitFor(() => seenArgs.includes(null), 2500, 'all window requested');
  await waitFor(() => document.querySelector('[data-testid="stats-overview"]').textContent.includes('全部历史（截至'), 2500, 'all-time range text rendered');

  await clickEl(findButton('重新计算'));
  await waitFor(() => seenArgs.length >= callsBefore + 3, 2500, 'manual refresh re-ran compute');
});

test('StatsWorkspace covers default mock empty window rows/reasons placeholders and all-time switch', async (t) => {
  t.after(cleanupDom);
  const { controller } = createMockController();
  await renderInDom(wrap(controller, React.createElement(StatsWorkspace)));
  await waitFor(() => Boolean(document.querySelector('[data-testid="stats-overview"]')), 2500, 'default mock stats loaded');

  await clickEl(findButton('全部时间'));
  await waitFor(() => document.querySelector('[data-testid="stats-overview"]').textContent.includes('该时间窗口内暂无候选记录'), 2500, 'empty bySource placeholder shown');
  assert.ok(document.querySelector('[data-testid="stats-overview"]').textContent.includes('窗口内暂无已忽略的候选'));
  assert.ok(document.querySelector('[data-testid="stats-overview"]').textContent.includes('全部历史（截至'));
});

test('StatsWorkspace shows loading state, error alert with reason, and recovers on manual refresh', async (t) => {
  t.after(cleanupDom);
  const never = { controller: createMockController({}, { actions: { reviewStats: () => new Promise(() => {}) } }).controller };
  const v1 = await renderInDom(wrap(never.controller, React.createElement(StatsWorkspace)));
  assert.ok(document.querySelector('[data-testid="stats-loading"]'), 'loading placeholder visible before resolve');
  await cleanupDom();
  void v1;

  let shouldFail = true;
  const { controller } = createMockController({}, {
    actions: {
      reviewStats: async (days = 14) => {
        if (shouldFail) throw new Error('统计炸了');
        return richStats(days);
      },
    },
  });
  await renderInDom(wrap(controller, React.createElement(StatsWorkspace)));
  await waitFor(() => Boolean(document.querySelector('[role="alert"]')), 2500, 'error alert shown');
  assert.equal(document.querySelector('[role="alert"]').textContent, '统计炸了');
  assert.equal(document.querySelector('[data-testid="stats-overview"]'), null);

  shouldFail = false;
  await clickEl(findButton('重新计算'));
  await waitFor(() => Boolean(document.querySelector('[data-testid="stats-overview"]')), 2500, 'recovered stats shown');
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test('YanjianApp renders #stats page via hash route and mobile bottom nav has 5 columns including stats link', async (t) => {
  t.after(cleanupDom);
  resetHash('#inbox');
  const { controller } = createMockController({}, {
    actions: { reviewStats: async (days = 14) => richStats(days) },
  });
  await renderInDom(React.createElement(YanjianApp, { controller }));
  await waitFor(() => Boolean(findButton('连接 GitHub 同步')), 2500, 'inbox loaded first');

  const mobileNav = document.querySelector('nav[aria-label="移动端主导航"]');
  const statsLink = mobileNav.querySelector('a[href="#stats"]');
  assert.ok(statsLink, 'mobile bottom nav contains stats link');
  assert.ok(mobileNav.querySelector('.grid-cols-5'), 'mobile bottom nav uses 5-column grid');

  await actFlush(() => {
    resetHash('#stats');
    window.dispatchEvent(new window.Event('hashchange'));
  });
  await waitFor(() => Boolean(document.querySelector('[data-testid="stats-overview"]')), 2500, 'stats workspace rendered under #stats route');
  assert.ok(statsLink.getAttribute('aria-current') === 'page');
  resetHash('#inbox');
});

test('MobileLinkDock hidden by default, consumes system shared links and supports manual submit with error', async (t) => {
  t.after(cleanupDom);
  const ctrlPlain = createMockController().controller;
  const v0 = await renderInDom(wrap(ctrlPlain, React.createElement(MobileLinkDock)));
  assert.equal(document.querySelector('[data-testid="mobile-link-dock"]'), null);
  await cleanupDom();
  void v0;

  const submitted = [];
  const ctrl = createMockController().controller;
  ctrl.supportsShareInbox = true;
  ctrl.submitSharedUrl = async (u) => { if (u.includes('bad')) throw new Error('链接无效'); submitted.push(u); };
  ctrl.consumeSharedUrls = async () => ['https://example.com/shared1', 'https://example.com/bad-shared'];
  await renderInDom(wrap(ctrl, React.createElement(MobileLinkDock)));
  await waitFor(() => document.body.textContent.includes('已把 1 条系统分享链接投入收件箱'), 2500, 'shared consume notice');
  assert.ok(submitted.includes('https://example.com/shared1'));

  const input = document.querySelector('input[aria-label="待投递链接 URL"]');
  const dock = document.querySelector('[data-testid="mobile-link-dock"]');
  const findDockBtn = () => [...dock.querySelectorAll('button')].find((b) => b.textContent.includes('投递'));
  assert.equal(findDockBtn().disabled, true);
  await typeInto(input, 'https://example.com/manual');
  assert.equal(findDockBtn().disabled, false);
  await clickEl(findDockBtn());
  await waitFor(() => document.body.textContent.includes('已投入收件箱，来源 share'), 2500, 'manual submit success');
  assert.equal(input.value, '');

  await typeInto(input, 'https://example.com/bad-manual');
  await clickEl(findDockBtn());
  await waitFor(() => document.body.textContent.includes('链接无效'), 2500, 'manual submit error shown');
});

test('MobileLinkDock polls bridge consumeSharedUrls on interval for warm shares', async (t) => {
  t.after(cleanupDom);
  let consumeCalls = 0;
  const ctrl = createMockController().controller;
  ctrl.supportsShareInbox = true;
  ctrl.consumeSharedUrls = async () => { consumeCalls++; return []; };
  await renderInDom(wrap(ctrl, React.createElement(MobileLinkDock, { intervalMs: 20 })));
  await waitFor(() => consumeCalls >= 2, 2000, 'interval poll fired at least twice');
});

test('InboxWorkspace protects accepted records and reports failed writes before showing success', async t => {
  t.after(cleanupDom);
  const items = [cand('ONE'), cand('TWO', { status: 'accepted', recordId: 'R1' })];
  const feed = { items, records: [rec('R1')], counts: { total: 2, pending: 1, accepted: 1, dismissed: 0 } };
  const opened = [], appended = [];
  const failed = async () => { throw new Error('Storage unavailable'); };
  const { controller } = createMockController({ feed }, { actions: {
    accept: failed, dismiss: failed,
    appendPerspective: async (item, text) => {
      if (text === 'bad') return failed();
      const fresh = !appended.includes(text);
      appended.push(text);
      assert.equal(item.recordId, 'R1');
      return fresh;
    },
  } });
  await renderInDom(wrap(controller, React.createElement(InboxWorkspace, { goSettings() {}, onOpenRecord: id => opened.push(id) })));
  for (const action of ['accept', 'dismiss']) {
    await clickEl(document.querySelector('[data-action="' + action + '"]'));
    assert.match(document.querySelector('[role="alert"]').textContent, /Storage unavailable/);
    assert.doesNotMatch(textOf(document.body), /撤销|已收录：Candidate/);
  }
  await clickEl([...document.querySelectorAll('[role="tab"]')].find(b => b.textContent.includes('全部')));
  assert.equal(document.querySelectorAll('[data-candidate-id="TWO"] [data-action="dismiss"]').length, 0);
  const open = () => clickEl(document.querySelector('[data-candidate-id="TWO"] [data-action="perspective"]'));
  await open();
  assert.equal(Boolean(findButton('确认收录')), false);
  await clickEl(findButton('查看正式记录'));
  assert.deepEqual(opened, ['R1']);
  await open();
  const draft = () => document.querySelector('[role="dialog"] textarea');
  assert.equal(draft().value, 'Body of TWO');
  await typeInto(draft(), '');
  assert.equal(findButton('确认追加').disabled, true);
  await typeInto(draft(), 'bad');
  await clickEl(findButton('确认追加'));
  assert.match(document.querySelector('[role="dialog"] [role="alert"]').textContent, /Storage unavailable/);
  assert.equal(draft().value, 'bad');
  await typeInto(draft(), 'selected');
  await clickEl(findButton('确认追加'));
  assert.match(textOf(document.body), /已追加到正式记录/);
  await open();
  await typeInto(draft(), 'selected');
  await clickEl(findButton('确认追加'));
  assert.match(textOf(document.body), /这段观点已在笔记中/);
  assert.deepEqual(appended, ['selected', 'selected']);
});

test('workspace shows a blocked undo without overwriting the edit and can skip only that step',async(t)=>{
  t.after(cleanupDom);
  const {controller,calls}=createMockController({
    undo:{key:'current',label:'Paper',kind:'append',count:2}
  },{actions:{undoReview:async()=>{throw new Error('内容或关联已有修改，已保留当前版本')}}});
  await renderInDom(wrap(controller,React.createElement(InboxWorkspace,{goSettings:()=>{}})));
  assert.match(document.body.textContent,/可撤销 2 步/);
  await clickEl(findButton('撤销'));
  assert.match(document.body.textContent,/已保留当前版本/);
  await clickEl(findButton('跳过这一步'));
  assert.ok(calls.some(c=>c.method==='actions.skipUndo'&&c.args[0]==='current'));
});

test('Zotero batch confirms only checked records, allows cancel and reports partial delivery', async (t) => {
  t.after(cleanupDom);
  const sent = [];
  const {controller} = createMockController({
    feed: { items: [], records: [rec('B1','paper'),rec('B2','paper'),rec('B3','paper')], counts: {pending:0,accepted:0,dismissed:0,total:0} },
    credentialStatus: { zotero:true },
  }, { pushZoteroBatch:async(ids)=>{sent.push([...ids]);return {sent:1,total:ids.length};} });
  await renderInDom(wrap(controller, React.createElement(LibraryWorkspace, {})));
  const choices=()=>[...document.querySelectorAll('[data-testid="library-list"] input[type="checkbox"]')];
  await clickEl(findButton('批量推送到 Zotero'));
  await clickEl(choices()[0]);
  await clickEl(findButton('取消选择'));
  assert.equal(choices().length,0);
  await clickEl(findButton('批量推送到 Zotero'));
  for(const i of [1,0,1,2]) await clickEl(choices()[i]);
  assert.deepEqual(sent,[]);
  await clickEl(findButton('推送所选 2 篇到 Zotero'));
  assert.deepEqual(sent,[['B1','B3']]);
  assert.match(document.body.textContent,/Zotero 已完成 1 \/ 2 篇/);
  assert.equal(choices().length,0);
});

test('InboxWorkspace opens the latest pending period, resets date windows per filter and keeps paging independent',async t=>{
  t.after(cleanupDom);
  const day=calendarDay(new Date());
  const items=[cand('A',{date:day,status:'accepted'}),cand('Y',{date:dayOffset(day,-1)}),cand('R',{date:dayOffset(day,-6)}),...Array.from({length:51},(_,i)=>cand('Old'+i,{date:dayOffset(day,-7)}))];
  const {controller}=createMockController({ready:true,feed:{items,records:[],counts:{pending:53,accepted:1,dismissed:0,total:54}}});
  await renderInDom(wrap(controller,React.createElement(InboxWorkspace, {goSettings:()=>{}})));
  const count=()=>document.querySelectorAll('[data-candidate-id]').length;
  const period=key=>document.querySelector('[data-period="'+key+'"] h2 button');
  assert.equal(count(),1);
  assert.equal(period('yesterday').getAttribute('aria-expanded'),'true');
  await clickEl(document.querySelectorAll('[role="tab"]')[2]);
  assert.equal(period('today').getAttribute('aria-expanded'),'false');
  assert.equal(period('yesterday').getAttribute('aria-expanded'),'true');
  assert.deepEqual([...document.querySelectorAll('[data-testid="period-count"]')].map(el=>Number(el.textContent)),[1,1,1,51]);
  await clickEl(period('earlier'));
  assert.equal(count(),51);
  await clickEl(document.querySelector('[data-action="load-more"]'));
  assert.equal(count(),52);
  await clickEl(period('yesterday'));
  assert.equal(count(),51);
  const from=document.querySelector('[data-testid="inbox-from"]');
  const to=document.querySelector('[data-testid="inbox-through"]');
  await typeInto(from,day);
  assert.equal(count(),1);
  await typeInto(to,dayOffset(day,-1));
  assert.match(document.body.textContent,/起始日期不能晚于截止日期/);
  await typeInto(from,dayOffset(day,-5));
  await typeInto(to,dayOffset(day,-2));
  assert.match(document.body.textContent,/没有符合筛选条件/);
  await clickEl(findButton('清除筛选条件'));
  assert.equal(from.value,'');
  assert.equal(to.value,'');
  await clickEl(period('earlier'));
  assert.equal(count(),51);
});

test('removing a keyboard-reviewed card focuses the adjacent action, then the active tab', async (t) => {
  t.after(cleanupDom);
  const feedFor = (...ids) => ({
    items: ids.map(id => cand(id)), records: [],
    counts: { pending: ids.length, accepted: 0, dismissed: 0, total: ids.length },
  });
  const { controller, setState } = createMockController({ feed: feedFor('F1', 'F2', 'F3') });
  await renderInDom(wrap(controller, React.createElement(InboxWorkspace, {
    goSettings: () => {}, onOpenRecord: () => {},
  })));
  const review = async (id, key, ...remaining) => {
    const button = document.querySelector('[data-candidate-id="' + id + '"] [data-action="dismiss"]');
    await actFlush(() => {
      button.focus();
      button.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));
      button.click();
    });
    await setState({ feed: feedFor(...remaining) });
  };
  const focused = () => document.activeElement.closest('[data-candidate-id]')?.dataset.candidateId;
  await review('F1', 'Enter', 'F2', 'F3');
  assert.equal(focused(), 'F2');
  await review('F3', ' ', 'F2');
  assert.equal(focused(), 'F2');
  await review('F2', 'Enter');
  assert.equal(document.activeElement.matches('[role="tab"][aria-selected="true"]'), true);
});
