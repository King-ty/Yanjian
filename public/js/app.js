import {views, titles, names} from './dom.js';
import {createApi} from './api.js';
import {createInbox} from './inbox.js';
import {createLibrary} from './library.js';
import {createModals} from './modals.js';
import {createIntegrationsUI} from './integrations-ui.js';

const defaultKindForView = view => (view === 'paper' || view === 'question' || view === 'note' || view === 'idea') ? view : 'note';

function routeFromLocation(win) {
  const h = win.location.hash || '';
  if (h.startsWith('#item/')) return {view: null, itemId: decodeURIComponent(h.slice(6))};
  const v = h.replace(/^#/, '');
  return {view: views.includes(v) ? v : null, itemId: null};
}

export function createApp(options = {}) {
  const win = options.window || window;
  const doc = options.document || win.document;
  const api = options.api || createApi(options.fetch || win.fetch.bind(win));
  const $ = id => doc.getElementById(id);
  const initialRoute = routeFromLocation(win);
  const state = {
    sha: null,
    data: null,
    partial: [],
    view: initialRoute.view || 'inbox',
    busy: false,
    started: false,
    integrations: {zotero: {configured: false}, obsidian: {configured: false}, links: {}},
  };
  let pendingDeepLinkId = initialRoute.itemId;

  function notify(text) { $('message').textContent = text || ''; }
  function setStats(text) { $('stats').textContent = text; }
  function isBusy() { return state.busy || false; }
  function isPartial(id) { return (state.partial || []).includes(id); }

  function checkSnapshot(payload) {
    if (!payload || !payload.sha || !payload.data || payload.data.version !== 1 || !Array.isArray(payload.data.entries)) {
      throw new Error('无法识别资料库格式。');
    }
    return payload;
  }

  function applySnapshot(payload) {
    state.sha = payload.sha;
    state.data = payload.data;
    state.partial = payload.partial || [];
    renderSync();
  }

  function applyMutation(payload) {
    if (payload && payload.sha && payload.data) applySnapshot({sha: payload.sha, data: payload.data, partial: payload.partial || []});
    library.render();
    renderSync();
  }

  function renderSync() {
    $('sync').textContent = state.sha
      ? '私库已同步 · 提交 ' + state.sha.slice(0, 7) + (state.data ? ' · 正式条目 ' + (state.data.entries?.length || 0) : '')
      : '';
    $('export').disabled = !state.data || state.busy;
  }

  function setBusy(flag) {
    state.busy = flag;
    $('refresh').disabled = flag;
    $('add').disabled = flag || !state.data;
    $('logout').disabled = flag;
  }

  async function loadDesk() {
    const snap = checkSnapshot(await api.getDesk());
    applySnapshot(snap);
    $('add').disabled = state.busy;
    return snap;
  }

  // Run a mutation; if branch moved (409), refresh library snapshot to latest HEAD
  // and retry once with fresh sha. Server applies single-intent change onto fresh
  // snapshot, so external scheduled jobs' commits are preserved.
  async function mutateWithRetry(fn) {
    if (!state.sha) await loadDesk();
    try {
      return await fn(state.sha);
    } catch (e) {
      if (!e || e.status !== 409) throw e;
      await loadDesk();
      return fn(state.sha);
    }
  }

  async function fullRecord(entry) {
    if (!isPartial(entry.id)) return entry;
    try {
      const res = await api.getRecord(entry.id, state.sha);
      if (res.entry?.id === entry.id) return res.entry;
      throw new Error('完整正文核对失败，请刷新重试。');
    } catch (e) {
      if (e && e.status === 409) {
        await loadDesk();
        const res = await api.getRecord(entry.id, state.sha);
        if (res.entry?.id === entry.id) return res.entry;
      }
      notify('读取完整正文失败：' + ((e && e.message) || ''));
      return null;
    }
  }

  async function toggleStar(entry) {
    if (state.busy) return null;
    setBusy(true);
    library.render();
    try {
      const full = await fullRecord(entry);
      if (!full) return null;
      const updated = {...full, starred: !full.starred, updatedAt: new Date().toISOString()};
      const res = await mutateWithRetry(sha => api.putRecord(updated, sha));
      applyMutation(res);
      return updated;
    } catch (e) {
      if (e && e.status === 401) onSessionExpired();
      else notify('星标更新失败：' + ((e && e.message) || ''));
      return null;
    } finally {
      setBusy(false);
      library.render();
      renderSync();
    }
  }

  async function saveRecord(entry) {
    const res = await mutateWithRetry(sha => api.putRecord(entry, sha));
    applyMutation(res);
    navigate(entry.kind);
  }

  async function decideCandidate(item, action, overrides = {}) {
    const payload = {id: item.id, action, ...overrides};
    const res = await mutateWithRetry(sha => api.decide({sha, ...payload}));
    applyMutation(res);
    return res;
  }

  function onSessionExpired() {
    notify('');
    const msg = $('message');
    const a = doc.createElement('a');
    a.className = 'sign-in';
    a.href = '/auth/login';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = '在新标签页重新登录';
    msg.replaceChildren('登录已过期。请', a, '，草稿内容在弹窗关闭前仍会保留。');
  }

  function applyView(view) {
    state.view = view;
    for (const b of $('nav').children) b.setAttribute('aria-pressed', String(b.dataset.view === view));
    $('inbox-page').hidden = view !== 'inbox';
    $('library').hidden = view === 'inbox';
    $('heading').textContent = titles[view] || '研笺';
    $('add-text').textContent = view === 'inbox' ? '添加笔记' : ('添加' + (names[view] || '条目'));
    if (view === 'inbox') inbox.render();
    else library.render();
  }

  function navigate(view) {
    if (!views.includes(view)) view = 'inbox';
    if (win.location.hash !== '#' + view) win.history.pushState(null, '', '#' + view);
    applyView(view);
  }

  function findEntry(id) {
    return (state.data?.entries || []).find(e => e.id === id) || null;
  }

  async function openEntry(id) {
    let e = findEntry(id);
    if (!e) {
      try { await loadDesk(); e = findEntry(id); } catch {}
    }
    if (e) modals.openDetail(e);
    else notify('未找到 ID 为 ' + id + ' 的正式条目（可能尚未收录或已变更）。');
  }

  function drawSchedules() {
    const schedule = win.deskSchedule || {};
    const box = $('schedules');
    const cards = [];
    let count = 0;
    for (const key of ['daily', 'weekly']) {
      const task = schedule[key];
      if (!task) continue;
      count++;
      const card = doc.createElement('article');
      card.className = 'schedule';
      card.dataset.task = key;
      const head = doc.createElement('div');
      head.className = 'schedule-line';
      const h2 = doc.createElement('h2');
      h2.textContent = task.title || task.label || key;
      head.append(h2);
      if (task.url && task.url.startsWith('https://')) {
        const a = doc.createElement('a');
        a.className = 'outbound';
        a.href = task.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = '打开任务对话 ↗';
        head.append(a);
      }
      const timing = doc.createElement('strong');
      timing.className = 'timing';
      timing.textContent = task.label || '';
      const p = doc.createElement('p');
      p.textContent = task.summary || '';
      card.append(head, timing, p);
      cards.push(card);
    }
    box.replaceChildren(...cards);
    $('schedule-count').textContent = count ? '(' + count + ' 项配置快照)' : '';
    $('schedule-caption').textContent = count
      ? [schedule.period, '配置快照，实际运行状态请在任务平台查看；下方收件箱同时接收任意 Agent 投递。'].filter(Boolean).join(' · ')
      : '尚未配置定时任务卡片，外部 Agent 仍可直接向收件箱投递候选。';
  }

  const inbox = createInbox({
    win, doc, api,
    hooks: {
      setStats, isBusy,
      notify,
      onInboxSnapshot(res) {
        if (res.sha) {
          state.sha = res.sha;
          renderSync();
        }
      },
      onSessionExpired,
      openEntry,
      findEntry,
      openReview(item) { modals.openReview(item); },
      async decideCandidate(item, action, overrides) {
        return decideCandidate(item, action, overrides);
      },
    },
  });

  const library = createLibrary({
    win, doc,
    hooks: {
      getState: () => state,
      getView: () => state.view,
      isBusy,
      setStats,
      toggleStar,
      openDetail(entry) { modals.openDetail(entry); },
      resetFilters() {
        $('scope').value = 'view';
        $('query').value = '';
        $('topic-filter').value = '';
      },
    },
  });

  const modals = createModals({
    win, doc,
    hooks: {
      getState: () => state,
      isPartial,
      isBusy,
      notify,
      findEntry,
      fullRecord,
      toggleStar,
      saveRecord,
      decideCandidate: async (item, action, overrides) => decideCandidate(item, action, overrides),
      candidateProcessed(id, newStatus, extra) {
        inbox.applyDecisionResult(id, newStatus, extra || {});
      },
      listTokens: () => api.listTokens(),
      createToken: (label, days) => api.createToken(label, days),
      revokeToken: id => api.revokeToken(id),
      listAgentTokens: () => api.listAgentTokens(),
      createAgentToken: (agent, days) => api.createAgentToken(agent, days),
      revokeAgentToken: id => api.revokeAgentToken(id),
      getIntegrations: () => state.integrations,
      refreshIntegrations,
      pushZotero: recordId => api.pushZotero(recordId),
      pushObsidian: recordId => api.pushObsidian(recordId),
      checkZotero: urls => api.checkZotero(urls),
    },
  });

  async function refreshIntegrations() {
    try {
      const res = await api.getIntegrationStatus();
      if (res && res.zotero) {
        state.integrations = {...res, links: res.links || {}};
      }
    } catch {}
    return state.integrations;
  }

  const integrationsUI = createIntegrationsUI({
    win, doc, api,
    onStatus(s) { state.integrations = {...s, links: s?.links || {}}; },
  });

  function syncFromHash() {
    const r = routeFromLocation(win);
    if (r.itemId) { openEntry(r.itemId); return; }
    if (r.view && r.view !== state.view) applyView(r.view);
  }

  function mountEvents() {
    inbox.mount();
    library.mount();
    modals.mount();
    integrationsUI.mount();
    for (const b of $('nav').children) {
      b.onclick = () => { notify(''); navigate(b.dataset.view); };
    }
    $('brand-home').onclick = () => { notify(''); navigate('inbox'); };
    $('refresh').onclick = async () => {
      if (state.busy) return;
      setBusy(true);
      notify('');
      try {
        await loadDesk();
        if (state.view === 'inbox') await inbox.refresh();
        notify('已刷新');
      } catch (e) {
        if (e && e.status === 401) onSessionExpired();
        else notify('刷新失败：' + ((e && e.message) || ''));
      } finally {
        setBusy(false);
        library.render();
        renderSync();
      }
    };
    $('add').onclick = () => modals.openEditor(null, defaultKindForView(state.view));
    win.addEventListener('hashchange', syncFromHash);
    win.addEventListener('popstate', syncFromHash);
  }

  async function start() {
    drawSchedules();
    mountEvents();
    applyView(state.view);
    setBusy(true);
    try {
      const jobs = [loadDesk(), refreshIntegrations()];
      if (state.view === 'inbox') jobs.push(inbox.load());
      const settled = await Promise.allSettled(jobs);
      const failed = settled.find(s => s.status === 'rejected');
      if (failed) {
        if (failed.reason && failed.reason.status === 401) onSessionExpired();
        else notify('加载失败：' + ((failed.reason && failed.reason.message) || '') + '（可点右上角刷新重试）');
      }
    } finally {
      setBusy(false);
      library.render();
      if (state.view === 'inbox') inbox.render();
      renderSync();
    }
    if (pendingDeepLinkId) {
      const id = pendingDeepLinkId;
      pendingDeepLinkId = null;
      await openEntry(id);
    }
    state.started = true;
  }

  return {
    start,
    navigate,
    openEntry,
    refresh: loadDesk,
    getState: () => state,
  };
}
