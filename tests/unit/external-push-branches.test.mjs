import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validZoteroApiKey,
  listZoteroCollections,
  findExistingZoteroItem,
  buildZoteroItemPayload,
  pushRecordToZotero,
  pushRecordToObsidian,
  ExternalPushError,
} from '../../lib/external-push.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { formatRecord, indexText, viewOf, stateText } from '../../lib/domain/records.ts';
import { obsidianMarkdownFor } from '../../lib/domain/integrations.ts';

const KEY = 'ABCDEFG1234567890ABCDEFG'; // 23 chars no space
const rec = (over = {}) => ({
  id: 'ZP1',
  kind: 'paper',
  title: 'Paper Title',
  topic: 'AI',
  url: 'https://doi.org/10.1234/AbC.99',
  starred: false,
  updatedAt: '2026-12-25T00:00:00.000Z',
  links: [],
  body: 'Abstract text',
  ...over,
});
const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('validZoteroApiKey and listZoteroCollections validation and format filtering', async () => {
  assert.equal(validZoteroApiKey('short'), false);
  assert.equal(validZoteroApiKey('x'.repeat(129)), false);
  assert.equal(validZoteroApiKey('has space inside key'), false);
  assert.equal(validZoteroApiKey(KEY), true);

  for (const [u, k] of [['abc', KEY], ['0', KEY], ['', KEY], ['123', 'short']]) {
    await assert.rejects(listZoteroCollections(async () => json(200, []), u, k), (e) => e instanceof ExternalPushError && e.status === 400);
  }

  const cols = await listZoteroCollections(
    async (url, init) => {
      assert.ok(url.includes('/users/123/collections'));
      assert.equal(init.headers['Zotero-API-Key'], KEY);
      assert.equal(init.headers['Zotero-Write-Token'], undefined);
      return json(200, [
        { key: 'COLL0001', data: { name: 'Main' } },
        { key: 'badkey', data: { name: 'Invalid' } },
        { key: 'COLL0002', data: { name: 'n'.repeat(150) } },
        { data: {} },
      ]);
    },
    '123',
    KEY,
  );
  assert.equal(cols.length, 2);
  assert.equal(cols[0].name, 'Main');
  assert.equal(cols[1].name.length, 120);

  await assert.rejects(listZoteroCollections(async () => json(200, { nope: 1 }), '123', KEY), /返回格式异常/);
});

test('listZoteroCollections paginates with total-results header and without header', async () => {
  const makeCols = (from, count) =>
    Array.from({ length: count }, (_, i) => ({
      key: 'C' + String(from + i + 1).padStart(7, '0'),
      data: { name: 'Col ' + (from + i + 1) },
    }));

  const all151 = makeCols(0, 151);
  const seenStarts = [];
  const cols = await listZoteroCollections(
    async (url) => {
      const u = new URL(url);
      const start = Number(u.searchParams.get('start') || '0');
      seenStarts.push(start);
      const page = all151.slice(start, start + Number(u.searchParams.get('limit')));
      return json(200, page, { 'total-results': String(all151.length) });
    },
    '123',
    KEY,
  );
  assert.equal(cols.length, 151);
  assert.deepEqual(seenStarts, [0, 100]);
  assert.equal(cols[100].name, 'Col 101');

  const startsNoHeader = [];
  const colsNoHeader = await listZoteroCollections(
    async (url) => {
      const u = new URL(url);
      const start = Number(u.searchParams.get('start') || '0');
      startsNoHeader.push(start);
      const all = makeCols(0, 200);
      return json(200, all.slice(start, start + 100));
    },
    '123',
    KEY,
  );
  assert.equal(colsNoHeader.length, 200);
  assert.deepEqual(startsNoHeader, [0, 100, 200]);

  let callsEmptyPage = 0;
  await listZoteroCollections(
    async () => {
      callsEmptyPage++;
      return json(200, callsEmptyPage === 1 ? makeCols(0, 100) : [], { 'total-results': '250' });
    },
    '123',
    KEY,
  );
  assert.equal(callsEmptyPage, 2);
});

