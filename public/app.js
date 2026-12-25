'use strict';

const $ = id => document.getElementById(id);
const names = {paper:'文献', question:'研究问题', note:'笔记', idea:'想法'};
const titles = {paper:'文献库', question:'研究问题', note:'研究笔记', idea:'想法', stars:'星标', tasks:'定时任务'};
const initials = {paper:'文', question:'问', note:'记', idea:'想'};
const hints = {
  paper:'保存论文链接，记录它对你手头问题的影响。',
  question:'写下一个想验证的判断和下一步实验。',
  note:'记下讨论、推导或实验的结论和来源。',
  idea:'随时记录灵感，之后可以关联研究问题。',
  stars:'点击条目右侧的星形图标，将它加入星标。'
};
const date = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai'});
const collator = new Intl.Collator('zh-CN', {numeric:true});
let view = location.hash === '#tasks' ? 'tasks' : 'paper', current = null, busy = false, editing = null;
let libraryPage = 0;
const normalize = text => text.normalize('NFKC').toLowerCase();
// Immutable records are replaced on save. Keep the normalized text in memory only.
const searchText = new WeakMap();
function matches(e, terms) {
  if (!terms.length) return true;
  if (!searchText.has(e)) {
    searchText.set(e, normalize([e.id,e.title,names[e.kind],e.url,e.topic,e.body,...e.links].join('\n')));
  }
  const text = searchText.get(e);
  return terms.every(t => text.includes(t));
}
const preview = id => current?.partial?.includes(id);
const entry = id => current.data.entries.find(e => e.id === id);
const validSha = sha => typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha);
const topics = entries => [...new Set(entries.map(e => e.topic).filter(Boolean))].sort(collator.compare);
const byDate = (a,b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
const linkInputs = () => [...$('choices').querySelectorAll('input:checked')];
function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}
function safeURL(value) {
  if (typeof value !== 'string' || !value.startsWith('https://')) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch { return false; }
}

