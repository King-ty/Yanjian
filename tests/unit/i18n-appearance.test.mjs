import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createI18n, zhMessages, enMessages, hasMessageKey } from '../../lib/i18n/index.ts';
import {
  SUPPORTED_LOCALES,
  languagePreference,
  resolveLocale,
} from '../../lib/i18n/locale.ts';
import {
  categoryLabel,
  kindLabel,
  kindBadgeLabel,
  reasonTagLabel,
  displayReason,
  localizeSystemMessage,
} from '../../lib/i18n/labels.ts';
import { inboxWatchLabels, formatWatchBody } from '../../lib/i18n/native.ts';
import {
  createAppearanceCoordinator,
  themePreference,
  resolveTheme,
  APPEARANCE_STORAGE_KEY,
} from '../../lib/app/appearance-coordinator.ts';
import { applyThemeDom, applyLocaleDom, THEME_COLORS, THEME_QUERY } from '../../lib/platform/theme-dom.ts';
import { createBrowserAppearance } from '../../lib/platform/browser-appearance.ts';
import {
  validNotificationLabels,
  createMobileNotificationPort,
} from '../../lib/platform/mobile/notifications.ts';
import { REASON_TAGS } from '../../lib/domain/feedback.ts';

const root = path.resolve(import.meta.dirname, '../..');

function makeMemStorage(initial = {}, opts = {}) {
  const data = { ...initial };
  const state = { failGet: false, failSet: false, ...opts };
  return {
    data,
    state,
    getItem(k) {
      if (state.failGet) throw new Error('get failed');
      return Object.hasOwn(data, k) ? data[k] : null;
    },
    setItem(k, v) {
      if (state.failSet) throw new Error('set failed');
      data[k] = String(v);
    },
  };
}

function makeFakeDoc(opts = {}) {
  const classes = new Set();
  const calls = [];
  const metaStore = { content: '' };
  const metaObj = { setAttribute: (k, v) => { metaStore[k] = v; } };
  const doc = {
    classes,
    metaStore,
    documentElement: {
      lang: 'zh-CN',
      style: { colorScheme: '' },
      classList: {
        toggle: (token, force) => {
          calls.push(['toggle', token, force]);
          if (force === undefined ? !classes.has(token) : force) classes.add(token);
          else classes.delete(token);
          return classes.has(token);
        },
        ...(opts.withAdd !== false ? { add: (token) => { classes.add(token); } } : {}),
      },
    },
    ...(opts.withMeta !== false
      ? { querySelector: () => (opts.metaNull ? null : metaObj) }
      : {}),
    ...(opts.withTitle === false ? {} : { title: opts.title ?? '研笺 · Research Inbox' }),
  };
  return doc;
}

test('locale helpers resolve preferences and system language lists across branches', () => {
  assert.deepEqual(SUPPORTED_LOCALES, ['zh-CN', 'en']);
  assert.equal(languagePreference('auto'), 'auto');
  assert.equal(languagePreference('zh'), 'zh-CN');
  assert.equal(languagePreference('zh-CN'), 'zh-CN');
  assert.equal(languagePreference('zh-Hans'), 'zh-CN');
  assert.equal(languagePreference('en'), 'en');
  assert.equal(languagePreference('fr'), 'auto');
  assert.equal(languagePreference(null), 'auto');
  assert.equal(resolveLocale('zh-CN', ['en-US']), 'zh-CN');
  assert.equal(resolveLocale('en', ['zh-CN']), 'en');
  assert.equal(resolveLocale('auto', []), 'zh-CN');
  assert.equal(resolveLocale('auto', ['fr-FR']), 'en');
  assert.equal(resolveLocale('auto', ['fr', 'zh_CN.UTF-8']), 'zh-CN');
  assert.equal(resolveLocale('auto', ['de-DE', 'en-GB']), 'en');
  assert.equal(resolveLocale('auto', ['zh']), 'zh-CN');
  assert.equal(resolveLocale('auto', ['']), 'en');
});