test('zFetch error mapping covers network, auth, 404, conflict, backoff variants and generic status', async () => {
  const cases = [
    [() => { throw new TypeError('offline'); }, (e) => e.status === 502 && /无法连接 Zotero/.test(e.message)],
    [() => json(401, {}), (e) => e.status === 401 && /无效或权限不足/.test(e.message)],
    [() => json(403, {}), (e) => e.status === 401],
    [() => json(404, {}), (e) => e.status === 404],
    [() => json(409, {}), (e) => e.status === 409 && /版本冲突/.test(e.message)],
    [() => json(412, {}), (e) => e.status === 409],
    [() => json(429, {}, { Backoff: 'abc' }), (e) => e.status === 429 && e.retryAt > Date.now() + 25000],
    [() => json(429, {}, { 'Retry-After': '5' }), (e) => e.status === 429 && e.retryAt <= Date.now() + 5100],
    [() => json(429, {}), (e) => e.status === 429 && e.retryAt > Date.now() + 25000],
    [() => json(503, {}, { Backoff: '2' }), (e) => e.status === 429 && e.retryAt > Date.now() + 1500],
    [() => json(503, {}), (e) => e.status === 503 && /Zotero 返回错误 \(503\)/.test(e.message)],
  ];
  for (const [fn, check] of cases) {
    await assert.rejects(listZoteroCollections(async () => fn(), '123', KEY), (e) => e instanceof ExternalPushError && check(e));
  }
});

test('findExistingZoteroItem match rules and fallback branches', async () => {
  assert.equal(await findExistingZoteroItem(async () => { throw new Error('must not call'); }, 'bad', KEY, 'https://x'), null);
  assert.equal(await findExistingZoteroItem(async () => { throw new Error('must not call'); }, '123', 'short', 'https://x'), null);
  // Empty url and empty title -> q empty -> null without fetch.
  assert.equal(await findExistingZoteroItem(async () => { throw new Error('must not call'); }, '123', KEY, '', ''), null);

  let requested = '';
  const fetchDoi = async (url) => {
    requested = url;
    return json(200, [
      { data: { title: 'No key row', DOI: '10.1234/abc.99' } },
      { key: 'DOIKEY11', data: { title: 'Found DOI', DOI: '10.1234/ABC.99' } },
    ]);
  };
  const m = await findExistingZoteroItem(fetchDoi, '123', KEY, 'https://doi.org/10.1234/AbC.99');
  assert.equal(m.key, 'DOIKEY11');
  assert.ok(decodeURIComponent(requested).includes('10.1234/abc.99'));

  // Match by exact URL when DOI doesn't match, missing data.title falls back to input title.
  const byUrl = await findExistingZoteroItem(
    async () => json(200, [{ key: 'URLKEY11', data: { url: 'https://example.com/a' } }]),
    '123',
    KEY,
    'https://example.com/a',
    'Fallback Title',
  );
  assert.deepEqual(byUrl, { key: 'URLKEY11', title: 'Fallback Title' });

  // Title query when url empty.
  const byTitle = await findExistingZoteroItem(
    async (url) => {
      assert.ok(decodeURIComponent(url).includes('My Search Title'));
      return json(200, [{ key: 'TITLEKEY', data: { title: 'My Search Title' } }]);
    },
    '123',
    KEY,
    '',
    'My Search Title',
  );
  assert.equal(byTitle.key, 'TITLEKEY');

  // Non-array response -> null, no match -> null, network error -> null.
  assert.equal(await findExistingZoteroItem(async () => json(200, {}), '123', KEY, 'https://example.com/z'), null);
  assert.equal(await findExistingZoteroItem(async () => json(200, [{ key: 'K1234567', data: {} }]), '123', KEY, 'https://example.com/z'), null);
  assert.equal(await findExistingZoteroItem(async () => { throw new Error('net'); }, '123', KEY, 'https://example.com/z'), null);
});

test('buildZoteroItemPayload kinds and collectionKey branch', () => {
  const doiPaper = buildZoteroItemPayload(rec(), 'COLL0001');
  assert.equal(doiPaper.itemType, 'journalArticle');
  assert.equal(doiPaper.DOI, '10.1234/abc.99');
  assert.deepEqual(doiPaper.collections, ['COLL0001']);

  const arxiv = buildZoteroItemPayload(rec({ url: 'https://arxiv.org/abs/2501.00001' }));
  assert.equal(arxiv.itemType, 'preprint');
  assert.equal(arxiv.DOI, undefined);

  const plainPaper = buildZoteroItemPayload(rec({ url: 'https://example.com/p', id: 'P2' }));
  assert.equal(plainPaper.itemType, 'journalArticle');

  const note = buildZoteroItemPayload(rec({ kind: 'note', url: '' }), 'bad');
  assert.equal(note.itemType, 'webpage');
  assert.equal(note.url, '');
  assert.equal(note.collections, undefined);
});

