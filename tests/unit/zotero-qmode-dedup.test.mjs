import test from 'node:test';
import assert from 'node:assert/strict';

import {
  findExistingZoteroItem,
  pushRecordToZotero,
} from '../../lib/external-push.ts';

// Simulates real Zotero Web API (`api.zotero.org`) q semantics verified against official docs:
// q searches titles (and creators), NOT DOI, extra, or URL fields even with qmode=everything.
function makeWebApiZoteroFetch(items) {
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
      const q = (u.searchParams.get('q') || '').toLowerCase();
      const limit = Number(u.searchParams.get('limit') || 25);
      const matched = items.filter((it) => {
        const d = it.data || {};
        return String(d.title || '').toLowerCase().includes(q);
      }).slice(0, limit);
      return new Response(JSON.stringify(matched), { status: 200 });
    }
    return new Response('[]', { status: 200 });
  };
  return { fetchImpl, calls };
}

const baseRecord = {
  id: 'RD1', kind: 'paper', title: 'Real Dedup Paper on Agents', topic: 'Agents',
  url: 'https://doi.org/10.1234/realdup', starred: false,
  updatedAt: '2026-12-25T00:00:00.000Z', links: [], body: 'Body',
};

test('Cloud-style q recalls by title then exact DOI match links without duplicating', async () => {
  const existingKey = 'EXIST001';
  const items = [{
    key: existingKey, version: 3,
    data: { itemType: 'journalArticle', title: 'Real Dedup Paper on Agents (user renamed suffix)', DOI: '10.1234/realdup', url: 'https://publisher.example/other-page' },
  }];
  const { fetchImpl, calls } = makeWebApiZoteroFetch(items);

  const found = await findExistingZoteroItem(fetchImpl, '12345', 'k'.repeat(20), baseRecord.url, baseRecord.title);
  assert.ok(found && found.key === existingKey, 'findExistingZoteroItem finds DOI item via title recall');

  const pushed = await pushRecordToZotero({
    fetchImpl, userId: '12345', apiKey: 'k'.repeat(20), record: baseRecord, writeToken: 'token-new-1',
  });
  assert.deepEqual(pushed, { key: existingKey, status: 'linked' });
  assert.equal(calls.posts.length, 0, 'must not POST a duplicate item when exact DOI matches');
  assert.ok(calls.urls.filter((u) => u.includes('/items?q=')).every((u) => u.includes(encodeURIComponent('Real Dedup Paper'))));
});

test('Exact URL client-side match links external item without Yanjian-ID marker', async () => {
  const items = [{
    key: 'WEBITEM1', version: 1,
    data: { itemType: 'webpage', title: 'External Saved Page', url: 'https://example.com/same-page' },
  }];
  const { fetchImpl, calls } = makeWebApiZoteroFetch(items);
  const res = await pushRecordToZotero({
    fetchImpl, userId: '12345', apiKey: 'k'.repeat(20),
    record: { ...baseRecord, id: 'RW1', kind: 'note', title: 'External Saved Page', url: 'https://example.com/same-page' },
    writeToken: 'token-url-1',
  });
  assert.deepEqual(res, { key: 'WEBITEM1', status: 'linked' });
  assert.equal(calls.posts.length, 0);
});

test('Non-DOI Yanjian-ID extra marker dedup still links via title recall', async () => {
  const items = [{
    key: 'NOTEPUSH', version: 1,
    data: { itemType: 'webpage', title: 'Original Note Prefix Title', extra: 'Yanjian-ID: RNOTE9' },
  }];
  const { fetchImpl, calls } = makeWebApiZoteroFetch(items);
  const res = await pushRecordToZotero({
    fetchImpl, userId: '12345', apiKey: 'k'.repeat(20),
    record: { ...baseRecord, id: 'RNOTE9', kind: 'note', url: '', title: 'Original Note Prefix Title v2' },
    writeToken: 'token-note-1',
  });
  assert.deepEqual(res, { key: 'NOTEPUSH', status: 'linked' });
  assert.equal(calls.posts.length, 0);
});

test('Client-side strict filter NEVER links a different DOI/URL item returned by title recall', async () => {
  const items = [{
    key: 'SAMETITLE', version: 1,
    data: { itemType: 'journalArticle', title: 'Real Dedup Paper on Agents', DOI: '10.9999/different', url: 'https://doi.org/10.9999/different', extra: '' },
  }];
  const { fetchImpl, calls } = makeWebApiZoteroFetch(items);
  const res = await pushRecordToZotero({
    fetchImpl, userId: '12345', apiKey: 'k'.repeat(20), record: baseRecord, writeToken: 'token-safe-1',
  });
  assert.deepEqual(res, { key: 'NEWKEY00', status: 'created' }, 'same title with different DOI/URL must NOT be linked');
  assert.equal(calls.posts.length, 1);
});