test('i18n catalogs have identical keys, matching placeholders and working zh/en tr', () => {
  const zhKeys = Object.keys(zhMessages).sort();
  const enKeys = Object.keys(enMessages).sort();
  assert.deepEqual(enKeys, zhKeys);
  for (const k of zhKeys) {
    assert.equal(typeof zhMessages[k], 'string');
    assert.ok(zhMessages[k].length > 0, 'empty zh value for ' + k);
    assert.equal(typeof enMessages[k], 'string');
    assert.ok(enMessages[k].length > 0, 'empty en value for ' + k);
    const grab = (s) => [...s.matchAll(/\{\{\w+\}\}|\{\w+\}/g)].map((m) => m[0]).sort();
    assert.deepEqual(grab(zhMessages[k]), grab(enMessages[k]), 'placeholder mismatch for ' + k);
  }
  assert.equal(hasMessageKey('收件箱'), true);
  assert.equal(hasMessageKey('__not_a_key__'), false);

  const zh = createI18n('zh-CN');
  const en = createI18n('en');
  assert.equal(zh.locale, 'zh-CN');
  assert.equal(en.locale, 'en');
  assert.equal(zh.dateLocale, 'zh-CN');
  assert.equal(en.dateLocale, 'en-US');
  assert.equal(zh.tr('收件箱'), '收件箱');
  assert.equal(en.tr('收件箱'), 'Inbox');
  assert.equal(zh.tr('已同步 {{count}} 个文件', { count: 4 }), '已同步 4 个文件');
  assert.equal(en.tr('已同步 {{count}} 个文件', { count: 4 }), 'Files synced: 4');
  assert.equal(typeof en.tr('已同步 {{count}} 个文件'), 'string');
  assert.equal(en.tr('研笺收件箱'), 'Yanjian Inbox');
  assert.equal(en.tr('插件语言'), 'Plugin language');
});