test('pushRecordToZotero existingKey update, pre-check dedup, search failure and location key fallback', async () => {
  await assert.rejects(
    pushRecordToZotero({ fetchImpl: async () => json(200, {}), userId: '0', apiKey: KEY, record: rec(), writeToken: 't' }),
    (e) => e.status === 400,
  );

  // 1) existingKey update path with numeric item.version and collectionKey.
  const calls = [];
  const upd = await pushRecordToZotero({
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body });
      if (init.method === 'GET') return json(200, { key: 'EXIST001', version: 7, data: { itemType: 'journalArticle', tags: ['keep'], collections:['KEEP0001'], relations:{related:'preserved'} } });
      return new Response(null, { status: 204 });
    },
    userId: '123', apiKey: KEY, collectionKey: 'COLL0002', existingKey: 'EXIST001', record: rec(),
    writeToken: 'a-b-c-d-e-f-g-h-i-j-k-l-m-n-o-p!@#',
  });
  assert.deepEqual(upd, { key: 'EXIST001', status: 'updated' });
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.headers['If-Unmodified-Since-Version'], '7');
  assert.equal(put.headers['Zotero-Write-Token'].length, 32);
  assert.match(put.headers['Zotero-Write-Token'], /^[A-Za-z0-9]{32}$/);
  const merged = JSON.parse(put.body);
  assert.deepEqual(merged.tags, ['keep']);
  assert.deepEqual(merged.collections, ['KEEP0001','COLL0002']);
  assert.deepEqual(merged.relations,{related:'preserved'});

  // 2) existingKey with version fallback to existingVersion and 0; missing item.key falls through.
  for (const [item, existingVersion, expectedVer] of [
    [{ key: 'EXIST001', data: {} }, 42, '42'],
    [{ key: 'EXIST001', data: {} }, undefined, '0'],
  ]) {
    let seenVer = '';
    await pushRecordToZotero({
      fetchImpl: async (url, init) => {
        if (init.method === 'GET' && url.endsWith('/items/EXIST001?format=json')) return json(200, item);
        if (init.method === 'PUT') { seenVer = init.headers['If-Unmodified-Since-Version']; return new Response(null, { status: 204 }); }
        throw new Error('unexpected ' + init.method);
      },
      userId: '123', apiKey: KEY, collectionKey: '', existingKey: 'EXIST001', existingVersion, record: rec(), writeToken: 'w',
    });
    assert.equal(seenVer, expectedVer);
  }
  // Fallback when item.key missing in GET response -> pre-check -> POST.
  {
    let posted = false;
    const r = await pushRecordToZotero({
      fetchImpl: async (url, init) => {
        if (init.method === 'GET') return json(200, {});
        if (url.includes('/items?q=')) return json(200, { not: 'array' });
        if (init.method === 'POST') { posted = true; return json(200, { successful: { 0: { key: 'NEWKEY12' } } }); }
      },
      userId: '123', apiKey: KEY, existingKey: 'GONEKEY1', record: rec(), writeToken: 'w',
    });
    assert.equal(posted, true);
    assert.deepEqual(r, { key: 'NEWKEY12', status: 'created' });
  }

  // 3) Pre-check linked via extra Yanjian-ID marker (non-DOI url).
  {
    const r = await pushRecordToZotero({
      fetchImpl: async (url, init) => {
        assert.ok(init.method === undefined || init.method === 'GET', 'never POST when linked');
        return json(200, [{ key: 'LINKED01', data: { extra: 'some note\nYanjian-ID: ZP1' } }]);
      },
      userId: '123', apiKey: KEY, record: rec({ url: 'https://example.com/no-doi' }), writeToken: 'w',
    });
    assert.deepEqual(r, { key: 'LINKED01', status: 'linked' });
  }

  // 4) Pre-check search throws -> still creates; key from location header.
  {
    let sawLocationPost = false;
    const r = await pushRecordToZotero({
      fetchImpl: async (url, init) => {
        if (init.method === 'POST') {
          sawLocationPost = true;
          return json(201, {}, { location: 'https://api.zotero.org/users/123/items/LOCKEY99' });
        }
        return json(500, {});
      },
      userId: '123', apiKey: KEY, record: rec(), writeToken: 'w',
    });
    assert.equal(sawLocationPost, true);
    assert.deepEqual(r, { key: 'LOCKEY99', status: 'created' });
  }

  // 5) Invalid/missing key in creation response -> throws descriptive error.
  await assert.rejects(
    pushRecordToZotero({
      fetchImpl: async (url, init) => (init.method === 'POST' ? json(200, { successful: { 0: { key: 'bad' } } }) : json(200, [])),
      userId: '123', apiKey: KEY, record: rec(), writeToken: 'w',
    }),
    /未返回条目 Key/,
  );
});

