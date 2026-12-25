import {el, formatDate, names, initials} from './dom.js';

const normalize = text => text.normalize('NFKC').toLowerCase();
const collator = new Intl.Collator('zh-CN', {numeric: true});
const byDate = (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
const searchText = new WeakMap();
const hints = {
  paper: '保存论文链接，记录它对你手头问题的影响。',
  question: '写下一个想验证的判断和下一步实验。',
  note: '记下讨论、推导或实验的结论和来源。',
  idea: '随时记录灵感，之后可以关联研究问题。',
  stars: '点击条目右侧的星形图标，将它加入星标。',
};

function matches(e, terms) {
  if (!terms.length) return true;
  if (!searchText.has(e)) {
    searchText.set(e, normalize([e.id, e.title, names[e.kind], e.url, e.topic, e.body, ...e.links].join('\n')));
  }
  const text = searchText.get(e);
  return terms.every(t => text.includes(t));
}

export function createLibrary(ctx) {
  const {doc, hooks} = ctx;
  const $ = id => doc.getElementById(id);
  let page = 0;

  function resetPage() { page = 0; render(); }

  function exportJson() {
    const s = hooks.getState();
    if (!s.data) return;
    const partial = s.partial || [];
    const indexOnly = partial.length > 0;
    const exported = indexOnly ? {kind: 'preview-index', partial, data: s.data} : s.data;
    const blob = new Blob([JSON.stringify(exported, null, 2) + '\n'], {type: 'application/json;charset=utf-8'});
    const link = el(doc, 'a', '', '');
    link.download = (indexOnly ? 'preview-index-' : 'desk-') + formatDate(new Date().toISOString()) + '-' + (s.sha || '').slice(0, 7) + '.json';
    link.href = URL.createObjectURL(blob);
    doc.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  function row(entry, terms, partialSet) {
    const line = el(doc, 'div', 'row grid');
    const open = el(doc, 'button', 'open');
    open.type = 'button';
    const badge = el(doc, 'span', 'badge ' + entry.kind, initials[entry.kind]);
    badge.setAttribute('aria-hidden', 'true');
    const label = el(doc, 'span', 'label');
    const meta = [];
    if ($('scope').value === 'all' || hooks.getView() === 'stars') meta.push(names[entry.kind]);
    if (partialSet.has(entry.id)) meta.push('正文预览');
    if (terms.length && entry.body) {
      const b = normalize(entry.body);
      const hit = terms.map(t => b.indexOf(t)).find(pos => pos >= 0);
      if (hit !== undefined) {
        const from = Math.max(0, hit - 24);
        meta.push((from ? '…' : '') + entry.body.slice(from, from + 120).replace(/\s+/g, ' '));
      }
    }
    if (entry.kind === 'question') meta.push(entry.id);
    if (entry.links && entry.links.length) meta.push(entry.links.join(' · '));
    if (entry.url) meta.push(entry.url);
    if (!meta.length && entry.body) meta.push(entry.body.slice(0, 120));
    label.append(el(doc, 'strong', '', entry.title));
    if (meta.length) label.append(el(doc, 'small', '', meta.join('　')));
    open.append(badge, label);
    open.onclick = () => hooks.openDetail(entry);

    const topic = el(doc, 'span', entry.topic ? 'tag' : 'tag blank', entry.topic || '未分类');
    topic.title = topic.textContent;
    const time = el(doc, 'time', 'date', formatDate(entry.updatedAt));
    time.dateTime = entry.updatedAt;
    const star = el(doc, 'button', 'star', entry.starred ? '★' : '☆');
    star.type = 'button';
    star.disabled = hooks.isBusy();
    star.setAttribute('aria-pressed', String(entry.starred));
    star.setAttribute('aria-label', (entry.starred ? '取消星标 ' : '加入星标 ') + entry.title);
    star.onclick = () => hooks.toggleStar(entry);

    line.append(open, topic, time, star);
    return line;
  }

  function render() {
    const s = hooks.getState();
    const view = hooks.getView();
    const data = s.data;
    if (!data) {
      $('rows').replaceChildren();
      $('empty').hidden = true;
      return;
    }
    const all = data.entries || [];
    const global = $('scope').value === 'all';
    $('column').textContent = global ? '全部分类' : view === 'paper' ? '论文标题' : '标题';
    const scope = global ? all : all.filter(e => view === 'stars' ? e.starred : e.kind === view);
    const prevTopic = $('topic-filter').value;
    const topics = [...new Set(scope.map(e => e.topic).filter(Boolean))].sort(collator.compare);
    const opts = [new (ctx.win.Option || Option)('全部主题', ''), ...topics.map(t => new (ctx.win.Option || Option)(t, t))];
    $('topic-filter').replaceChildren(...opts);
    $('topic-filter').value = topics.includes(prevTopic) ? prevTopic : '';
    const filter = $('topic-filter').value;
    const query = normalize($('query').value.trim());
    const terms = query.split(/\s+/).filter(Boolean);
    const shown = scope.filter(e => (!filter || e.topic === filter) && matches(e, terms));
    const sort = $('sort').value;
    shown.sort((a, b) => {
      if (sort === 'title') return collator.compare(a.title, b.title);
      if (sort === 'favorite' && b.starred !== a.starred) return Number(b.starred) - Number(a.starred);
      return sort === 'oldest' ? byDate(b, a) : byDate(a, b);
    });

    const size = Number($('page-size').value) || 20;
    const pages = Math.max(1, Math.ceil(shown.length / size));
    page = Math.max(0, Math.min(page, pages - 1));
    const start = page * size;
    const partialSet = new Set(s.partial || []);
    $('rows').replaceChildren(...shown.slice(start, start + size).map(e => row(e, terms, partialSet)));
    $('library-pager').hidden = shown.length <= 20;
    $('library-page').textContent = '第 ' + (page + 1) + ' / ' + pages + ' 页';
    $('library-prev').disabled = page === 0 || hooks.isBusy();
    $('library-next').disabled = page + 1 >= pages || hooks.isBusy();
    $('empty').hidden = shown.length !== 0;
    $('empty-title').textContent = scope.length ? '没有匹配的条目' : global ? '还没有正式条目' : '还没有' + (names[view] || '星标条目');
    $('empty-desc').textContent = scope.length ? '换个关键词或研究主题试试。' : global ? '可以手动添加，或从收件箱收录。' : hints[view];
    $('reset').hidden = !filter && !query && !global;

    const count = partialSet.size;
    $('partial-notice').hidden = !count;
    $('partial-notice').textContent = count ? '有 ' + count + ' 条长记录仅在索引中保留预览；搜索预览之外的正文请打开详情查看。' : '';
    const scopeCounts = [(global ? '全部分类 ' : '共 ') + scope.length + ' 条'];
    if (global || view !== 'stars') scopeCounts.push('星标 ' + scope.filter(e => e.starred).length);
    if (filter || query) scopeCounts.push('匹配 ' + shown.length);
    hooks.setStats(scopeCounts.join(' · '));
  }

  function mount() {
    $('query').oninput = resetPage;
    for (const id of ['topic-filter', 'sort', 'scope', 'page-size']) $(id).onchange = resetPage;
    $('library-prev').onclick = () => { page = Math.max(0, page - 1); render(); };
    $('library-next').onclick = () => { page += 1; render(); };
    $('export').onclick = exportJson;
    $('reset').onclick = () => { hooks.resetFilters(); resetPage(); };
  }

  return {mount, render, resetPage};
}
