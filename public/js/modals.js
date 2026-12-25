import {el, safeURL, formatDate, names} from './dom.js';

export function createModals(ctx) {
  const {win, doc, hooks} = ctx;
  const $ = id => doc.getElementById(id);
  let editing = null, reviewItem = null, detailItem = null;
  let saving = false, detailReq = 0, reviewReq = 0;

  function bindBackdropClose(dlg) {
    dlg.addEventListener('click', ev => {
      if (ev.target !== dlg || !dlg.open) return;
      const r = dlg.getBoundingClientRect();
      if (r.width > 0 && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) return;
      if (saving) return;
      dlg.close();
    });
  }

  function showErrorIn(notice, error, fromEditor = false) {
    if (error && error.status === 401) {
      notice.textContent = '';
      const link = el(doc, 'a', 'sign-in', '在新标签页重新登录');
      link.href = '/auth/login';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      notice.replaceChildren('登录已过期，请', link, (fromEditor ? '，再回到这里保存（草稿已保留）。' : '，再回来重试。'));
      return;
    }
    notice.textContent = ((error && error.message) || '操作失败，请重试。') + (fromEditor ? ' 草稿内容已保留在此处。' : '');
  }

  function linkInputs(box) { return [...box.querySelectorAll('input:checked')]; }

  function updateCounts() {
    $('link-count').textContent = '（' + linkInputs($('choices')).length + ' / 32）';
    $('rv-link-count').textContent = '（' + linkInputs($('rv-choices')).length + ' / 32）';
  }

  function renderChoices(container, questions, checkedIds, filterText = '') {
    const labels = [];
    for (const q of questions) {
      const text = q.title + ' · ' + q.id;
      const label = el(doc, 'label', 'check');
      label.dataset.search = text.toLowerCase();
      label.dataset.qid = q.id;
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.value = q.id;
      box.checked = checkedIds.includes(q.id);
      label.append(box, el(doc, 'span', '', text));
      labels.push(label);
    }
    container.replaceChildren(...(labels.length ? labels : [el(doc, 'p', 'muted', '暂无其他可关联的研究问题')]));
    applyChoiceFilter(container, filterText);
  }

  function applyChoiceFilter(container, filterText) {
    const needle = (filterText || '').trim().toLowerCase();
    for (const label of container.querySelectorAll('label')) {
      label.hidden = !!needle && !(label.dataset.search || '').includes(needle);
    }
  }

  function drawDetailLinks(e) {
    const integ = hooks.getIntegrations() || {zotero: {}, obsidian: {}, links: {}};
    $('push-zotero').hidden = !integ.zotero?.configured;
    $('push-obsidian').hidden = !integ.obsidian?.configured;

    const box = $('detail-links');
    box.replaceChildren();
    const linkInfo = integ.links?.[e.id];
    if (linkInfo?.zotero?.key && /^[A-Z0-9]{8}$/.test(linkInfo.zotero.key)) {
      const a = el(doc, 'a', '', '在 Zotero 中打开 ↗');
      a.href = 'zotero://select/library/items/' + linkInfo.zotero.key;
      box.append(a);
    }
    if (linkInfo?.obsidian?.path && linkInfo?.obsidian?.vault) {
      const uri = 'obsidian://open?vault=' + encodeURIComponent(linkInfo.obsidian.vault) +
        '&file=' + encodeURIComponent(String(linkInfo.obsidian.path).replace(/\.md$/, ''));
      if (uri.startsWith('obsidian://open?')) {
        const a = el(doc, 'a', '', '在 Obsidian 中打开 ↗');
        a.href = uri;
        box.append(a);
      }
    }
  }

  async function openDetail(record) {
    if (!record) return;
    const reqId = ++detailReq;
    detailItem = record;
    drawDetail(record);
    if (!$('detail').open) $('detail').showModal();
    const scroll = doc.querySelector('#detail .modal-scroll');
    if (scroll) scroll.scrollTop = 0;

    if (hooks.isPartial(record.id)) {
      $('detail-notice').textContent = '正在读取完整正文…';
      const full = await hooks.fullRecord(record);
      if (reqId !== detailReq || !$('detail').open) return;
      if (!full) {
        $('detail-notice').textContent = '完整正文暂时读取失败，可关闭后重试。';
        return;
      }
      detailItem = full;
      drawDetail(full);
    } else {
      $('detail-notice').textContent = '';
    }
  }

  function drawDetail(e) {
    detailItem = e;
    $('detail-meta').textContent = [names[e.kind], e.topic, formatDate(e.updatedAt)].filter(Boolean).join(' · ');
    $('detail-title').textContent = e.title;
    $('detail-id').textContent = e.id;
    const src = $('source');
    if (safeURL(e.url)) {
      src.hidden = false;
      src.href = e.url;
      src.textContent = e.url + ' ↗';
    } else {
      src.hidden = true;
      src.removeAttribute('href');
    }
    $('detail-body').textContent = e.body || '';
    $('detail-star').textContent = e.starred ? '★ 取消星标' : '☆ 加入星标';

    const area = $('connections');
    area.replaceChildren();
    function linksBlock(heading, items) {
      if (!items.length) return;
      area.append(el(doc, 'h3', '', heading));
      for (const target of items) {
        const b = el(doc, 'button', 'related', target.title + ' · ' + target.id);
        b.type = 'button';
        b.onclick = () => openDetail(target);
        area.append(b);
      }
    }
    const all = hooks.getState().data?.entries || [];
    linksBlock('关联研究问题', (e.links || []).map(id => hooks.findEntry(id)).filter(Boolean));
    linksBlock('引用此问题的条目', e.kind === 'question' ? all.filter(item => (item.links || []).includes(e.id)) : []);
    drawDetailLinks(e);
  }

  function openEditor(entry, defaultKind = 'note') {
    if (saving || !hooks.getState().data) return;
    editing = entry || null;
    $('form').reset();
    $('form-error').textContent = '';
    $('copy').hidden = true;
    $('copy').textContent = '复制草稿';
    $('kind').value = entry ? entry.kind : defaultKind;
    $('kind').disabled = !!entry;
    $('editor-title').textContent = entry ? '编辑' + names[entry.kind] : '添加条目';
    for (const k of ['topic', 'title', 'body', 'url']) $(k).value = entry?.[k] || '';
    $('starred').checked = entry ? !!entry.starred : false;
    const topics = [...new Set((hooks.getState().data?.entries || []).map(x => x.topic).filter(Boolean))];
    $('topics').replaceChildren(...topics.map(t => new (ctx.win.Option || Option)(t, t)));
    const questions = (hooks.getState().data?.entries || []).filter(q => q.kind === 'question' && q.id !== entry?.id);
    renderChoices($('choices'), questions, entry?.links || [], '');
    $('link-filter').value = '';
    $('link-picker').open = Boolean(entry?.links?.length);
    updateCounts();

    if ($('detail').open) $('detail').close();
    $('editor').showModal();
    const sc = doc.querySelector('#editor .modal-scroll');
    if (sc) sc.scrollTop = 0;
    const coarse = typeof win.matchMedia === 'function' && win.matchMedia('(pointer: coarse)').matches;
    if (!coarse && $('title').focus) $('title').focus();
  }

  function draftFromForm() {
    return {
      kind: $('kind').value, title: $('title').value.trim(), body: $('body').value,
      url: $('url').value.trim(), topic: $('topic').value.trim(), starred: $('starred').checked,
      links: linkInputs($('choices')).map(b => b.value),
    };
  }

  function openReview(item) {
    reviewItem = item;
    const myRev = ++reviewReq;
    $('rv-error').textContent = '';
    $('review-origin').textContent = [item.category, item.topic, item.date, taskText(item.task)]
      .filter(Boolean).join(' · ') + (item.about ? ' · 关联 ' + item.about.slice(0, 20) : '');
    $('rv-kind').value = item.category === '论文' ? 'paper' : 'note';
    $('rv-title').value = item.title || '';
    $('rv-topic').value = item.topic || '';
    $('rv-url').value = item.url || '';
    $('rv-body').value = item.body || '';
    $('rv-link-filter').value = '';
    const integ = hooks.getIntegrations() || {zotero: {}};
    $('rv-autopush-row').hidden = !integ.zotero?.configured;
    $('rv-zotero').checked = !!integ.zotero?.autoPush;
    $('zotero-hint').hidden = true;
    $('zotero-hint').textContent = '';

    const questions = (hooks.getState().data?.entries || []).filter(q => q.kind === 'question');
    renderChoices($('rv-choices'), questions, [], '');
    updateCounts();
    $('review').showModal();
    const sc = doc.querySelector('#review .modal-scroll');
    if (sc) sc.scrollTop = 0;

    if (integ.zotero?.configured && safeURL(item.url)) {
      hooks.checkZotero([item.url]).then(res => {
        if (myRev !== reviewReq || !$('review').open) return;
        const hit = (res.results || []).find(r => r.url === item.url && r.inZotero);
        if (hit) {
          $('zotero-hint').textContent = '提示：这篇来源已在你的 Zotero 文库中（Key ' + hit.key + '）。勾选同步 Zotero 时会直接关联已有条目，不会重复创建。';
          $('zotero-hint').hidden = false;
        }
      }).catch(() => {});
    }
  }

  function taskText(t) {
    if (t === 'daily') return '每日速递';
    if (t === 'weekly') return '每周复核';
    if (t === 'start') return '历史精选';
    return t && t.startsWith('agent-') ? 'Agent · ' + t.slice(6) : t;
  }

  async function openTokens() {
    $('token-error').textContent = '';
    $('token-new').hidden = true;
    $('agent-token-new').hidden = true;
    $('tokens-dialog').showModal();
    await Promise.allSettled([refreshTokenList(), refreshAgentTokenList()]);
  }

  async function refreshTokenList() {
    try {
      const {tokens} = await hooks.listTokens();
      renderTokenRows($('tokens-list'), tokens, t => t.label || '未命名', async id => { await hooks.revokeToken(id); await refreshTokenList(); });
    } catch (e) {
      $('token-error').textContent = (e && e.message) || '无法读取 Token 列表';
    }
  }

  async function refreshAgentTokenList() {
    try {
      const {tokens} = await hooks.listAgentTokens();
      renderTokenRows($('agent-tokens-list'), tokens, t => 'Agent: ' + (t.agent || '?'), async id => { await hooks.revokeAgentToken(id); await refreshAgentTokenList(); });
    } catch (e) {
      $('token-error').textContent = (e && e.message) || '无法读取 Agent Token 列表';
    }
  }

  function renderTokenRows(container, tokens, labelFn, onRevoke) {
    container.replaceChildren(...(tokens.length ? tokens.map(t => {
      const row = el(doc, 'div', 'token-item');
      const info = el(doc, 'div', '', labelFn(t) + ' · 到期 ' + (t.expiresAt ? String(t.expiresAt).slice(0, 10) : '长期'));
      const btn = el(doc, 'button', 'secondary', '吊销');
      btn.type = 'button';
      btn.dataset.tid = t.id;
      btn.onclick = async () => {
        if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.textContent = '再点一次确认吊销'; return; }
        btn.disabled = true;
        try { await onRevoke(t.id); }
        catch (e) { btn.disabled = false; btn.textContent = '吊销'; $('token-error').textContent = (e && e.message) || '吊销失败'; }
      };
      row.append(info, btn);
      return row;
    }) : [el(doc, 'p', 'muted', '暂无有效 Token')]));
  }

  function mount() {
    bindBackdropClose($('detail'));
    bindBackdropClose($('editor'));
    bindBackdropClose($('review'));
    bindBackdropClose($('tokens-dialog'));
    bindBackdropClose($('integrations-dialog'));

    $('detail-close').onclick = () => $('detail').close();
    $('editor-close').onclick = $('cancel').onclick = () => { if (!saving) $('editor').close(); };
    $('review-close').onclick = $('rv-cancel').onclick = () => { if (!saving) $('review').close(); };
    $('tokens-close').onclick = $('tokens-done').onclick = () => $('tokens-dialog').close();
    $('tokens-open').onclick = () => openTokens();

    $('editor').addEventListener('cancel', ev => { if (saving) ev.preventDefault(); });
    $('review').addEventListener('cancel', ev => { if (saving) ev.preventDefault(); });

    $('detail-star').onclick = async () => {
      if (!detailItem || saving) return;
      saving = true;
      $('detail-star').disabled = true;
      try { const updated = await hooks.toggleStar(detailItem); if (updated && $('detail').open) drawDetail(updated); }
      finally { saving = false; $('detail-star').disabled = false; }
    };
    $('edit').onclick = () => {
      if (!detailItem || saving) return;
      const item = detailItem;
      $('detail').close();
      openEditor(item);
    };
    $('push-zotero').onclick = async () => {
      if (!detailItem || saving) return;
      saving = true;
      $('push-zotero').disabled = true;
      try {
        const res = await hooks.pushZotero(detailItem.id);
        await hooks.refreshIntegrations();
        drawDetailLinks(detailItem);
        $('detail-notice').textContent = res.status === 'exists' ? 'Zotero 中已有该条目，已关联（下方可直接打开）。' : '已推送到 Zotero（下方可直接打开）。';
      } catch (e) {
        $('detail-notice').textContent = 'Zotero 推送失败（研笺内记录不受影响）：' + ((e && e.message) || '');
      } finally { saving = false; $('push-zotero').disabled = false; }
    };
    $('push-obsidian').onclick = async () => {
      if (!detailItem || saving) return;
      saving = true;
      $('push-obsidian').disabled = true;
      try {
        await hooks.pushObsidian(detailItem.id);
        await hooks.refreshIntegrations();
        drawDetailLinks(detailItem);
        $('detail-notice').textContent = '已同步到 Obsidian vault（下方可直接打开对应笔记）。';
      } catch (e) {
        $('detail-notice').textContent = '同步到 Obsidian 失败（研笺内记录不受影响）：' + ((e && e.message) || '');
      } finally { saving = false; $('push-obsidian').disabled = false; }
    };

    $('choices').onchange = updateCounts;
    $('rv-choices').onchange = updateCounts;
    $('link-filter').oninput = () => applyChoiceFilter($('choices'), $('link-filter').value);
    $('rv-link-filter').oninput = () => applyChoiceFilter($('rv-choices'), $('rv-link-filter').value);

    $('form').onsubmit = async ev => {
      ev.preventDefault();
      if (saving) return;
      const d = draftFromForm();
      if (!d.title) { $('form-error').textContent = '请输入标题。'; return; }
      if (d.url && !safeURL(d.url)) { $('form-error').textContent = '链接需要以 https:// 开头，且不能包含用户名或密码。'; return; }
      if (d.links.length > 32) { $('form-error').textContent = '每条记录最多关联 32 个问题。'; return; }
      const entry = {
        ...d,
        id: editing ? editing.id : d.kind.toUpperCase() + '-' + crypto.randomUUID().slice(0, 12),
        updatedAt: new Date().toISOString(),
      };
      saving = true;
      $('save').disabled = true;
      $('save').textContent = '正在保存…';
      $('form-error').textContent = '';
      try {
        await hooks.saveRecord(entry);
        $('editor').close();
        hooks.notify('已保存到私库');
      } catch (e) {
        showErrorIn($('form-error'), e, true);
        $('copy').hidden = false;
      } finally {
        saving = false;
        $('save').disabled = false;
        $('save').textContent = '保存到私库';
      }
    };

    $('copy').onclick = async () => {
      try { await win.navigator.clipboard.writeText(JSON.stringify(draftFromForm(), null, 2)); $('copy').textContent = '已复制'; }
      catch { $('form-error').textContent += ' 剪贴板不可用，请手动复制。'; }
    };

    $('review-form').onsubmit = async ev => {
      ev.preventDefault();
      if (saving || !reviewItem) return;
      const payload = {
        kind: $('rv-kind').value, title: $('rv-title').value.trim(), topic: $('rv-topic').value.trim(),
        url: $('rv-url').value.trim(), body: $('rv-body').value, links: linkInputs($('rv-choices')).map(b => b.value),
      };
      if (!payload.title) { $('rv-error').textContent = '标题不能为空。'; return; }
      if (payload.url && !safeURL(payload.url)) { $('rv-error').textContent = '链接需为不带账号密码的 https:// 地址。'; return; }
      const wantZotero = !$('rv-zotero').parentElement.hidden && $('rv-zotero').checked;
      saving = true;
      $('rv-submit').disabled = true;
      $('rv-submit').textContent = '正在收录…';
      $('rv-error').textContent = '';
      try {
        const res = await hooks.decideCandidate(reviewItem, 'accept', payload);
        const recId = res.recordId || reviewItem.id;
        $('review').close();
        hooks.candidateProcessed(reviewItem.id, res.status || 'accepted', {recordId: recId});
        if (wantZotero) {
          try { await hooks.pushZotero(recId); hooks.notify('已收录并同步到 Zotero'); }
          catch (ze) { hooks.notify('已收录到私库；Zotero 同步未完成（可在详情页重试）：' + ((ze && ze.message) || '')); }
        } else hooks.notify('已收录为' + names[payload.kind]);
      } catch (e) {
        showErrorIn($('rv-error'), e, true);
      } finally {
        saving = false;
        $('rv-submit').disabled = false;
        $('rv-submit').textContent = '确认收录到私库';
      }
    };

    $('token-form').onsubmit = async ev => {
      ev.preventDefault();
      $('token-error').textContent = '';
      $('token-create-btn').disabled = true;
      try {
        const res = await hooks.createToken($('token-label').value.trim(), Number($('token-days').value));
        $('token-plain').value = res.token || '';
        $('token-new').hidden = false;
        await refreshTokenList();
      } catch (e) { $('token-error').textContent = (e && e.message) || '生成 Token 失败'; }
      finally { $('token-create-btn').disabled = false; }
    };
    $('token-copy').onclick = () => copyTokenInput($('token-plain'), $('token-copy'));

    $('agent-token-form').onsubmit = async ev => {
      ev.preventDefault();
      $('token-error').textContent = '';
      const agent = $('agent-token-name').value.trim();
      if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(agent)) { $('token-error').textContent = 'Agent 标识需为 1–24 位小写字母、数字或短横线。'; return; }
      $('agent-token-create').disabled = true;
      try {
        const res = await hooks.createAgentToken(agent, Number($('agent-token-days').value));
        $('agent-token-plain').value = res.token || '';
        $('agent-token-new').hidden = false;
        await refreshAgentTokenList();
      } catch (e) { $('token-error').textContent = (e && e.message) || '生成 Agent Token 失败'; }
      finally { $('agent-token-create').disabled = false; }
    };
    $('agent-token-copy').onclick = () => copyTokenInput($('agent-token-plain'), $('agent-token-copy'));
  }

  async function copyTokenInput(inputEl, btnEl) {
    try { await win.navigator.clipboard.writeText(inputEl.value); btnEl.textContent = '已复制'; setTimeout(() => { btnEl.textContent = '复制'; }, 1500); }
    catch { if (inputEl.select) inputEl.select(); $('token-error').textContent = '已选中，请手动复制。'; }
  }

  return {mount, openDetail, openEditor, openReview};
}
