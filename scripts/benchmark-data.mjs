import assert from 'node:assert/strict';
import {
  formatRecord,
  indexText,
  recordPath,
  stateText,
  viewOf,
} from '../lib/domain/records.ts';
import { candidateId } from '../lib/domain/reports.ts';
import { canonicalKeyFor } from '../lib/domain/dedup.ts';

export const SAMPLE_VERSION = 2;
export async function makeDataset(recordCount, reportCount) {
  const kinds = ['question', 'paper', 'note', 'idea'];
  const rid = (n) => 'R' + String(n).padStart(6, '0');
  const entries = Array.from({ length: recordCount }, (_, i) => {
    const id = rid(i),
      kind = kinds[i % 4];
    return {
      id,
      kind,
      title: 'Benchmark record ' + id + ' ' + kind,
      topic: 'Topic' + (i % 20),
      url: 'https://example.com/' + kind + '/' + i,
      starred: i % 20 === 0,
      updatedAt: '2026-12-24T00:00:00.000Z',
      links: kind === 'question' ? [] : [rid(i - (i % 4))],
      body:
        i % 50 === 2
          ? '中文研究笔记，比较多来源证据与样本差异。'.repeat(128)
          : ('Research notes body ' + id + '. ').repeat(25),
    };
  });
  const desk = { version: 1, entries, dismissed: [] };
  const files = {
    ...Object.fromEntries(entries.map((r) => [recordPath(r), formatRecord(r)])),
    'data/desk.json': indexText(viewOf(desk)),
    'data/state.json': stateText(desk),
    'data/aliases.json': '{}\n',
    'interests.md': '# Benchmark interests\n',
  };
  let firstReply = '';
  for (let i = 0; i < reportCount; i++) {
    const task = 'agent-b' + (i % 8);
    const date = new Date(Date.UTC(2026, 11, 1) - Math.ceil(i / 8) * 86400000)
      .toISOString()
      .slice(0, 10);
    const items = Array.from({ length: 8 }, (_, j) => ({
      title: 'Cand ' + i + '-' + j,
      category: '论文',
      topic: 'Agents',
      url:
        j === 1
          ? 'https://doi.org/10.1234/sample-' + Math.floor(i / 3)
          : 'https://example.com/doc/' + i + '/' + j,
      body: '摘要 ' + i + '-' + j,
      ...(j === 0 && i <= 1 ? { about: i === 0 ? rid(0) : firstReply } : {}),
    }));
    const report = { date, task, items };
    if (i === 0) firstReply = await candidateId(report, items[0]);
    files['inbox/' + date + '-' + task + '.json'] = JSON.stringify(report);
  }
  return files;
}

export async function verifySample(state, recordCount, reportCount) {
  const records = Object.values(state.records),
    reports = Object.values(state.reports);
  const links = records.flatMap((r) => r.links);
  const months = new Set(reports.map((r) => r.date.slice(0, 7))).size;
  const longNotes = records.filter(
    (r) => r.body.length > 1024 && /[一-龥]/u.test(r.body),
  ).length;
  const sources = new Map(),
    parents = new Map();
  let candidates = 0;
  for (const r of reports)
    for (const it of r.items) {
      candidates++;
      if (it.about) {
        parents.set(await candidateId(r, it), it.about);
        continue;
      }
      const { key, strong } = canonicalKeyFor(it);
      if (!strong) continue;
      if (!sources.has(key)) sources.set(key, new Set());
      sources.get(key).add(r.task);
    }
  const duplicateSources = Math.max(0, ...[...sources.values()].map((s) => s.size));
  const depth = [...parents.values()].some(
    (id) => state.records[parents.get(id)]?.kind === 'question',
  )
    ? 2
    : 0;
  assert.equal(records.length, recordCount);
  assert.equal(reports.length, reportCount);
  assert.equal(candidates, reportCount * 8);
  assert.ok(
    links.length > 0 && links.every((id) => state.records[id]?.kind === 'question'),
    'invalid benchmark links',
  );
  assert.ok(
    months >= 2 && longNotes && duplicateSources >= 2 && depth >= 2,
    'benchmark sample lost diversity',
  );
  return {
    version: SAMPLE_VERSION,
    records: recordCount,
    reports: reportCount,
    candidates,
    links: links.length,
    months,
    longNotes,
    duplicateSources,
    depth,
  };
}
