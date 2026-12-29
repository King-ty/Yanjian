import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  viewOf,
  indexText,
  searchIndexEntries,
  preview,
} from '../../lib/domain/records.ts';
import { buildRecordKeyIndex } from '../../lib/domain/dedup.ts';
import {
  buildLibraryIndex,
  openLibraryIndex,
  LibraryIndexError,
  PART_BYTES,
  partPath,
} from '../../lib/domain/library-index.ts';
import { validateFilters } from '../../lib/domain/record-query.ts';

const root = 'data/desk.json';
function fixture(n) {
  const entries = Array.from({ length: n }, (_, i) => ({
    id: 'id' + i,
    kind: i > 0 ? (i % 3 === 1 ? 'note' : 'paper') : 'question',
    title: '资料 ' + i,
    topic: i % 2 === 0 ? '机器学习' : '语言',
    url:
      i === 4
        ? 'https://doi.org/10.1234/Abc'
        : 'https://example.org/' + i + '?utm_source=test',
    starred: i % 5 === 0,
    updatedAt: '2026-12-' + String(1 + (i % 28)).padStart(2, '0') + 'T15:01:00Z',
    links: i ? ['id0'] : [],
    body:
      (i === n - 1 ? '独特检索词 𠮷 Äẞ K' : i % 7 ? '调研 🧠' : '') +
      '中文正文'.repeat(i % 5 === 1 ? 4 : 170) +
      '正文末尾',
  }));
  return viewOf({ version: 1, entries });
}
async function open(files, log = []) {
  return openLibraryIndex(files.get(root), async (path, limit) => {
    log.push(path);
    assert.match(path, /^data\/index\/[0-9a-f]{64}\.json$/);
    assert.equal(limit, PART_BYTES);
    return files.get(path) ?? null;
  });
}
test('both versions return stable pages and the same preview scope, including Unicode, dates and links', async () => {
  const view = fixture(4123);
  const files = await buildLibraryIndex(view);
  assert.ok(files.size > 5);
  for (const value of files.values()) assert.ok(Buffer.byteLength(value) <= PART_BYTES);
  assert.deepEqual(files, await buildLibraryIndex(view));
  const legacy = await open(new Map([[root, indexText(view)]]));
  const reader = await open(files);
  const json = JSON.parse(indexText(view));
  assert.deepEqual(
    await reader.sources(),
    view.data.entries.map(({ id, url }) => ({ id, url })),
  );
  assert.equal(
    buildRecordKeyIndex(await reader.sources()).get('doi:10.1234/abc'),
    'id4',
  );
  assert.equal(
    buildRecordKeyIndex(await legacy.sources()).get('url:https://example.org/20'),
    'id20',
  );
  for (const query of [
    '',
    '   语言  ',
    '中文正文',
    'äß',
    '𠮷',
    '🧠',
    '独特检索词',
    '资料 411',
    'id0',
    '正文末尾',
    'x.不存在',
    'k',
    '10.1234/a',
  ]) {
    for (const offset of [0, 9, 4110]) {
      const expected = searchIndexEntries(json, query, offset, 13);
      for (const index of [legacy, reader])
        assert.deepEqual(await index.search({ query, offset, limit: 13 }), expected);
    }
  }
  for (const index of [legacy, reader]) {
    const filters = {
      kind: 'paper',
      topic: '机器学习',
      starred: true,
      link: 'id0',
      from: '2026-12-10',
      to: '2026-12-26',
    };
    const expected = view.data.entries.filter(
      (e) =>
        e.kind === 'paper' &&
        e.topic === '机器学习' &&
        e.starred &&
        e.links.includes('id0') &&
        e.updatedAt.slice(0, 10) >= '2026-12-10' &&
        e.updatedAt.slice(0, 10) <= '2026-12-26',
    );
    const result = await index.search({ query: '', filters });
    assert.equal(result.total, expected.length);
    assert.deepEqual(
      result.items.map((e) => e.id),
      expected.slice(0, 10).map((e) => e.id),
    );
    const row = await index.lookup('id12');
    assert.equal(row.partial, true);
    assert.deepEqual(row.entry, preview(view.data.entries[12]));
    assert.equal(await index.lookup('missing'), null);
    assert.equal((await index.lookup('id1')).partial, false);
  }
});
test('wide scans bound preview concurrency and preserve rank across out-of-order completions', async () => {
  const view = fixture(3200);
  const files = await buildLibraryIndex(view);
  const paths = JSON.parse(files.get(root)).previews.map((ref) => partPath(ref.hash));
  assert.ok(paths.length > 4);
  const requests = [];
  let active = 0, peak = 0;
  const reader = await openLibraryIndex(files.get(root), async (path) => {
    assert.ok(paths.includes(path));
    requests.push(path);
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, path === paths.at(-1) ? 10 : 1));
    active--;
    return files.get(path);
  });
  const result = await reader.search({ query: '料', offset: 718, limit: 15 });
  assert.equal(result.total, 3200);
  assert.equal(result.next, 733);
  assert.deepEqual(result.items.map((r) => r.id),
    Array.from({ length: 15 }, (_, i) => 'id' + (718 + i)));
  assert.equal(peak, 4);
  assert.equal(active, 0);
  assert.deepEqual(requests.splice(0), [...paths].reverse());
  const page = await reader.search({ offset: 1, limit: 1 });
  assert.equal(page.items[0].id, 'id1');
  assert.deepEqual(requests.splice(0), [paths.at(-1)]);
  assert.equal((await reader.forQuestion('id0')).linked.length, 3199);
  assert.deepEqual(requests.splice(0), [...paths].reverse());
  files.delete(paths.at(-2));
  await assert.rejects(reader.search({ query: '料' }), LibraryIndexError);
});