function changeView(next) {
  if (next === 'tasks' && location.hash !== '#tasks') history.pushState(null,'','#tasks');
  if (next !== 'tasks' && location.hash === '#tasks') history.pushState(null,'',location.pathname + location.search);
  if (view === 'tasks' && next !== view) {
    ++inboxRevision;
    inboxRequest?.abort();
    inbox = null;
  }
  view = next;
  libraryPage = 0;
  $('scope').value = 'view';
  $('query').value = '';
  $('topic-filter').value = '';
  render();
  if (view === 'tasks') loadInbox();
}
function render() {
  for (const button of $('nav').children) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  $('heading').textContent = titles[view];
  $('task-page').hidden = view !== 'tasks';
  $('library').hidden = $('add').hidden = view === 'tasks';
  if (view === 'tasks') {
    renderInbox();
    return;
  }
  const global = $('scope').value === 'all';
  $('column').textContent = global ? '全部分类' : view === 'paper' ? '论文标题' : '标题';
  $('add-text').textContent = '添加' + (names[view] || '条目');
  if (!current) return;

  const all = current.data.entries;
  const scope = global ? all : all.filter(e => view === 'stars' ? e.starred : e.kind === view);
  const topic = $('topic-filter').value;
  const choices = topics(scope);
  $('topic-filter').replaceChildren(new Option('全部主题',''), ...choices.map(t => new Option(t,t)));
  $('topic-filter').value = choices.includes(topic) ? topic : '';
  const filter = $('topic-filter').value;
  const query = normalize($('query').value.trim());
  const terms = query.split(/\s+/).filter(Boolean);
  const shown = scope.filter(e => (!filter || e.topic === filter) && matches(e,terms));
  const sort = $('sort').value;
  shown.sort((a,b) => {
    if (sort === 'title') return collator.compare(a.title,b.title);
    if (sort === 'favorite' && b.starred !== a.starred) return Number(b.starred) - Number(a.starred);
    return sort === 'oldest' ? byDate(b,a) : byDate(a,b);
  });
  const counts = [(global ? '全部分类 ' : '共 ') + scope.length + ' 条'];
  if (global || view !== 'stars') counts.push('星标 ' + scope.filter(e => e.starred).length);
  if (filter || query) counts.push('匹配 ' + shown.length);
  $('stats').textContent = counts.join('　·　');
  const size = Number($('page-size').value);
  const pages = Math.max(1, Math.ceil(shown.length / size));
  libraryPage = Math.max(0, Math.min(libraryPage,pages - 1));
  const start = libraryPage * size;
  $('rows').replaceChildren(...shown.slice(start,start+size).map(e=>row(e,terms)));
  $('library-pager').hidden = shown.length <= 20;
  $('library-page').textContent = '第 ' + (libraryPage + 1) + ' / ' + pages + ' 页';
  $('library-prev').disabled = libraryPage === 0;
  $('library-next').disabled = libraryPage + 1 >= pages;
  $('empty').hidden = shown.length !== 0;
  $('empty-title').textContent = scope.length ? '没有匹配的条目' : global ? '还没有正式条目' : '还没有' + (names[view] || '星标条目');
  $('empty-desc').textContent = scope.length ? '换个关键词或研究主题试试。' : global ? '可以手动添加，或从定时任务中收录。' : hints[view];
  $('reset').hidden = !filter && !query && !global;
}
function row(e,terms) {
  const line = el('div','row grid','');
  const open = el('button','open','');
  const badge = el('span','badge ' + e.kind, initials[e.kind]);
  badge.setAttribute('aria-hidden','true');
  const label = el('span','label','');
  const meta = [];
  if (view === 'stars' || $('scope').value === 'all') meta.push(names[e.kind]);
  if (preview(e.id)) meta.push('正文预览');
  if (terms.length && e.body) {
    const body = normalize(e.body);
    const hit = terms.map(t=>body.indexOf(t)).find(pos=>pos>=0);
    if (hit !== undefined) {
      const from = Math.max(0,hit-24);
      meta.push((from ? '…' : '') + e.body.slice(from,from+120).replace(/\s+/g,' '));
    }
  }
  if (e.kind === 'question') meta.push(e.id);
  if (e.links.length) meta.push(e.links.join(' · '));
  if (e.url) meta.push(e.url);
  if (!meta.length && e.body) meta.push(e.body.slice(0,120));
  label.append(el('strong','',e.title));
  if (meta.length) label.append(el('small','',meta.join('　')));
  open.append(badge,label);
  open.onclick = () => detail(e);
  const topic = el('span',e.topic ? 'tag' : 'tag blank',e.topic || '未分类');
  topic.title = topic.textContent;
  const time = el('time','date',date.format(new Date(e.updatedAt)));
  time.dateTime = e.updatedAt;
  const star = el('button','star',e.starred ? '★' : '☆');
  star.disabled = busy;
  star.setAttribute('aria-pressed',String(e.starred));
  star.setAttribute('aria-label',(e.starred ? '取消星标 ' : '加入星标 ') + e.title);
  star.onclick = async () => {
    const record = await fullRecord(e);
    if (record) save({...record, starred:!record.starred, updatedAt:new Date().toISOString()}, false);
  };
  line.append(open,topic,time,star);
  return line;
}
async function fullRecord(record) {
  if (busy || !record) return null;
  if (!preview(record.id)) return record;
  const notice = $($('detail').open ? 'detail-notice' : 'message');
  pending(true);
  notice.textContent = '正在读取完整记录…';
  try {
    const path = '/api/records/' + encodeURIComponent(record.id) + '?rev=' + encodeURIComponent(current.sha);
    const {entry:item} = await request({method:'GET'},path);
    if (!item || item.id !== record.id || item.kind !== record.kind || typeof item.body !== 'string') {
      throw new Error('完整记录未通过核对，请刷新重试。');
    }
    notice.textContent = '';
    return item;
  } catch (error) {
    showError(notice,error);
    return null;
  } finally {
    pending(false);
  }
}
async function detail(record) {
  const sourceView = view, wasOpen = $('detail').open;
  if (busy || !record) return;
  const e = preview(record.id) ? await fullRecord(record) : record;
  if (!e || sourceView !== view || (wasOpen && !$('detail').open)) return;
  $('detail-notice').textContent = '';
  $('detail-meta').textContent = [names[e.kind],e.topic,date.format(new Date(e.updatedAt))].filter(Boolean).join('　·　');
  $('detail-title').textContent = e.title;
  $('detail-id').textContent = e.id;
  $('source').hidden = !safeURL(e.url);
  $('source').removeAttribute('href');
  if (!$('source').hidden) {
    $('source').href = e.url;
    $('source').textContent = e.url + ' ↗';
  }
  $('detail-body').textContent = e.body || '暂无正文';
  const area = $('connections');
  area.replaceChildren();
  function links(heading, items) {
    if (items.length) area.append(el('h3','',heading));
    for (const target of items) {
      const button = el('button','related',target.title + ' · ' + target.id);
      button.onclick = () => detail(target);
      area.append(button);
    }
  }
  links('关联问题',e.links.map(entry).filter(Boolean));
  links('引用此问题的条目',current.data.entries.filter(item => item.links.includes(e.id)));
  $('edit').onclick = () => { $('detail').close(); editor(e); };
  if (!$('detail').open) $('detail').showModal();
  $('detail').scrollTop = 0;
}
function countLinks() {
  $('link-count').textContent = '（' + linkInputs().length + ' / 32）';
}
function editor(e) {
  if (!current || busy) return;
  editing = e || null;
  $('form').reset();
  $('form-error').textContent = '';
  $('copy').hidden = true;
  $('copy').textContent = '复制草稿';
  $('kind').value = e?.kind || (view === 'stars' ? 'paper' : view);
  $('kind').disabled = Boolean(e);
  $('editor-title').textContent = e ? '编辑' + names[e.kind] : '添加条目';
  for (const k of ['topic','title','body','url']) $(k).value = e?.[k] || '';
  $('starred').checked = e ? e.starred : view === 'stars';
  $('topics').replaceChildren(...topics(current.data.entries).map(t => new Option(t,t)));
  $('link-picker').open = Boolean(e?.links.length);
  const questions = current.data.entries.filter(q => q.kind === 'question' && q.id !== e?.id);
  $('choices').replaceChildren(...questions.map(q => {
    const label = el('label','check','');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = q.id;
    box.checked = Boolean(e?.links.includes(q.id));
    label.append(box,el('span','',q.title + ' · ' + q.id));
    return label;
  }));
  if (!questions.length) $('choices').textContent = '暂无可关联的问题。可以先在「研究问题」里新建一个。';
  countLinks();
  $('editor').showModal();
  $('editor').scrollTop = 0;
  $('title').focus();
}
function draft() {
  return {
    kind:$('kind').value, title:$('title').value.trim(), body:$('body').value,
    url:$('url').value.trim(), topic:$('topic').value.trim(), starred:$('starred').checked,
    links:linkInputs().map(box => box.value)
  };
}
$('form').onsubmit = event => {
  event.preventDefault();
  if (busy) return;
  const d = draft();
  const error = $('form-error');
  if (!d.title) {error.textContent = '请输入标题。'; return;}
  if (d.url && !safeURL(d.url)) {error.textContent = '链接需要以 https:// 开头，且不能包含用户名或密码。'; return;}
  if (d.links.length > 32) {error.textContent = '每条记录最多关联 32 个问题。'; return;}
  const id = editing?.id || d.kind.toUpperCase() + '-' + crypto.randomUUID().slice(0,12);
  if (!editing && entry(id)) {error.textContent = '编号已存在，请重试。'; return;}
  save({...d, id, updatedAt:new Date().toISOString()}, true);
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(JSON.stringify(draft(), null, 2));
    $('copy').textContent = '已复制';
  } catch { $('form-error').textContent += ' 无法访问剪贴板，请手动复制草稿。'; }
};
function pending(flag) {
  busy = flag;
  $('add').disabled = $('export').disabled = flag || !current;
  for (const id of ['save','refresh','cancel','editor-close','fields','logout','edit']) $(id).disabled = flag;
  for (const button of document.querySelectorAll('#rows button,#inbox-list button,#connections button')) button.disabled = flag || !current;
  $('save').textContent = flag ? '正在保存…' : '保存到私库';
}
function synced() {
  $('sync').textContent = '私有仓库　·　提交版本 ' + current.sha.slice(0,7);
  const count = current.partial?.length ?? 0;
  $('partial-notice').hidden = !count;
  $('partial-notice').textContent = count ? '有 ' + count + ' 条长记录仅搜索标题、主题、链接、编号与正文预览。打开详情可读取全文。' : '';
  $('query').placeholder = count ? '搜索标题、预览、链接或编号' : '搜索标题、正文、链接或编号';
  $('export-label').textContent = count ? '导出索引 JSON' : '导出正式库 JSON';
  $('export').title = count ? '导出索引，长记录仅含正文预览，请勿当作完整备份。' : '导出已加载的正式条目和忽略状态，不含候选报告、兴趣和历史版本。';
}
async function request(options, path = '/api/desk') {
  const response = await fetch(path, {
    credentials:'same-origin', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(30000), ...options
  });
  const errors = {
    400:'数据格式未通过校验，请检查条目内容。',
    403:'当前无访问权限，请检查登录状态。',
    409:'仓库有更新，请刷新后再编辑。',
    413:'资料库超过存储上限，请先整理内容。',
    503:'私库连接尚未配置。'
  };
  if (response.status === 401) throw new SessionExpired();
  if (!response.ok) throw new Error(errors[response.status] || '仓库请求失败，请检查连接并刷新。');
  const payload = await response.json();
  if (path === '/api/desk' && !validSha(payload.sha)) throw new Error('无法确认仓库版本。');
  return payload;
}
class SessionExpired extends Error {}
function showError(notice, error, fromEditor = false) {
  if (error instanceof SessionExpired) {
    const signIn = el('a','sign-in','在新标签页重新登录');
    signIn.href = '/auth/login';
    signIn.target = '_blank';
    signIn.rel = 'noopener noreferrer';
    const retry = fromEditor ? '，再回到这里保存草稿。' : '，再回来刷新。';
    notice.replaceChildren('登录已过期。请',signIn,retry);
    return;
  }
  const text = error?.constructor === Error ? error.message : '网络或登录状态异常，请刷新并核实仓库内容。';
  notice.textContent = text + (fromEditor ? ' 内容仍在此处，请先复制草稿再刷新。' : '');
}
async function load() {
  if (busy) return;
  pending(true);
  if (view === 'tasks') loadInbox();
  $('message').textContent = '正在读取…';
  try {
    current = checkSnapshot(await request({method:'GET'}));
    render();
    synced();
    $('message').textContent = '';
  } catch (error) {
    showError($('message'), error);
    if (!current) $('stats').textContent = '尚未连接，点击刷新重试';
    else $('sync').textContent = '刷新失败，当前展示上次读取的版本';
  } finally { pending(false); }
}
function checkSnapshot(payload) {
  if (payload.data?.version !== 1 || !Array.isArray(payload.data.entries) ||
      (payload.data.dismissed !== undefined && !Array.isArray(payload.data.dismissed)) ||
      (payload.partial !== undefined && !Array.isArray(payload.partial))) throw new Error('无法识别资料格式。');
  return payload;
}
async function save(item, fromEditor) {
  if (!current || busy) return;
  const entries = current.data.entries.slice();
  const index = entries.findIndex(e => e.id === item.id);
  if (index === -1) entries.push(item);
  else entries[index] = item;
  return persist({...current.data,entries}, fromEditor, item);
}
async function persist(data, fromEditor = false, item = null) {
  if (!current || busy) return;
  const notice = $(fromEditor ? 'form-error' : 'message');
  notice.textContent = '';
  pending(true);
  try {
    const saved = await request({
      method:'PUT', headers:{'Content-Type':'application/json','X-Research-Desk':'1'},
      body:JSON.stringify({sha:current.sha,data,changedId:item?.id})
    });
    const refresh = !saved.data && Boolean(current.partial?.length);
    if (saved.data) current = checkSnapshot(saved);
    else current = {sha:saved.sha,data,partial:current.partial?.filter(id=>id!==item?.id)};
    if (fromEditor) {
      $('editor').close();
      changeView(view === 'stars' && item.starred ? 'stars' : item.kind);
    } else render();
    $('message').textContent = '';
    synced();
    if (refresh) {
      // A write is already committed. A failed follow-up read must not invite a duplicate submission.
      try {
        current = checkSnapshot(await request({method:'GET'}));
        render();
        synced();
      } catch {
        $('message').textContent = '已保存，暂时无法重新加载索引。请先刷新再继续。';
      }
    }
    return true;
  } catch (error) {
    showError(notice, error, fromEditor);
    $('copy').hidden = !fromEditor;
  } finally { pending(false); }
}
$('editor').oncancel = event => { if (busy) event.preventDefault(); };
$('detail-close').onclick = () => $('detail').close();
$('editor-close').onclick = $('cancel').onclick = () => $('editor').close();
$('choices').onchange = countLinks;
$('add').onclick = () => editor(null);
$('refresh').onclick = load;
function resetLibraryPage() {
  libraryPage = 0;
  render();
}
$('query').oninput = resetLibraryPage;
for (const id of ['topic-filter','sort','scope','page-size']) $(id).onchange = resetLibraryPage;
function turnLibraryPage(delta) {
  libraryPage += delta;
  render();
  $('library').scrollIntoView?.({block:'start'});
}
$('library-prev').onclick = () => turnLibraryPage(-1);
$('library-next').onclick = () => turnLibraryPage(1);
$('export').onclick = () => {
  if (!current || busy) return;
  const indexOnly = Boolean(current.partial?.length);
  const exported = indexOnly ? {kind:'preview-index',partial:current.partial,data:current.data} : current.data;
  const blob = new Blob([JSON.stringify(exported,null,2)+'\n'], {type:'application/json;charset=utf-8'});
  const link = document.createElement('a');
  link.download = (indexOnly ? 'preview-index-' : 'desk-') + date.format(new Date()) + '-' + current.sha.slice(0,7) + '.json';
  link.href = URL.createObjectURL(blob);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
};
$('reset').onclick = () => changeView(view);
for (const button of $('nav').children) button.onclick = () => changeView(button.dataset.view);
window.addEventListener('hashchange', () => {
  if (location.hash === '#tasks') changeView('tasks');
  else if (view === 'tasks') changeView('paper');
});
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

