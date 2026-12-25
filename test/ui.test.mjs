import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {setImmediate as settle} from 'node:timers/promises';
import {createApp} from '../public/js/app.js';

const require = createRequire(import.meta.url);
const {JSDOM} = require('jsdom');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const shaN = n => String(n).padStart(40, 'a');
const candidateItem = (id, status = 'pending', extra = {}) => ({
  id, status, date: '2026-12-25', task: 'daily', category: '论文',
  topic: '推理', title: '候选 ' + id, url: 'https://example.org/' + id,
  body: '推荐理由：' + id, ...extra,
});

async function drain(ms = 0) {
  await settle();
  await settle();
  if (ms) await new Promise(r => setTimeout(r, ms));
  await settle();
}

function makeFetchDouble({entries = [], partial = [], items = [], conflictOnce = 0, tokens = []} = {}) {
  let head = shaN(1);
  const records = new Map(entries.map(e => [e.id, {...e}]));
  let partialIds = [...partial];
  const statusMap = new Map(items.map(it => [it.id, it.status || 'pending']));
  const calls = [];
  let nextTok = 1;

  const bump = () => {
    const n = parseInt(head.slice(32), 16) + 1;
    head = shaN(n);
  };
  const computeStatus = id => statusMap.get(id) || (records.has(id) ? 'accepted' : 'pending');
  const deskData = () => {
    const list = [...records.values()].map(r => partialIds.includes(r.id) ? {...r, body: r.body.slice(0, 512)} : r);
    const dismissed = [...statusMap.entries()].filter(([, s]) => s === 'dismissed').map(([id]) => id);
    return dismissed.length ? {version: 1, entries: list, dismissed} : {version: 1, entries: list};
  };

  const fetchImpl = async (resource, init = {}) => {
    const u = new URL(resource, 'https://desk.example.org');
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({method, url: u.pathname + u.search, body});

    if (method !== 'GET' && conflictOnce > 0 && (u.pathname === '/api/v1/inbox/decisions' || u.pathname === '/api/v1/records')) {
      conflictOnce--;
      bump(); // simulate external task advancing branch
      return Response.json({error: 'conflict'}, {status: 409});
    }

    if (u.pathname === '/api/desk' && method === 'GET') {
      return Response.json({sha: head, data: deskData(), partial: partialIds});
    }
    if (u.pathname.startsWith('/api/records/') && method === 'GET') {
      const id = decodeURIComponent(u.pathname.slice('/api/records/'.length));
      if (u.searchParams.get('rev') !== head) return Response.json({error: 'stale'}, {status: 409});
      const r = records.get(id);
      return r ? Response.json({entry: r}) : Response.json({error: 'missing'}, {status: 404});
    }
    if (u.pathname === '/api/v1/inbox' && method === 'GET') {
      const status = u.searchParams.get('status') || 'all';
      const task = u.searchParams.get('task') || '';
      const q = (u.searchParams.get('q') || '').toLowerCase();
      const limit = Number(u.searchParams.get('limit') || 20);
      const offset = u.searchParams.get('cursor') ? Number(u.searchParams.get('cursor')) : 0;
      const enriched = items.map(it => ({...it, status: computeStatus(it.id)}));
      const filtered = enriched.filter(it =>
        (status === 'all' || it.status === status) &&
        (!task || it.task === task) &&
        (!q || [it.title, it.body, it.topic, it.category].join(' ').toLowerCase().includes(q)));
      const page = filtered.slice(offset, offset + limit);
      const next = offset + page.length < filtered.length ? String(offset + page.length) : null;
      return Response.json({sha: head, items: page, nextCursor: next, totalFiles: 3, skipped: 0, scanned: 1});
    }
    if (u.pathname === '/api/v1/inbox/decisions' && method === 'POST') {
      if (body.sha !== head) return Response.json({error: 'stale'}, {status: 409});
      const item = items.find(x => x.id === body.id);
      if (!item) return Response.json({error: 'missing'}, {status: 404});
      if (body.action === 'dismiss') statusMap.set(body.id, 'dismissed');
      else if (body.action === 'restore') statusMap.set(body.id, records.has(body.id) ? 'accepted' : 'pending');
      else if (body.action === 'accept') {
        if (!records.has(body.id)) {
          records.set(body.id, {
            id: body.id,
            kind: body.kind || (item.category === '论文' ? 'paper' : 'note'),
            title: body.title !== undefined ? body.title : item.title,
            topic: body.topic !== undefined ? body.topic : item.topic,
            body: body.body !== undefined ? body.body : item.body,
            url: body.url !== undefined ? body.url : item.url,
            links: body.links || [],
            starred: false,
            updatedAt: '2026-12-25T04:00:00.000Z',
          });
          partialIds = partialIds.filter(x => x !== body.id);
        }
        statusMap.set(body.id, 'accepted');
      }
      bump();
      return Response.json({sha: head, id: body.id, status: statusMap.get(body.id), unchanged: false, data: deskData(), partial: partialIds});
    }
    if (u.pathname === '/api/v1/records' && method === 'PUT') {
      if (body.sha !== head) return Response.json({error: 'stale'}, {status: 409});
      records.set(body.entry.id, body.entry);
      bump();
      return Response.json({sha: head, entry: body.entry, unchanged: false, data: deskData(), partial: partialIds});
    }
    if (u.pathname === '/api/v1/tokens') {
      if (method === 'GET') return Response.json({tokens});
      if (method === 'POST') {
        const t = {id: 'I'.repeat(43), token: 'T' + String(nextTok++).padStart(42, '0'), label: body.label, expiresAt: '2027-01-24T00:00:00Z'};
        tokens.push({id: t.id, label: t.label, createdAt: Date.now(), expiresAt: t.expiresAt});
        return Response.json(t, {status: 201});
      }
      if (method === 'DELETE') {
        const idx = tokens.findIndex(x => x.id === body.id);
        if (idx >= 0) tokens.splice(idx, 1);
        return Response.json({ok: true, id: body.id});
      }
    }
    throw new Error('Unexpected fetch ' + method + ' ' + u.pathname);
  };

  return {fetchImpl, calls, bump};
}

