// Reproducible, generated records only. The full-text tail must stay outside the preview.
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { viewOf, indexText, searchIndexEntries } from '../lib/domain/records.ts';
import { buildRecordKeyIndex } from '../lib/domain/dedup.ts';
import {
  buildLibraryIndex,
  openLibraryIndex,
  PART_BYTES,
} from '../lib/domain/library-index.ts';

for (const count of [1500, 3000, 10000]) {
  const entries = Array.from({ length: count }, (_, n) => ({
    id: 'p' + n,
    kind: n ? 'paper' : 'question',
    title: '检索样例 ' + n,
    topic: n % 3 ? '研究' : '资料',
    starred: n % 5 === 0,
    updatedAt: '2026-11-' + String(1 + (n % 28)).padStart(2, '0') + 'T03:24:55Z',
    url:
      n === count - 1
        ? 'https://doi.org/10.1234/Sample'
        : 'https://example.com/v/' + n + '?utm_source=test',
    links: n && n % 3 ? ['p0'] : [],
    body:
      (n === count - 1 ? '锚点匹配 ' + n : '') +
      Array.from(
        { length: 32 },
        (_, j) =>
          '实验组' +
          (n + j) +
          '对照参数' +
          (n % 347) +
          '。验证结论适用范围，记录局限。',
      ).join('') +
      '全文尾注',
  }));
  const view = viewOf({ version: 1, entries });
  assert.equal(view.partial.length, count);
  const legacy = indexText(view);
  const start = performance.now();
  const files = await buildLibraryIndex(view);
  const buildMs = Math.round(performance.now() - start);
  const sizes = [...files.values()].map((s) => Buffer.byteLength(s));
  assert.ok(Math.max(...sizes) <= PART_BYTES);
  const raw = files.get('data/desk.json');
  let reads = 0,
    bytes = 0;
  const reader = await openLibraryIndex(raw, async (path) => {
    const part = files.get(path);
    reads++;
    bytes += Buffer.byteLength(part);
    return part;
  });
  assert.equal(
    buildRecordKeyIndex(await reader.sources()).get('doi:10.1234/sample'),
    'p' + (count - 1),
  );
  const sourceBytes = bytes;
  const metrics = [];
  for (const [query, offset] of [
    ['锚点匹配', 0],
    ['实验组', count - 11],
    ['全文尾注', 0],
    ['', count - 15],
    ['研究', 67],
    ['结', 11],
  ]) {
    reads = 0;
    bytes = 0;
    const tick = performance.now();
    const actual = await reader.search({ query, offset, limit: 19 });
    const ms = +(performance.now() - tick).toFixed(2);
    assert.deepEqual(
      actual,
      searchIndexEntries({ ...view.data, partial: view.partial }, query, offset, 19),
    );
    if (query === '锚点匹配') assert.equal(actual.total, 1);
    if (query === '全文尾注') assert.equal(actual.total, 0);
    if (!query) assert.ok(reads <= 2);
    metrics.push({ query, ms, reads, bytes, hits: actual.total });
  }
  const clients = process.argv.includes('--clients')
    ? await (
        await import('./benchmark-library-clients.mjs')
      ).checkClients(entries, files)
    : undefined;
  const publication = process.argv.includes('--publish')
    ? await (await import('./benchmark-index-publication.mjs')).publishSample(entries)
    : undefined;
  console.log(
    JSON.stringify({
      publication,
      clients,
      count,
      buildMs,
      legacyBytes: Buffer.byteLength(legacy),
      headerBytes: Buffer.byteLength(raw),
      sourceBytes,
      parts: files.size - 1,
      maxBytes: Math.max(...sizes),
      totalBytes: sizes.reduce((a, b) => a + b, 0),
      rss: process.memoryUsage().rss,
      metrics,
    }),
  );
}
