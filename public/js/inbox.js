import {el, safeURL, statusLabels, taskLabel} from './dom.js';

const REASON_TAGS = ['不相关', '已看过', '太浅', '太旧', '重复'];

function sourceText(item) {
  if (item.task === 'daily') return '每日速递';
  if (item.task === 'weekly') return '每周复核';
  if (item.task === 'start') return '历史精选';
  return item.source ? ('Agent · ' + item.source) : taskLabel(item.task);
}

export function createInbox(ctx) {
  const {doc, api, hooks} = ctx;
  const $ = id => doc.getElementById(id);
  let status = 'pending', task = '', source = '', query = '';
  let items = [], nextCursor = null, loaded = false, loading = false, errorText = '';
  let rev = 0, abortCtrl = null;
  const busyIds = new Set();
  const knownSources = new Set();
  const AbortCtor = ctx.win.AbortController || AbortController;

  function ensureFilters() {
    const sel = $('inbox-task');
    const known = new Set([...sel.children].map(o => o.value));
    for (const it of items) {
      if (it.task && !known.has(it.task)) {
        sel.append(new (ctx.win.Option || Option)(it.task, it.task));
        known.add(it.task);
      }
      if (it.source) knownSources.add(it.source);
    }
    const sSel = $('inbox-source');
    const knownSrcOpts = new Set([...sSel.children].map(o => o.value));
    for (const s of [...knownSources].sort()) {
      if (!knownSrcOpts.has(s)) sSel.append(new (ctx.win.Option || Option)('Agent · ' + s, s));
    }
    sSel.hidden = knownSources.size === 0 && !source;
    sSel.value = source;
  }

  function setStats() {
    const parts = [];
    if (status !== 'all') parts.push('状态：' + statusLabels[status]);
    if (task) parts.push('来源：' + taskLabel(task));
    if (source) parts.push('Agent：' + source);
    if (query) parts.push('搜索「' + query + '」');
    if (loaded) parts.push('已加载 ' + items.length + ' 条' + (nextCursor ? '，还有更早候选' : '，匹配已全部加载'));
    else parts.push(loading ? '正在读取候选…' : '收件箱');
    hooks.setStats(parts.join(' · '));
  }

  function externalLink(text, url) {
    const a = el(doc, 'a', 'outbound', text + ' ↗');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function actionBtn(label, cls, handler, disabled, actionName) {
    const b = el(doc, 'button', cls, label);
    b.type = 'button';
    if (actionName) b.dataset.action = actionName;
    b.disabled = !!disabled;
    b.onclick = handler;
    return b;
  }

  function candidateCard(item) {
    const row = el(doc, 'article', 'candidate');
    row.dataset.id = item.id;
    row.dataset.status = item.status;
    const meta = el(doc, 'div', 'inbox-meta');
    meta.append(el(doc, 'span', 'tag', item.category));
    meta.append(el(doc, 'span', '', [item.topic, item.date, sourceText(item)].filter(Boolean).join(' · ')));
    if (status === 'all') meta.append(el(doc, 'span', 'status', statusLabels[item.status] || item.status));
    row.append(meta, el(doc, 'h3', '', item.title), el(doc, 'p', 'reason', item.body));

    if (item.about) {
      const target = hooks.findEntry(item.about);
      const chip = actionBtn(
        target ? ('关联记录：《' + target.title + '》') : ('关联候选：' + item.about.slice(0, 22)),
        'related-chip', () => { if (target) hooks.openEntry(item.about); }, false, 'about');
      chip.disabled = !target;
      row.append(chip);
    }

    if (item.status === 'dismissed') {
      const tags = el(doc, 'div', 'reason-tags');
      tags.setAttribute('aria-label', '拒绝理由标签（选填）');
      const current = item.reason || '';
      for (const r of REASON_TAGS) {
        const b = actionBtn(r, 'chip' + (current === r ? ' active' : ''), () => tagReason(item, current === r ? '' : r), busyIds.has(item.id), 'reason');
        b.dataset.reason = r;
        tags.append(b);
      }
      if (current && !REASON_TAGS.includes(current)) tags.append(el(doc, 'span', 'reason-custom', '理由：' + current));
      row.append(tags);
    }

    const actions = el(doc, 'div', 'candidate-actions');
    if (safeURL(item.url)) actions.append(externalLink('查看原文', item.url));
    const isBusy = busyIds.has(item.id) || hooks.isBusy();
    if (item.status === 'accepted') {
      actions.append(actionBtn('查看收录条目', 'secondary', () => hooks.openEntry(item.recordId || item.id), isBusy, 'view'));
    } else if (item.status === 'dismissed') {
      actions.append(actionBtn('恢复', 'secondary', () => act(item, 'restore'), isBusy, 'restore'));
    } else {
      actions.append(actionBtn('忽略', 'secondary', () => act(item, 'dismiss'), isBusy, 'dismiss'));
      actions.append(actionBtn('收录', 'primary', () => hooks.openReview(item), isBusy, 'accept'));
    }
    row.append(actions);
    return row;
  }

  function render() {
    for (const b of $('inbox-filters').children) b.setAttribute('aria-pressed', String(b.dataset.state === status));
    ensureFilters();
    $('inbox-task').value = task;
    $('inbox-clear').hidden = !query;
    $('inbox-list').replaceChildren(...items.map(candidateCard));

    const empty = $('inbox-empty');
    const showEmpty = loaded && !loading && !errorText && items.length === 0;
    empty.hidden = !showEmpty;
    if (showEmpty) {
      let title = '这里没有匹配的候选', desc = '可以换个筛选条件，或点击顶部刷新。';
      if (!query && !task && !source) {
        if (status === 'pending') { title = '待确认已全部处理完'; desc = '已自动隐藏与你已收录或已忽略来源重复的候选。新候选投递后会出现在这里。'; }
        else if (status === 'accepted') { title = '还没有收录记录'; desc = '收录候选后，正式条目会出现在这里和对应图书馆分类中。'; }
        else if (status === 'dismissed') { title = '还没有已忽略的候选'; desc = ''; }
        else { title = '收件箱还是空的'; desc = '接入 Agent 后，投递的推荐会汇总到这里。'; }
      }
      empty.querySelector('h3').textContent = title;
      empty.querySelector('p').textContent = desc;
    }

    $('inbox-notice').textContent = errorText || '';
    $('inbox-retry').hidden = !errorText;
    $('inbox-more').hidden = !nextCursor;
    $('inbox-more').disabled = loading;
    $('inbox-more').textContent = loading ? '正在读取…' : '加载更多';
    $('inbox-count').textContent = loaded
      ? '已加载 ' + items.length + ' 条' + (nextCursor ? '' : ' · 已到末尾') + (loading && items.length ? ' · 读取中…' : '')
      : (loading ? '正在加载…' : '');
    setStats();
  }

  async function load({append = false} = {}) {
    if (append && (loading || !nextCursor)) return;
    const myRev = ++rev;
    if (abortCtrl) abortCtrl.abort();
    abortCtrl = new AbortCtor();
    loading = true;
    errorText = '';
    if (!append) { items = []; nextCursor = null; loaded = false; }
    render();
    try {
      const res = await api.getInbox({
        status, task, source, q: query, limit: 20,
        cursor: append ? nextCursor || '' : '',
        signal: abortCtrl.signal,
      });
      if (myRev !== rev) return;
      if (!Array.isArray(res.items)) throw new Error('候选数据格式无法识别');
      items = append ? items.concat(res.items.filter(x => !items.some(y => y.id === x.id))) : res.items.slice();
      nextCursor = res.nextCursor || null;
      loaded = true;
      hooks.onInboxSnapshot(res);
    } catch (e) {
      if (myRev !== rev || (e && e.name === 'AbortError')) return;
      if (e && e.status === 401) { hooks.onSessionExpired(); return; }
      errorText = (e && e.message) || '读取候选失败，请重试。';
    } finally {
      if (myRev === rev) {
        loading = false;
        render();
      }
    }
  }

  async function act(item, action) {
    if (busyIds.has(item.id) || hooks.isBusy()) return;
    busyIds.add(item.id);
    render();
    try {
      const res = await hooks.decideCandidate(item, action, {});
      applyDecisionResult(item.id, res.status);
      hooks.notify(action === 'restore' ? '已恢复到待确认' : '已忽略（可在已忽略里补选理由）');
    } catch (e) {
      if (e && e.status === 401) hooks.onSessionExpired();
      else hooks.notify(((e && e.message) || '操作失败') + '（条目仍在列表中，可重试）');
    } finally {
      busyIds.delete(item.id);
      render();
    }
  }

  async function tagReason(item, reason) {
    if (busyIds.has(item.id)) return;
    busyIds.add(item.id);
    render();
    try {
      await hooks.decideCandidate(item, 'dismiss', {reason});
      item.reason = reason;
      hooks.notify(reason ? '已记录理由：' + reason : '已清除理由标签');
    } catch (e) {
      hooks.notify('理由标签保存失败：' + ((e && e.message) || ''));
    } finally {
      busyIds.delete(item.id);
      render();
    }
  }

  function applyDecisionResult(id, newStatus, extra = {}) {
    const idx = items.findIndex(x => x.id === id);
    if (idx === -1) return;
    const updated = {...items[idx], status: newStatus, ...extra};
    if (status !== 'all' && updated.status !== status) items = items.filter(x => x.id !== id);
    else items[idx] = updated;
    render();
  }

  function setStatusFilter(next) {
    if (next === status) return;
    status = next;
    load();
  }

  function refresh() { return load({append: false}); }

  function mount() {
    for (const b of $('inbox-filters').children) b.onclick = () => setStatusFilter(b.dataset.state);
    $('inbox-task').onchange = () => { task = $('inbox-task').value; load(); };
    $('inbox-source').onchange = () => { source = $('inbox-source').value; load(); };
    $('inbox-search').onsubmit = ev => {
      ev.preventDefault();
      query = $('inbox-query').value.trim();
      load();
    };
    $('inbox-query').oninput = () => {
      if (query && !$('inbox-query').value.trim()) { query = ''; load(); }
    };
    $('inbox-clear').onclick = () => { $('inbox-query').value = ''; query = ''; load(); };
    $('inbox-retry').onclick = () => load();
    $('inbox-more').onclick = () => load({append: true});
  }

  return {mount, load, refresh, render, applyDecisionResult, getStatus: () => status, isLoaded: () => loaded};
}