async function setup(t, opts = {}, {hash = '', coarse = false} = {}) {
  const w = new JSDOM(html, {url: 'https://desk.example.org/' + hash, runScripts: 'outside-only', pretendToBeVisual: true});
  t.after(() => w.window.close());
  const win = w.window, doc = win.document;
  win.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  win.HTMLDialogElement.prototype.close = function() { this.open = false; };
  if (coarse) win.matchMedia = q => ({matches: q.includes('coarse'), addEventListener() {}, removeEventListener() {}});
  win.deskSchedule = {period: '演示周期', daily: {title: '每日候选速递', label: '每天 08:30', summary: '示例任务', url: 'https://example.org/d'}};

  const backend = makeFetchDouble(opts);
  const app = createApp({window: win, document: doc, fetch: backend.fetchImpl});
  await app.start();
  await drain();
  return {win, doc, app, ...backend};
}

function buttonByAction(doc, action, index = 0) {
  return [...doc.querySelectorAll(`button[data-action="${action}"]`)][index];
}

test('lands on inbox by default with collapsed schedule box and server-filtered pending items', async t => {
  const {doc, calls} = await setup(t, {items: [
    candidateItem('C1'), candidateItem('C2', 'pending', {task: 'agent-kimi', category: '博客'}),
    candidateItem('C3', 'accepted'), candidateItem('C4', 'dismissed'),
  ]});
  assert.equal(doc.getElementById('inbox-page').hidden, false);
  assert.equal(doc.getElementById('library').hidden, true);
  assert.equal(doc.querySelector('nav button[data-view="inbox"]').getAttribute('aria-pressed'), 'true');
  assert.equal(doc.getElementById('heading').textContent, '收件箱');
  assert.equal(doc.getElementById('schedule-box').open, false);
  assert.equal(doc.querySelectorAll('#inbox-list .candidate').length, 2);
  assert.ok([...doc.getElementById('inbox-task').children].some(o => o.value === 'agent-kimi'));
  assert.ok(calls.some(c => c.url.startsWith('/api/v1/inbox') && c.url.includes('status=pending')));
});

test('loads more pending items across pages using opaque cursors', async t => {
  const many = Array.from({length: 28}, (_, i) => candidateItem('Q' + i, 'pending'));
  const s2 = await setup(t, {items: many});
  assert.equal(s2.doc.querySelectorAll('#inbox-list .candidate').length, 20);
  assert.equal(s2.doc.getElementById('inbox-more').hidden, false);
  s2.doc.getElementById('inbox-more').click();
  await drain();
  assert.equal(s2.doc.querySelectorAll('#inbox-list .candidate').length, 28);
  assert.equal(s2.doc.getElementById('inbox-more').hidden, true);
  assert.ok(s2.calls.filter(c => c.url.startsWith('/api/v1/inbox')).every(c => c.url.includes('status=pending')));
});