const schedule = window.deskSchedule || {};
let inbox = null, inboxRevision = 0, inboxState = 'pending';
let inboxRequest = null;
let historyQuery = '', historyCursors = [''];
const statuses = {pending:'待确认',accepted:'已收录',dismissed:'已忽略'};
function externalLink(text,url) {
  const a = el('a','outbound',text + ' ↗');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
function drawSchedules() {
  for (const key of ['daily','weekly']) {
    const task = schedule[key];
    if (!task) continue;
    const card = el('article','schedule','');
    card.dataset.task = key;
    const head = el('div','schedule-line','');
    head.append(el('h2','',task.title));
    if (safeURL(task.url)) head.append(externalLink('打开任务对话',task.url));
    card.append(head,el('strong','timing',task.label),el('p','',task.summary));
    $('schedules').append(card);
  }
  $('schedule-caption').textContent = $('schedules').children.length
    ? [schedule.period, schedule.timezone || '北京时间','此处显示配置快照，运行状态请在任务平台查看。'].filter(Boolean).join(' · ')
    : '尚未配置定时任务。接入的 Agent 仍可向收件箱提交候选。';
}
// Cursor values belong to one query. Keep only the path to the current page.
async function loadInbox(cursors = [''], query = historyQuery) {
  const rev = ++inboxRevision;
  inboxRequest?.abort();
  const controller = new AbortController();
  inboxRequest = controller;
  historyQuery = query;
  historyCursors = cursors;
  inbox = null;
  $('inbox-clear').hidden = !historyQuery;
  $('inbox-notice').textContent = '正在读取候选内容…';
  $('inbox-retry').hidden = true;
  renderInbox();
  const params = new URLSearchParams({limit:'8'});
  if (historyQuery) params.set('q',historyQuery);
  if (cursors.at(-1)) params.set('cursor',cursors.at(-1));
  const timeout = setTimeout(()=>controller.abort(),30000);
  try {
    const payload = await request({method:'GET',signal:controller.signal},'/api/inbox?' + params);
    if (rev !== inboxRevision) return;
    if (!Array.isArray(payload.reports)) throw new Error('无法识别候选报告，请刷新重试。');
    const seen = new Set(), items = [];
    const reports = payload.reports.slice().sort((a,b) => b.date.localeCompare(a.date));
    for (const report of reports) {
      for (const item of report.items) {
        if (!seen.has(item.id)) items.push({...item, date:report.date, task:report.task});
        seen.add(item.id);
      }
    }
    const next = payload.nextCursor == null ? '' : String(payload.nextCursor);
    if (next && cursors.includes(next)) throw new Error('翻页位置无效，请刷新后重试。');
    inbox = {items,next,total:payload.total ?? reports.length,skipped:payload.skipped || 0};
    renderInbox();
  } catch (error) {
    if (rev !== inboxRevision) return;
    inbox = null;
    $('inbox-retry').hidden = false;
    renderInbox();
    showError($('inbox-notice'),error);
  } finally {
    clearTimeout(timeout);
    if (rev === inboxRevision) inboxRequest = null;
  }
}
function renderInbox() {
  for (const b of $('inbox-filters').children) b.setAttribute('aria-pressed',String(inboxState === b.dataset.state));
  $('inbox-list').replaceChildren();
  $('inbox-empty').hidden = true;
  $('inbox-pager').hidden = !inbox && historyCursors.length < 2;
  $('inbox-prev').disabled = historyCursors.length < 2;
  $('inbox-next').disabled = !inbox?.next;
  $('inbox-page').textContent = (historyQuery ? '搜索「' + historyQuery + '」 · ' : '') + '第 ' + historyCursors.length + ' 页';
  if (!inbox || !current) {
    $('stats').textContent = $('inbox-retry').hidden ? '每日兴趣速递与每周验证' : '候选内容暂时不可用';
    if (inbox) $('inbox-notice').textContent = '等待私库数据…';
    return;
  }
  const accepted = new Set(current.data.entries.map(e=>e.id));
  const ignored = new Set(current.data.dismissed || []);
  const stateOf = item => accepted.has(item.id) ? 'accepted' : ignored.has(item.id) ? 'dismissed' : 'pending';
  const pendingCount = inbox.items.filter(item => stateOf(item)==='pending').length;
  $('stats').textContent = '共 ' + inbox.total + ' 份报告　·　本页待确认 ' + pendingCount + ' 条';
  $('inbox-notice').textContent = inbox.skipped ? '有 ' + inbox.skipped + ' 份报告未能加载，请检查原始记录。' : '';
  const shown = inbox.items.filter(item=>inboxState==='all' || stateOf(item)===inboxState);
  $('inbox-page').textContent += ' · 本页 ' + shown.length + ' 条';
  $('inbox-list').replaceChildren(...shown.map(item=>candidateRow(item,stateOf(item))));
  if (shown.length) return;
  const empty = $('inbox-empty');
  const phase = statuses[inboxState];
  const title = !inbox.total && !historyQuery ? '暂时没有可用报告'
    : historyQuery && !inbox.items.length ? '本页没有匹配的推荐'
    : phase ? '本页没有' + phase + '的条目' : '本页没有推荐';
  const text = inbox.next ? '点击下一页，继续查看更早的报告。'
    : inbox.items.length ? '切换处理状态即可查看其他条目。'
    : historyQuery ? '已到末页。换个关键词，或清除搜索。'
    : '新报告生成后，点击顶部刷新按钮查看。';
  empty.querySelector('h3').textContent = title;
  empty.querySelector('p').textContent = text;
  empty.hidden = false;
}
function historyPage(cursors) {
  $('inbox-query').value = historyQuery;
  loadInbox(cursors);
  $('inbox-search').scrollIntoView?.({block:'start'});
}
$('inbox-search').onsubmit = event => {
  event.preventDefault();
  loadInbox([''], $('inbox-query').value.trim());
};
$('inbox-clear').onclick = () => {
  $('inbox-query').value = '';
  loadInbox([''],'');
};
$('inbox-query').oninput = () => {
  if (historyQuery && !$('inbox-query').value) loadInbox([''],'');
};
$('inbox-retry').onclick = () => historyPage(historyCursors);
$('inbox-prev').onclick = () => {
  if (historyCursors.length > 1) historyPage(historyCursors.slice(0,-1));
};
$('inbox-next').onclick = () => {
  if (inbox?.next) historyPage([...historyCursors,inbox.next]);
};
function taskName(task) {
  if (task === 'start') return '过往讨论精选';
  if (task.startsWith('agent-')) return 'Agent · ' + task.slice(6);
  return schedule[task]?.title || (task==='daily'?'每日推荐':'每周复盘');
}
function candidateRow(item,state) {
  const row = el('article','candidate','');
  row.dataset.id = item.id;
  row.dataset.state = state;
  const meta = el('div','inbox-meta','');
  meta.append(el('span','tag',item.category),el('span','', [item.topic,item.date,taskName(item.task)].filter(Boolean).join(' · ')));
  if (inboxState === 'all') meta.append(el('span','status',statuses[state]));
  row.append(meta,el('h3','',item.title),el('p','reason',item.body));
  const actions = el('div','candidate-actions','');
  if (safeURL(item.url)) actions.append(externalLink('查看原文',item.url));
  function addButton(action,text,handler) {
    const btn = el('button',action==='accept'?'primary':'secondary',text);
    btn.type = 'button';
    btn.dataset.action = action;
    btn.disabled = busy;
    btn.onclick = handler;
    actions.append(btn);
  }
  if (state === 'accepted') {
    addButton('view','查看收录条目',()=>detail(entry(item.id)));
  } else if (state === 'dismissed') {
    addButton('restore','恢复',()=>processCandidate(item,'restore'));
  } else {
    addButton('dismiss','忽略',()=>processCandidate(item,'dismiss'));
    addButton('accept',item.category==='论文'?'收录为文献':'收录为笔记',()=>processCandidate(item,'accept'));
  }
  row.append(actions);
  return row;
}
async function processCandidate(item,action) {
  if (busy || !current || !inbox || entry(item.id) || !inbox.items.includes(item)) return;
  const dismissed = new Set(current.data.dismissed || []);
  if (dismissed.has(item.id) !== (action==='restore')) return;
  const next = {...current.data};
  if (action === 'accept') {
    const {id,title,body,topic,url,category} = item;
    next.entries = [...current.data.entries,{
      id,kind:category==='论文'?'paper':'note',title,body,topic,url:url || '',updatedAt:new Date().toISOString(),links:[],starred:false
    }];
  } else {
    if (action==='dismiss') dismissed.add(item.id);
    else dismissed.delete(item.id);
    next.dismissed = [...dismissed];
  }
  await persist(next,false,action==='accept' ? item : null);
}
for (const button of $('inbox-filters').children) button.onclick = () => {
  inboxState = button.dataset.state;
  renderInbox();
};
drawSchedules();
render();
load();