test('lookups do not load all previews, small indexes stay readable by v1, and structured filters reject malformed values', async () => {
  const small = fixture(4);
  assert.deepEqual(await buildLibraryIndex(small), new Map([[root, indexText(small)]]));
  const files = await buildLibraryIndex(fixture(1800));
  const head = JSON.parse(files.get(root));
  const paths = (a) => a.map((ref) => partPath(ref.hash));
  const log = [];
  const reader = await open(files, log);
  await reader.sources();
  assert.deepEqual(log, paths(head.sources));
  log.length = 0;
  assert.equal((await reader.search({ query: '独特检索词' })).total, 1);
  assert.ok(log.some((p) => paths(head.terms).includes(p)));
  assert.ok(
    log.filter((p) => paths(head.previews).includes(p)).length < head.previews.length,
  );
  log.length = 0;
  assert.equal((await reader.search({ offset: 15 })).total, 1800);
  assert.equal(log.length, 1);
  assert.equal(await reader.lookup('no-match'), null);
  for (const bad of [
    { kind: 'any' },
    { topic: 1 },
    { starred: 1 },
    { link: 'a/b' },
    { from: '2026-02-30' },
    { from: '2026-01-02', to: '2026-01-01' },
    { to: 'today' },
    { typo: 1 },
  ])
    assert.throws(() => validateFilters(bad));
  await assert.rejects(reader.search({ limit: 0 }));
  await assert.rejects(reader.search({ offset: -1 }));
  await assert.rejects(reader.search({ query: 'a'.repeat(257) }));
});
test('corrupt manifest, unsupported version, path traversal, missing, oversized or replaced parts never become an empty result', async () => {
  const files = await buildLibraryIndex(fixture(600));
  const head = JSON.parse(files.get(root));
  for (const value of [
    null,
    '{',
    '{}',
    JSON.stringify({ ...head, version: 42 }),
    JSON.stringify({ ...head, count: 5 }),
    JSON.stringify({ ...head, previews: [] }),
    JSON.stringify({ ...head, sources: [{ ...head.sources[0], hash: '../secret' }] }),
  ]) {
    await assert.rejects(
      openLibraryIndex(value, () => assert.fail('no remote call')),
      LibraryIndexError,
    );
  }
  const bad = new Map(files);
  const reader = await open(bad);
  bad.delete(partPath(head.sources[0].hash));
  await assert.rejects(reader.sources(), LibraryIndexError);
  bad.set(partPath(head.previews.at(-1).hash), ' '.repeat(PART_BYTES + 1));
  await assert.rejects(reader.search({}), LibraryIndexError);
  for (const part of head.terms) bad.set(partPath(part.hash), '[]');
  await assert.rejects(reader.search({ query: 'none' }), LibraryIndexError);
});

test('byte budgets, sparse posting validation, root integrity, and append locality', async () => {
  const { parseManifest, loadPart } = await import('../../lib/domain/index-format.ts');
  const { decodePosting } = await import('../../lib/domain/postings.ts');
  const { sha256Hex } = await import('../../lib/utils/encoding.ts');
  const view = fixture(850);
  const a = await buildLibraryIndex(view);
  const m = await parseManifest(a.get(root));
  const extra = { ...view.data.entries[0], id: 'first', title: '最新标题' };
  const b = await buildLibraryIndex({
    data: { ...view.data, entries: [extra, ...view.data.entries] },
    partial: view.partial,
  });
  const after = await parseManifest(b.get(root));
  assert.deepEqual(m.previews.slice(0, -1), after.previews.slice(0, -1));
  assert.deepEqual((await (await open(b)).search({})).items[0].id, 'first');
  const reordered = {
    ...view.data,
    entries: view.data.entries.map((e) =>
      Object.fromEntries(Object.entries(e).reverse()),
    ),
  };
  assert.deepEqual(
    await buildLibraryIndex({ data: reordered, partial: view.partial }),
    a,
  );
  const bad = JSON.parse(a.get(root));
  bad.checksum = '0'.repeat(64);
  await assert.rejects(parseManifest(JSON.stringify(bad)), LibraryIndexError);
  const malformed = '{"version":1,"entries":[{}]}';
  await assert.rejects(
    openLibraryIndex(malformed, () => {}),
    LibraryIndexError,
  );
  for (const item of [[1, 1], [-1], [12], false, 'AQID'])
    assert.throws(() => decodePosting(item, 8));
  for (const text of ['{}', '[1,2]', '{']) {
    const ref = {
      hash: await sha256Hex(text),
      bytes: Buffer.byteLength(text),
      count: 1,
    };
    await assert.rejects(
      loadPart(ref, async () => text),
      LibraryIndexError,
    );
  }
  const altered = new Map(a);
  const path = partPath(m.previews[0].hash);
  altered.set(path, '!' + a.get(path).slice(1));
  await assert.rejects((await open(altered)).lookup('id849'), LibraryIndexError);
  await assert.rejects(
    buildLibraryIndex({ data: { ...view.data, dismissed: ['legacy'] }, partial: [] }),
    LibraryIndexError,
  );
});