test('one-tap dismiss removes card without whole-library PUT and restore works in dismissed filter', async t => {
  const {doc, calls} = await setup(t, {items: [candidateItem('A'), candidateItem('B')]});
  buttonByAction(doc, 'dismiss', 0).click();
  await drain();
  assert.equal(doc.querySelectorAll('#inbox-list .candidate').length, 1);
  assert.ok(!calls.some(c => c.method === 'PUT' && c.url === '/api/desk'));

  doc.querySelector('#inbox-filters button[data-state="dismissed"]').click();
  await drain();
  assert.equal(doc.querySelectorAll('#inbox-list .candidate').length, 1);
  assert.equal(doc.querySelector('#inbox-list .candidate').dataset.id, 'A');

  buttonByAction(doc, 'restore', 0).click();
  await drain();
  assert.equal(doc.querySelectorAll('#inbox-list .candidate').length, 0);
  assert.equal(doc.getElementById('inbox-empty').hidden, false);
});

test('review dialog supports 4 target kinds, question search filter and small decision payload', async t => {
  const q1 = {id: 'Q-1', kind: 'question', title: '梯度完整性', topic: '推理', body: 'b', url: '', starred: false, links: [], updatedAt: '2026-12-24T01:00:00Z'};
  const q2 = {id: 'Q-2', kind: 'question', title: '认知语言习得', topic: '语言', body: 'b', url: '', starred: false, links: [], updatedAt: '2026-12-24T01:00:00Z'};
  const {doc, calls, app} = await setup(t, {
    entries: [q1, q2],
    items: [candidateItem('BLOG1', 'pending', {category: '博客', title: '一篇工程博客', body: '摘要正文'})],
  });
  assert.equal(buttonByAction(doc, 'accept').textContent, '收录');
  buttonByAction(doc, 'accept').click();
  await drain();
  assert.equal(doc.getElementById('review').open, true);
  assert.equal(doc.getElementById('rv-kind').value, 'note');
  assert.equal(doc.getElementById('rv-title').value, '一篇工程博客');
  doc.getElementById('review-close').click();
  assert.equal(doc.getElementById('review').open, false, 'Review modal closes via X button');
  buttonByAction(doc, 'accept').click();
  await drain();

  doc.getElementById('rv-kind').value = 'idea';
  doc.getElementById('rv-title').value = '改造后的想法标题';
  doc.getElementById('rv-link-filter').value = '梯度';
  doc.getElementById('rv-link-filter').dispatchEvent(new (doc.defaultView.Event)('input'));

  const labels = [...doc.getElementById('rv-choices').querySelectorAll('label')];
  assert.equal(labels.filter(l => !l.hidden).length, 1);
  const box = labels[0].querySelector('input');
  box.checked = true;
  doc.getElementById('rv-choices').dispatchEvent(new (doc.defaultView.Event)('change'));

  doc.getElementById('review-form').dispatchEvent(new (doc.defaultView.Event)('submit', {cancelable: true}));
  await drain();

  assert.equal(doc.getElementById('review').open, false);
  const post = calls.find(c => c.method === 'POST' && c.url === '/api/v1/inbox/decisions');
  assert.ok(post);
  assert.equal(post.body.action, 'accept');
  assert.equal(post.body.kind, 'idea');
  assert.equal(post.body.title, '改造后的想法标题');
  assert.deepEqual(post.body.links, ['Q-1']);
  assert.equal('data' in post.body, false, 'Must not upload whole library index');
  assert.equal(app.getState().data.entries.some(e => e.id === 'BLOG1' && e.kind === 'idea' && e.links.includes('Q-1')), true);
});

test('library rows fetch full partial body before light star upsert, and modal has fixed foot/header DOM', async t => {
  const longBody = '字'.repeat(600);
  const p = {id: 'P-1', kind: 'paper', title: '长正文论文', topic: '推理', body: longBody, url: 'https://example.org/p', starred: false, links: [], updatedAt: '2026-12-24T01:00:00Z'};
  const {doc, calls} = await setup(t, {entries: [p], partial: ['P-1']});
  assert.ok(doc.querySelector('#detail .modal-top') && doc.querySelector('#detail .modal-scroll') && doc.querySelector('#detail .modal-foot'));

  const appNav = doc.querySelector('nav button[data-view="paper"]');
  appNav.click();
  assert.equal(doc.getElementById('library').hidden, false);
  assert.equal(doc.querySelectorAll('#rows .row').length, 1);
  doc.querySelector('#rows .open').click();
  await drain();

  assert.equal(doc.getElementById('detail').open, true);
  assert.equal(doc.getElementById('detail-body').textContent, longBody);
  doc.getElementById('detail-star').click();
  await drain();
  const put = calls.find(c => c.method === 'PUT' && c.url === '/api/v1/records');
  assert.ok(put);
  assert.deepEqual(Object.keys(put.body).sort(), ['entry', 'sha']);
  assert.equal(put.body.entry.body, longBody);
  assert.equal(put.body.entry.starred, true);
  doc.getElementById('detail-close').click();
  assert.equal(doc.getElementById('detail').open, false);

  // Deep link #item/<id>
  const deep = await setup(t, {entries: [p], partial: ['P-1']}, {hash: '#item/P-1'});
  assert.equal(deep.doc.getElementById('detail').open, true);
});