function vaultFixture() {
  const r = rec({ kind: 'note', title: 'Obsidian Note', url: 'https://example.com/obs' });
  return {
    r,
    files: {
      'records/note/ZP1.md': formatRecord(r),
      'data/desk.json': indexText(viewOf({ version: 1, entries: [r], dismissed: [] })),
      'data/state.json': stateText({ version: 1, entries: [r], dismissed: [] }),
    },
  };
}

const obCfg = { repo: 'o/vault', repoId: '123456', branch: 'main', dir: 'Research', vault: 'My Vault' };

test('pushRecordToObsidian safety gates, lookup errors, unchanged/updated, CAS retry and exhaustion', async () => {
  const { r, files } = vaultFixture();
  const mkFake = (metaPatch = {}) => {
    const fake = createFakeGitHub({ ownerRepo: 'o/vault', repoId: 123456, initialFiles: files });
    const baseFetch = fake.fetch;
    fake.fetch = async (url, init = {}) => {
      const u = new URL(url);
      if (metaPatch && Object.keys(metaPatch).length && u.pathname === '/repos/o/vault' && (init.method || 'GET') === 'GET') {
        const res = await baseFetch(url, init);
        const meta = await res.json();
        return json(200, { ...meta, ...metaPatch });
      }
      return baseFetch(url, init);
    };
    return fake;
  };

  for (const patch of [{ private: false }, { archived: true }, { full_name: 'o/other' }, { id: 777777 }]) {
    const f = mkFake(patch);
    await assert.rejects(
      pushRecordToObsidian({ fetchImpl: f.fetch, config: obCfg, vaultToken: 'tok', record: r, questionTitles: {} }),
      (e) => e instanceof ExternalPushError && e.status === 403,
    );
  }

  // lookupPath 500 error.
  {
    const f = mkFake();
    const orig = f.fetch;
    const wrapped = async (url, init) => {
      if (url.includes('/contents/') && (init?.method || 'GET') === 'GET') return json(500, {});
      return orig(url, init);
    };
    await assert.rejects(
      pushRecordToObsidian({ fetchImpl: wrapped, config: obCfg, vaultToken: 'tok', record: r, questionTitles: {} }),
      (e) => e.status === 500 && /读取 Obsidian vault 文件失败/.test(e.message),
    );
  }

  // TOCTOU foreign overwrite guard: first lookup says absent, second lookup returns foreign content.
  {
    const f = mkFake();
    let contentGetCount = 0;
    const wrapped = async (url, init) => {
      if (url.includes('/contents/') && (init?.method || 'GET') === 'GET') {
        contentGetCount++;
        if (contentGetCount === 1) return new Response('missing', { status: 404 });
        return new Response('---\nowner: human\n---\nPrivate human note', { status: 200 });
      }
      return f.fetch(url, init);
    };
    await assert.rejects(
      pushRecordToObsidian({ fetchImpl: wrapped, config: obCfg, vaultToken: 'tok', record: r, questionTitles: {} }),
      (e) => e.status === 409 && /不属于研笺记录/.test(e.message),
    );
  }

  // created -> unchanged -> updated lifecycle + wikilinks via questionTitles.
  {
    const f = mkFake();
    const rLinked = { ...r, links: ['Q9'] };
    const qTitles = { Q9: 'Research Question Nine' };
    const first = await pushRecordToObsidian({ fetchImpl: f.fetch, config: obCfg, vaultToken: 'tok', record: rLinked, questionTitles: qTitles });
    assert.equal(first.status, 'created');
    assert.ok(first.path.startsWith('Research/'));
    assert.ok(first.deepLink.startsWith('obsidian://open?vault=My%20Vault&file='));

    const second = await pushRecordToObsidian({ fetchImpl: f.fetch, config: obCfg, vaultToken: 'tok', record: rLinked, questionTitles: qTitles });
    assert.equal(second.status, 'unchanged');
    assert.equal(second.path, first.path);

    const third = await pushRecordToObsidian({
      fetchImpl: f.fetch, config: obCfg, vaultToken: 'tok', record: { ...rLinked, body: 'Changed body' }, questionTitles: qTitles,
    });
    assert.equal(third.status, 'updated');
    assert.ok(f.readFileAtHead(third.path).includes('Changed body'));

    // Verify expected Markdown helper consistency.
    const expected = obsidianMarkdownFor({ ...rLinked, body: 'Changed body' }, qTitles);
    assert.equal(f.readFileAtHead(third.path).replace(/^---\nyanjian_export_sha256: "[a-f0-9]{64}"\n/,'---\n'), expected);
    await f.externalCommit({[third.path]:expected});
    const legacy = await pushRecordToObsidian({fetchImpl:f.fetch, config:obCfg,vaultToken:'tok',record:{...rLinked, body:'Changed body'},questionTitles:qTitles});
    assert.equal(legacy.status, 'unchanged');
    assert.equal(f.readFileAtHead(third.path), expected);
  }

  // CAS HeadMovedError retry succeeds on attempt 2 via beforeCommitMutation external commit.
  {
    const f = mkFake();
    f.hooks.beforeCommitMutation = async () => {
      await f.externalCommit({ 'Research/unrelated.md': 'other note' }, 'concurrent vault edit');
    };
    const res = await pushRecordToObsidian({ fetchImpl: f.fetch, config: obCfg, vaultToken: 'tok', record: r, questionTitles: {} });
    assert.equal(res.status, 'created');
    assert.ok(f.readFileAtHead('Research/unrelated.md'));
  }

  // Non-HeadMovedError during commit -> wrapped ExternalPushError.
  {
    const f = mkFake();
    const wrapped = async (url, init = {}) => {
      if (url.includes('/graphql')) {
        return json(200, { data: { createCommitOnBranch: null }, errors: [{ message: 'Forbidden branch rule', type: 'FORBIDDEN' }] });
      }
      return f.fetch(url, init);
    };
    await assert.rejects(
      pushRecordToObsidian({ fetchImpl: wrapped, config: obCfg, vaultToken: 'tok', record: r, questionTitles: {} }),
      (e) => e instanceof ExternalPushError && /Forbidden branch rule/.test(e.message),
    );
  }

  // 3 consecutive STALE_OBJECT -> exhausts loop -> line 366 busy error.
  {
    const f = mkFake();
    const wrapped = async (url, init = {}) => {
      if (url.includes('/graphql')) {
        return json(200, { data: { createCommitOnBranch: null }, errors: [{ message: 'Expected branch to point elsewhere', type: 'STALE_OBJECT' }] });
      }
      return f.fetch(url, init);
    };
    await assert.rejects(
      pushRecordToObsidian({ fetchImpl: wrapped, config: obCfg, vaultToken: 'tok', record: r, questionTitles: {} }),
      (e) => e instanceof ExternalPushError && /并发更新频繁/.test(e.message),
    );
  }
});

