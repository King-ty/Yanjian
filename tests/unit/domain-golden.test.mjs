import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import * as R from '../../lib/domain/records.ts';
import * as Rep from '../../lib/domain/reports.ts';
import * as S from '../../lib/domain/submissions.ts';
import * as C from '../../lib/domain/candidates.ts';

// Golden contract tests: hard-coded expectations independent of src/ wrappers.
// Protects format stability when refactoring domain modules.

const record = {
  id: 'Q1',
  kind: 'question',
  title: '研究问题',
  topic: 'LLM',
  url: 'https://example.com/a',
  starred: true,
  updatedAt: '2026-12-25T10:00:00.000Z',
  links: ['Q2'],
  body: '正文内容',
};

test('golden Markdown serialization and strict frontmatter parsing', () => {
  const expected =
    '---\n' +
    'id: "Q1"\n' +
    'kind: "question"\n' +
    'title: "研究问题"\n' +
    'topic: "LLM"\n' +
    'url: "https://example.com/a"\n' +
    'starred: true\n' +
    'updatedAt: "2026-12-25T10:00:00.000Z"\n' +
    'links: ["Q2"]\n' +
    '---\n正文内容';
  assert.equal(R.formatRecord(record), expected);
  assert.deepEqual(R.parseRecord(expected), record);
  assert.equal(R.recordPath(record), 'records/question/Q1.md');

  // Adding an unknown key (like deletedAt) to frontmatter must FAIL so legacy never silently drops it.
  assert.throws(
    () => R.parseRecord(expected.replace('id: "Q1"', 'id: "Q1"\ndeletedAt: "2026-12-25T11:00:00Z"')),
    /Unknown or duplicate key/,
  );

  // validDesk must require links to point to existing question records.
  assert.equal(R.validDesk({ version: 1, entries: [record] }), false, 'link to missing question Q2 rejected');
  const q2 = { ...record, id: 'Q2', links: [] };
  assert.equal(R.validDesk({ version: 1, entries: [record, q2] }), true);
});

test('golden candidateId SHA-256 tuple (byte-identical with and without about)', async () => {
  const item = { category: '论文', url: 'https://example.com/p', title: '标题', topic: '主题', body: '摘要' };
  const report = { date: '2026-12-25', task: 'daily' };

  // Independent hash computation via node:crypto on exact legacy tuple.
  const legacyTuple = JSON.stringify(['2026-12-25', 'daily', '论文', 'https://example.com/p', '标题', '主题', '摘要']);
  const expectedSuffix = createHash('sha256').update(legacyTuple, 'utf8').digest('hex').slice(0, 16);
  const idNoAbout = await Rep.candidateId(report, item);
  assert.equal(idNoAbout, `AUTO-2026-12-25-daily-${expectedSuffix}`);

  const withAbout = await Rep.candidateId(report, { ...item, about: 'Q1' });
  assert.notEqual(withAbout, idNoAbout, 'about participates in hash only when present');
  assert.match(idNoAbout, Rep.marker);
});

test('golden submission normalization: batch source comes from base task slug, never batch suffix', () => {
  const built = S.buildSubmission({
    date: '2026-12-25',
    task: 'agent-kimi',
    batch: 'am',
    items: [{ title: 'T', category: '论文', url: 'https://example.com/1', topic: 'X', body: 'B' }],
  });
  assert.equal(built.path, 'inbox/2026-12-25-agent-kimi-am.json');
  assert.equal(built.report.task, 'agent-kimi-am');
  assert.equal(built.report.source, 'kimi', 'source defaults to base agent slug without batch suffix');

  const forced = S.buildSubmission(
    { date: '2026-12-25', task: 'agent-kimi', batch: 'pm', source: 'spoof', items: built.report.items },
    { forcedSource: 'real-bot' },
  );
  assert.equal(forced.report.source, 'real-bot');

  assert.throws(
    () => S.buildSubmission({ date: '2026-12-25', task: 'daily', items: built.report.items }),
    (e) => e instanceof S.SubmitError && e.status === 400,
  );
});

test('golden stateText / indexText format and cursor encoding round-trip', () => {
  const desk = { version: 1, entries: [record], dismissed: ['AUTO-2026-12-25-daily-0123456789abcdef'] };
  assert.equal(
    R.stateText(desk),
    '{"version":1,"dismissed":["AUTO-2026-12-25-daily-0123456789abcdef"],"order":["Q1"]}\n',
  );
  // Without dismissed key stateText must omit it (keeps legacy desk/state invariants aligned).
  assert.equal(R.stateText({ version: 1, entries: [record] }), '{"version":1,"order":["Q1"]}\n');

  const cur = C.encodeCursor({ p: 'inbox/2026-12-25-daily.json', o: 3 });
  assert.match(cur, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(C.decodeCursor(cur), { p: 'inbox/2026-12-25-daily.json', o: 3 });
  assert.equal(C.decodeCursor('!!!invalid'), null);
});