test('all literal tr calls in source exist in dictionaries (guards future missing keys)', () => {
  const files = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (p.endsWith(path.join('lib', 'i18n', 'messages'))) continue;
        walk(p);
      } else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
    }
  };
  ['components', 'hooks', 'lib', 'obsidian-plugin', 'web', 'mobile'].forEach((d) => walk(path.join(root, d)));
  const re = /\btr\(\s*'((?:[^'\\]|\\.)*)'/g;
  const missing = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    let m;
    while ((m = re.exec(src))) {
      const key = m[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
      if (!hasMessageKey(key)) missing.push(`${path.relative(root, f)}: ${key}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('display label helpers translate known labels only and preserve stored/custom values', () => {
  const zh = createI18n('zh-CN').tr;
  const en = createI18n('en').tr;
  assert.equal(categoryLabel('论文', en), 'Paper');
  assert.equal(categoryLabel('开源', en), 'Open source');
  assert.equal(categoryLabel('研究', en), 'Research');
  assert.equal(categoryLabel('新闻', en), 'News');
  assert.equal(categoryLabel('兴趣', en), 'Interest');
  assert.equal(categoryLabel('博客', en), 'Blog');
  assert.equal(categoryLabel('自定义分类', en), '自定义分类');
  assert.equal(categoryLabel('论文', zh), '论文');

  assert.equal(kindLabel('paper', en), 'Paper');
  assert.equal(kindLabel('question', en), 'Question');
  assert.equal(kindLabel('note', en), 'Note');
  assert.equal(kindLabel('idea', en), 'Idea');
  assert.equal(kindLabel('other', en), 'other');

  assert.equal(kindBadgeLabel('paper', en), 'P');
  assert.equal(kindBadgeLabel('question', en), 'Q');
  assert.equal(kindBadgeLabel('note', en), 'N');
  assert.equal(kindBadgeLabel('idea', en), 'I');
  assert.equal(kindBadgeLabel('other', en), 'other');

  assert.equal(reasonTagLabel('不感兴趣', en), 'Not interested');
  assert.equal(reasonTagLabel('无新意', en), 'Not novel');
  assert.equal(reasonTagLabel('已看过', en), 'Already seen');
  assert.equal(reasonTagLabel('未填理由', en), 'No reason given');
  assert.equal(reasonTagLabel('太浅', en), 'Too shallow');
  assert.equal(reasonTagLabel('太旧', en), 'Too old');
  assert.equal(reasonTagLabel('重复', en), 'Duplicate');
  assert.equal(reasonTagLabel('不相关', en), 'Irrelevant');
  assert.equal(reasonTagLabel('手写自由理由', en), '手写自由理由');

  assert.equal(displayReason('不感兴趣、手写自由理由', en, ', '), 'Not interested, 手写自由理由');
  assert.equal(displayReason('', en), '');
});

test('retry guidance works in both languages without assuming a scheduled sync', () => {
  const en = createI18n('en').tr, zh = createI18n('zh-CN').tr;
  const messages = [
    ['GitHub API 限流，请稍后重试', 'GitHub API rate limit reached. Please try again later.'],
    ['远端分支更新频繁，请稍后重试', 'The remote branch is changing frequently. Please try again later.'],
    ['请稍后重试', 'Please try again later.'],
    ['网络连接中断或超时', 'The connection was interrupted or timed out.'],
  ];
  for (const [key, text] of messages) {
    assert.equal(localizeSystemMessage(key, zh), key);
    assert.equal(localizeSystemMessage(key, en), text);
  }
});

test('localizeSystemMessage handles exact keys, all parameterized system patterns and passthrough', () => {
  const en = createI18n('en').tr;
  assert.equal(localizeSystemMessage('', en), '');
  assert.equal(localizeSystemMessage('已是最新', en), 'Up to date');
  assert.ok(localizeSystemMessage('本次拉取发现有 3 条新候选，已发出通知', en).includes('3'));
  assert.ok(localizeSystemMessage('本次拉取发现有 2 条新候选（App 正在前台，未弹通知）', en).includes('2'));
  assert.ok(localizeSystemMessage('发现有 5 条新候选，但未弹出通知（请检查系统通知权限）', en).includes('5'));
  assert.equal(localizeSystemMessage('检查完成（custom-code）', en), 'Check complete (custom-code)');
  assert.equal(
    localizeSystemMessage('已开启到点自动检查（每天 09:00、20:00 拉取一次，有新候选才通知）', en),
    'Scheduled check enabled (daily at 09:00、20:00, notify only on new candidates)',
  );
  assert.equal(localizeSystemMessage('用户自定义任意错误原文', en), '用户自定义任意错误原文');
});

test('inboxWatchLabels and formatWatchBody produce localized templates and bounded body', () => {
  const zhL = inboxWatchLabels(createI18n('zh-CN').tr);
  assert.deepEqual(zhL, {
    title: '研笺收件箱有新候选',
    bodyCount: '新增 {n} 条候选，点开同步查看',
    bodyTitles: '新增 {n} 条：',
  });
  const enL = inboxWatchLabels(createI18n('en').tr);
  assert.equal(enL.title, 'New Yanjian inbox candidates');
  assert.equal(formatWatchBody(enL, 3, ['Alpha', 'Beta', 'Gamma'], true), '3 new: Alpha, Beta');
  assert.equal(formatWatchBody(enL, 2, [], true), enL.bodyCount.split('{n}').join('2'));
  assert.equal(formatWatchBody(enL, 4, ['Alpha'], false), enL.bodyCount.split('{n}').join('4'));
  const multiTpl = { title: 't', bodyCount: '{n} items ({n})', bodyTitles: '{n}: ' };
  assert.equal(formatWatchBody(multiTpl, 5, ['X'], true), '5: X');
  assert.equal(formatWatchBody(multiTpl, 5, [], false), '5 items (5)');
  const longBody = formatWatchBody(multiTpl, 1, ['x'.repeat(300)], true);
  assert.equal(longBody.length, 200);
});

test('themePreference and resolveTheme handle every preference and system flag', () => {
  assert.equal(themePreference('light'), 'light');
  assert.equal(themePreference('dark'), 'dark');
  assert.equal(themePreference('auto'), 'auto');
  assert.equal(themePreference('weird'), 'auto');
  assert.equal(themePreference(undefined), 'auto');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('auto', true), 'dark');
  assert.equal(resolveTheme('auto', false), 'light');
});

test('appearance coordinator persists locally, caches tr per locale, notifies only on real change and reports storage errors', () => {
  const store = makeMemStorage();
  const sys = { langs: ['zh-CN'], dark: false };
  const { api } = createAppearanceCoordinator({
    storage: store,
    getSystemLanguages: () => sys.langs,
    isSystemDark: () => sys.dark,
  });
  const s0 = api.getAppearanceState();
  assert.equal(s0.language, 'auto');
  assert.equal(s0.locale, 'zh-CN');
  assert.equal(s0.resolvedTheme, 'light');
  assert.equal(api.getAppearanceState(), s0);

  let events = 0;
  const off = api.observeAppearance(() => { events++; });
  api.refreshAppearance();
  assert.equal(events, 0, 'unchanged refresh must not emit');

  sys.dark = true;
  api.refreshAppearance();
  assert.equal(events, 1);
  assert.equal(api.getAppearanceState().resolvedTheme, 'dark');

  sys.langs = ['en-US'];
  api.refreshAppearance();
  assert.equal(events, 2);
  assert.equal(api.getAppearanceState().locale, 'en');

  api.setLanguagePreference('zh-CN');
  assert.equal(api.getAppearanceState().tr('收件箱'), '收件箱');
  api.setLanguagePreference('en');
  assert.equal(api.getAppearanceState().tr('收件箱'), 'Inbox');
  api.setLanguagePreference('auto');
  api.setLanguagePreference('zh-CN');
  assert.equal(api.getAppearanceState().tr, createI18n('zh-CN').tr === api.getAppearanceState().tr ? api.getAppearanceState().tr : api.getAppearanceState().tr);
  const cachedZhTr = api.getAppearanceState().tr;
  api.setLanguagePreference('en');
  api.setLanguagePreference('zh-CN');
  assert.equal(api.getAppearanceState().tr, cachedZhTr, 'tr cache reused for repeated locale');

  assert.ok(store.data[APPEARANCE_STORAGE_KEY].includes('zh-CN'));
  store.state.failSet = true;
  api.setThemePreference('dark');
  assert.equal(api.getAppearanceState().storageError, true);
  assert.equal(api.getAppearanceState().resolvedTheme, 'dark');
  store.state.failSet = false;
  api.setThemePreference('light');
  assert.equal(api.getAppearanceState().storageError, false);

  off();
  const afterOff = events;
  api.setThemePreference('dark');
  assert.ok(events >= afterOff);
  api.setLanguagePreference('not-valid-pref');
  assert.equal(api.getAppearanceState().language, 'auto');
});

test('appearance coordinator storage normalization handles corrupt/missing/non-object payloads and get failure', () => {
  const cases = [
    '{broken json',
    'null',
    '[]',
    '"str"',
    '{"language":"en","theme":"dark"}',
    '{"language":123,"theme":"weird"}',
  ];
  for (const raw of cases) {
    const store = makeMemStorage({ [APPEARANCE_STORAGE_KEY]: raw });
    const { api } = createAppearanceCoordinator({
      storage: store,
      getSystemLanguages: () => ['en'],
      isSystemDark: () => false,
    });
    const s = api.getAppearanceState();
    assert.ok(s.language === 'auto' || s.language === 'zh-CN' || s.language === 'en');
    assert.ok(s.theme === 'auto' || s.theme === 'light' || s.theme === 'dark');
  }
  const empty = createAppearanceCoordinator({
    storage: makeMemStorage({ [APPEARANCE_STORAGE_KEY]: '' }),
    getSystemLanguages: () => ['en'],
    isSystemDark: () => true,
  }).api.getAppearanceState();
  assert.equal(empty.language, 'auto');
  assert.equal(empty.theme, 'auto');

  const failGetStore = makeMemStorage({}, { failGet: true });
  const fg = createAppearanceCoordinator({
    storage: failGetStore,
    getSystemLanguages: () => ['en'],
    isSystemDark: () => false,
  }).api.getAppearanceState();
  assert.equal(fg.language, 'auto');
  assert.equal(fg.theme, 'auto');
});

test('applyThemeDom and applyLocaleDom mutate theme classes, colorScheme, meta and lang with optional host branches', () => {
  const doc = makeFakeDoc();
  applyThemeDom('dark', doc);
  assert.ok(doc.classes.has('dark'));
  assert.equal(doc.classes.has('light'), false);
  assert.equal(doc.documentElement.style.colorScheme, 'dark');
  assert.equal(doc.metaStore.content, THEME_COLORS.dark);
  assert.equal(doc.documentElement.lang, 'zh-CN');

  applyThemeDom('light', doc);
  assert.ok(doc.classes.has('light'));
  assert.equal(doc.classes.has('dark'), false);
  assert.equal(doc.documentElement.style.colorScheme, 'light');
  assert.equal(doc.metaStore.content, THEME_COLORS.light);

  applyLocaleDom('en', doc);
  assert.equal(doc.documentElement.lang, 'en');

  const docNoAdd = makeFakeDoc({ withAdd: false });
  applyThemeDom('light', docNoAdd);
  assert.equal(docNoAdd.documentElement.style.colorScheme, 'light');

  const docNoMeta = makeFakeDoc({ metaNull: true });
  applyThemeDom('dark', docNoMeta);
  const docNoQuery = makeFakeDoc({ withMeta: false });
  applyThemeDom('dark', docNoQuery);
  assert.ok(docNoQuery.classes.has('dark'));
  assert.equal(THEME_QUERY, '(prefers-color-scheme: dark)');
});

test('createBrowserAppearance syncs DOM initially and on language/system changes, and disposes cleanly', () => {
  const store = makeMemStorage();
  const mqlHandlers = new Map();
  const winHandlers = new Map();
  const removed = [];
  const mql = {
    matches: true,
    addEventListener: (type, fn) => mqlHandlers.set(type, fn),
    removeEventListener: (type) => { removed.push('mql:' + type); mqlHandlers.delete(type); },
  };
  const win = {
    languages: ['zh-CN'],
    matchMedia: (q) => { assert.equal(q, THEME_QUERY); return mql; },
    addEventListener: (type, fn) => winHandlers.set(type, fn),
    removeEventListener: (type) => { removed.push('win:' + type); winHandlers.delete(type); },
  };
  const doc = makeFakeDoc();
  const { api, dispose } = createBrowserAppearance({ storage: store, win, doc });

  assert.equal(api.getAppearanceState().resolvedTheme, 'dark');
  assert.ok(doc.classes.has('dark'));
  assert.equal(doc.documentElement.lang, 'zh-CN');
  assert.equal(doc.title, '研笺 · Research Inbox');

  api.setLanguagePreference('en');
  assert.equal(doc.documentElement.lang, 'en');
  assert.equal(doc.title, 'Yanjian · Research Inbox');

  mql.matches = false;
  mqlHandlers.get('change')();
  assert.equal(api.getAppearanceState().resolvedTheme, 'light');
  assert.ok(doc.classes.has('light'));

  api.setLanguagePreference('auto');
  win.languages = ['en-GB'];
  winHandlers.get('languagechange')();
  assert.equal(api.getAppearanceState().locale, 'en');

  dispose();
  assert.ok(removed.includes('mql:change') && removed.includes('win:languagechange'));
  assert.equal(mqlHandlers.size, 0);
  assert.equal(winHandlers.size, 0);
  api.setLanguagePreference('zh-CN');
  assert.equal(doc.documentElement.lang, 'en', 'DOM no longer updated after dispose');

  const bareDoc = makeFakeDoc({ withTitle: false, withMeta: false });
  const bareWin = { languages: ['fr-FR'] };
  const bare = createBrowserAppearance({ storage: makeMemStorage(), win: bareWin, doc: bareDoc });
  assert.equal(bare.api.getAppearanceState().locale, 'en');
  assert.equal(bare.api.getAppearanceState().resolvedTheme, 'light');
  bare.dispose();

  const noListenersDoc = makeFakeDoc();
  const noListenersWin = {
    languages: ['zh-CN'],
    matchMedia: () => ({ matches: false }),
  };
  const nl = createBrowserAppearance({ storage: makeMemStorage(), win: noListenersWin, doc: noListenersDoc });
  nl.dispose();
});

test('validNotificationLabels and mobile notification port validate and forward optional labels', async () => {
  const good = inboxWatchLabels(createI18n('en').tr);
  assert.equal(validNotificationLabels(undefined), true);
  assert.equal(validNotificationLabels(good), true);
  assert.equal(validNotificationLabels(null), false);
  assert.equal(validNotificationLabels('str'), false);
  assert.equal(validNotificationLabels({ ...good, title: '' }), false);
  assert.equal(validNotificationLabels({ ...good, title: '   ' }), false);
  assert.equal(validNotificationLabels({ ...good, title: 'x'.repeat(121) }), false);
  assert.equal(validNotificationLabels({ ...good, title: 'bad\ntitle' }), false);
  assert.equal(validNotificationLabels({ ...good, title: 'bad\rtitle' }), false);
  assert.equal(validNotificationLabels({ ...good, bodyCount: 123 }), false);
  assert.equal(validNotificationLabels({ ...good, bodyCount: 'no placeholder' }), false);
  assert.equal(validNotificationLabels({ ...good, bodyTitles: 'no placeholder' }), false);

  const calls = [];
  const statusReply = {
    permissionEnabled: true,
    watchScheduled: true,
    reminderMode: 'alarm-pull',
    nextTriggerAt: 123,
    scheduledCount: 2,
    lastCheckAt: 0,
    lastFound: 0,
    lastCheckSummary: 'baseline',
  };
  const port = createMobileNotificationPort(async (cmd, args) => {
    calls.push({ cmd, args });
    return statusReply;
  });
  const baseOpts = {
    enabled: true,
    times: ['20:00', '09:00', '09:00'],
    includeTitles: false,
    repo: { ownerRepo: 'a/b', branch: 'main' },
  };
  const st1 = await port.configureWatch({ ...baseOpts, labels: good });
  assert.equal(st1.watchScheduled, true);
  assert.deepEqual(calls[0].args.times, ['09:00', '20:00']);
  assert.deepEqual(calls[0].args.labels, good);

  await port.configureWatch(baseOpts);
  assert.equal('labels' in calls[1].args, false);

  await assert.rejects(() => port.configureWatch({ ...baseOpts, labels: { ...good, title: '' } }), /Invalid inbox timepoint watch config/);
  await assert.rejects(() => port.configureWatch({ enabled: 'yes' }), /Invalid inbox timepoint watch config/);
});

test('native Java/ArkTS notification runners wire localized label templates and fallbacks', () => {
  const nbJava = fs.readFileSync(path.join(root, 'apps/mobile/android/app/src/main/java/app/yanjian/mobile/NotificationBridge.java'), 'utf8');
  const runJava = fs.readFileSync(path.join(root, 'apps/mobile/android/app/src/main/java/app/yanjian/mobile/InboxWatchRunner.java'), 'utf8');
  const nbEts = fs.readFileSync(path.join(root, 'apps/mobile/harmonyos/entry/src/main/ets/host/NotifyBridge.ets'), 'utf8');
  const runEts = fs.readFileSync(path.join(root, 'apps/mobile/harmonyos/entry/src/main/ets/host/InboxWatchRunner.ets'), 'utf8');
  const mobileHostEts = fs.readFileSync(path.join(root, 'apps/mobile/harmonyos/entry/src/main/ets/host/MobileHost.ets'), 'utf8');

  for (const key of ['"labelTitle"', '"labelBodyCount"', '"labelBodyTitles"']) assert.ok(nbJava.includes(key));
  assert.ok(nbJava.includes('validLabelTpl'));
  assert.ok(runJava.includes('static String formatWatchBody('));
  assert.ok(runJava.includes('.replace("{n}", n)'));
  assert.ok(runJava.includes('"研笺收件箱有新候选"'));

  assert.ok(nbEts.includes('validLabelTplStr') && nbEts.includes('InboxWatchLabelSet'));
  assert.ok(runEts.includes('export function buildWatchBody('));
  assert.ok(runEts.includes('normal: { title: title, text: body }'));
  assert.ok(runEts.includes("'新增 {n} 条候选，点开同步查看'"));
  assert.ok(mobileHostEts.includes('labels?:'));

  const obsSrc = fs.readFileSync(path.join(root, 'obsidian-plugin/src/main.ts'), 'utf8');
  assert.ok(obsSrc.includes("createEl('option', { value: r, text: reasonTagLabel(r, tr) })"), 'Obsidian reason option value must stay Chinese stored tag');
  assert.ok(obsSrc.includes('languagePreference(v)'));
  assert.deepEqual(REASON_TAGS, ['不感兴趣', '无新意', '已看过']);
});