test('mobile coarse pointer editor does not autofocus title and link search keeps checked state', async t => {
  const q1 = {id: 'Q-1', kind: 'question', title: 'Alpha 问题', topic: '推理', body: 'b', url: '', starred: false, links: [], updatedAt: '2026-12-24T01:00:00Z'};
  const q2 = {id: 'Q-2', kind: 'question', title: 'Beta 问题', topic: '语言', body: 'b', url: '', starred: false, links: [], updatedAt: '2026-12-24T01:00:00Z'};
  const {doc, calls} = await setup(t, {entries: [q1, q2]}, {coarse: true});
  doc.getElementById('add').click();
  await drain();
  assert.equal(doc.getElementById('editor').open, true);
  assert.notEqual(doc.activeElement, doc.getElementById('title'));

  const firstBox = doc.querySelector('#choices label[data-qid="Q-1"] input');
  firstBox.checked = true;
  doc.getElementById('link-filter').value = 'Beta';
  doc.getElementById('link-filter').dispatchEvent(new (doc.defaultView.Event)('input'));
  assert.equal(firstBox.checked, true, 'Filtering must not lose checked state');

  doc.getElementById('kind').value = 'idea';
  doc.getElementById('title').value = '手机灵感';
  doc.getElementById('form').dispatchEvent(new (doc.defaultView.Event)('submit', {cancelable: true}));
  await drain();
  const put = calls.find(c => c.method === 'PUT' && c.url === '/api/v1/records');
  assert.ok(put);
  assert.equal(put.body.entry.kind, 'idea');
  assert.deepEqual(put.body.entry.links, ['Q-1']);
  assert.equal(doc.getElementById('editor').open, false);
});

test('409 conflict triggers one silent refresh-and-retry while preserving single intent', async t => {
  const {doc, calls} = await setup(t, {items: [candidateItem('R1')], conflictOnce: 1});
  buttonByAction(doc, 'dismiss', 0).click();
  await drain();
  const posts = calls.filter(c => c.method === 'POST' && c.url === '/api/v1/inbox/decisions');
  assert.equal(posts.length, 2, 'First stale POST plus exactly one retry');
  assert.notEqual(posts[0].body.sha, posts[1].body.sha);
  assert.equal(posts[1].body.action, 'dismiss');
  assert.equal(doc.getElementById('message').textContent, '已忽略');
  assert.equal(doc.querySelectorAll('#inbox-list .candidate').length, 0);
});

test('editor keeps draft and dialog open on failed save', async t => {
  const {doc} = await setup(t, {entries: []});
  doc.getElementById('add').click();
  doc.getElementById('title').value = '重要草稿';
  doc.getElementById('url').value = 'http://insecure.example.org';
  doc.getElementById('form').dispatchEvent(new (doc.defaultView.Event)('submit', {cancelable: true}));
  await drain();
  assert.equal(doc.getElementById('editor').open, true);
  assert.equal(doc.getElementById('title').value, '重要草稿');
  assert.ok(doc.getElementById('form-error').textContent.includes('https'));
});

test('token dialog creates token into readonly input and revokes with two-click confirmation', async t => {
  const {doc, calls} = await setup(t, {});
  doc.getElementById('tokens-open').click();
  await drain();
  assert.equal(doc.getElementById('tokens-dialog').open, true);

  doc.getElementById('token-label').value = '我的 iPhone';
  doc.getElementById('token-form').dispatchEvent(new (doc.defaultView.Event)('submit', {cancelable: true}));
  await drain();
  assert.equal(doc.getElementById('token-new').hidden, false);
  assert.ok(doc.getElementById('token-plain').value.length > 20);
  assert.equal(doc.querySelectorAll('#tokens-list .token-item').length, 1);

  const revokeBtn = doc.querySelector('#tokens-list button');
  revokeBtn.click();
  assert.equal(doc.querySelectorAll('#tokens-list .token-item').length, 1, 'First click only asks confirmation');
  assert.equal(calls.some(c => c.method === 'DELETE'), false);
  doc.querySelector('#tokens-list button').click();
  await drain();
  assert.equal(doc.querySelectorAll('#tokens-list .token-item').length, 0);
  assert.ok(calls.some(c => c.method === 'DELETE'));
});
