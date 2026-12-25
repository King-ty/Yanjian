import test from 'node:test';
import assert from 'node:assert/strict';

import {
  findExistingZoteroItem,
  pushRecordToZotero,
} from '../../lib/external-push.ts';

// Simulates real Zotero server behavior verified on Zotero 10 local API:
// default qmode (titleCreatorYear) only searches title/creator/year, so DOI,
// URL and extra markers are invisible unless qmode=everything is passed.
function makeZoteroLikeFetch(items) {
  const calls = { posts: [], urls: [] };
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    calls.urls.push(url);
    if (u.pathname.endsWith('/items') && init.method === 'POST') {
      const arr = JSON.parse(init.body);
      calls.posts.push(arr);
      const successful = {};
      arr.forEach((entry, i) => {
        const key = 'NEWKEY' + String(i).padStart(2, '0');
        items.push({ key, version: 1, data: { ...entry } });
        successful[String(i)] = { key };
      });
      return new Response(JSON.stringify({ successful }), { status: 200 });
    }
    if (u.pathname.endsWith('/items') && (!init.method || init.method === 'GET')) {
      const q = u.searchParams.get('q') || '';
      const qmode = u.searchParams.get('qmode') || 'titleCreatorYear';
      const limit = Number(u.searchParams.get('limit') || 25);
      const lower = q.toLowerCase();
      const matched = items.filter((it) => {
        const d = it.data || {};
        if (qmode !== 'everything') {
          return String(d.title || '').toLowerCase().includes(lower);
        }
        return (
          String(d.title || '').toLowerCase().includes(lower) ||
          String(d.DOI || '').toLowerCase().includes(lower) ||
          String(d.url || '').toLowerCase().includes(lower) ||
          String(d.extra || '').toLowerCase().includes(lower)
        );
      }).slice(0, limit);
      return new Response(JSON.stringify(matched), { status: 200 });
    }
    return new Response('[]', { status: 200 });
  };
  return { fetchImpl, calls };
}

const baseRecord = {
  id: 'RD1', kind: 'paper', title: 'Real Dedup Paper', topic: 'Agents',
  url: 'https://doi.org/10.1234/realdup', starred: false,
  updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'Body',
};

test('Zotero searches request qmode=everything and find existing items by DOI without duplicating', async () => {
  const existingKey = 'EXIST001';
  const items = [{
    key: existingKey, version: 3,
    data: { itemType: 'journalArticle', title: 'Different User Title', DOI: '10.1234/realdup', url: 'https://doi.org/10.1234/realdup' },
  }];
  const { fetchImpl, calls } = makeZoteroLikeFetch(items);

  const found = await findExistingZoteroItem(fetchImpl, '12345', 'k'.repeat(20), baseRecord.url, '');
  assert.ok(found && found.key === existingKey, 'findExistingZoteroItem finds DOI item under everything qmode');

  const pushed = await pushRecordToZotero({
    fetchImpl, userId: '12345', apiKey: 'k'.repeat(20), record: baseRecord, writeToken: 'token-new-1',
  });
  assert.deepEqual(pushed, { key: existingKey, status: 'linked' });
  assert.equal(calls.posts.length, 0, 'must not POST a duplicate item when DOI matches');
  for (const u of calls.urls.filter((x) => x.includes('/items?q='))) {
    const sp = new URL(u).searchParams;
    assert.equal(sp.get('qmode'), 'everything');
    assert.equal(sp.get('limit'), '25');
  }
});

test('Non-DOI Yanjian-ID marker dedup finds extra field under everything qmode', async () => {
  const noteRecord = {
    ...baseRecord, id: 'RNOTE9', kind: 'note', url: '', title: 'Changed local note title',
  };
  const items = [{
    key: 'NOTEPUSH', version: 1,
    data: { itemType: 'webpage', title: 'Original note title', extra: 'Yanjian-ID: RNOTE9' },
  }];
  const { fetchImpl, calls } = makeZoteroLikeFetch(items);
  const res = await pushRecordToZotero({
    fetchImpl, userId: '12345', apiKey: 'k'.repeat(20), record: noteRecord, writeToken: 'token-note-1',
  });
  assert.deepEqual(res, { key: 'NOTEPUSH', status: 'linked' });
  assert.equal(calls.posts.length, 0);
});

test('Client-side exact match filter rejects unrelated fuzzy hits returned by everything search', async () => {
  const items = [{
    key: 'WRONGKEY', version: 1,
    data: { itemType: 'journalArticle', title: 'Unrelated Paper', DOI: '10.1234/other-doi', url: 'https://doi.org/10.1234/other-doi' },
  }];
  // Mock always returns the fuzzy item for q queries to prove client-side filter rejects it.
  const fetchImpl = async (url, init = {}) => {
    if (init.method === 'POST') {
      return new Response(JSON.stringify({ successful: { 0: { key: 'CREATED2' } } }), { status: 200 });
    }
    return new Response(JSON.stringify(items), { status: 200 });
  };
  const res = await pushRecordToZotero({
    fetchImpl, userId: '12345', apiKey: 'k'.repeat(20), record: baseRecord, writeToken: 'token-safe-1',
  });
  assert.deepEqual(res, { key: 'CREATED2', status: 'created' }, 'must not link to a different DOI returned by broad search');
});