test('pushing to an edited vault must not overwrite annotations, even after a concurrent change',async()=>{
 const {r,files}=vaultFixture();
 for(const variant of ['body','header','legacy','malformed','concurrent','unrelated']){
  const f=createFakeGitHub({ownerRepo:'o/vault',repoId:123456,initialFiles:files});
  const push=(record=r)=>pushRecordToObsidian({fetchImpl:f.fetch,config:obCfg,vaultToken:'tok',record,questionTitles:{}});
  const first=await push();
  const text=f.readFileAtHead(first.path);
  const annotation='Annotated in the desktop editor';
  const edited=variant==='header'?text.replace('title: ', 'tags_from_user: yes\ntitle: '):
    variant==='legacy'?obsidianMarkdownFor(r,{})+'\n'+annotation:
    variant==='malformed'?text.replace('yanjian_export_sha256: ', 'removed: '):
    variant==='unrelated'?'example from a different note\nyanjian_id: '+r.id+'\n'+annotation:
    text+'\n'+annotation;
  const edit=async()=>f.externalCommit({[first.path]:edited});
  const changed={...r,body:'Changed at the source'};
  if(variant==='concurrent')f.hooks.beforeCommitMutation=edit;
  else {
   await edit();
   await assert.rejects(push(),e=>e.status===409);
  }
  await assert.rejects(push(changed),e=>e.status===409);
  assert.equal(f.readFileAtHead(first.path),edited);
 }
});
