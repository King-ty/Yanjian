import test from 'node:test';
import assert from 'node:assert/strict';
import {
  indexQuestionRelations,
  newestFirst,
  traceReplies,
} from '../../lib/domain/question-relations.ts';

const record = (id, kind = 'note', links = ['Q']) => ({
  id,
  kind,
  links,
  title: 'A shared keyword',
  updatedAt: '2026-01-01',
});
const comment = (id, about) => ({
  id,
  about,
  title: 'A shared keyword',
  source: 'alpha',
  status: 'pending',
  date: '2026-01-04',
});

test('only explicit reverse links and replies are related, no matches by words or outgoing links', () => {
  const records = [
    record('Q', 'question', ['Else']),
    record('Else', 'question', []),
    record('I', 'idea', ['Q', 'Q']),
    record('P', 'paper'),
    record('N'),
    record('Unrelated', 'paper', ['Else']),
  ];
  const replies = [
    comment('B', 'A'),
    comment('X', 'missing'),
    comment('A', 'Q'),
    comment('C', 'B'),
    comment('A', 'Q'),
    comment('Z', 'P'),
    comment('Y', 'Else'),
    { id: 'K' },
  ];
  const read = indexQuestionRelations(records, replies);
  const { linked, discussion } = read('Q');
  assert.deepEqual(
    linked.map((r) => r.id),
    ['I', 'N', 'P'],
  );
  assert.deepEqual(
    discussion.map((r) => [r.id, r.depth, r.about]),
    [
      ['A', 1, 'Q'],
      ['Z', 1, 'P'],
      ['B', 2, 'A'],
      ['C', 3, 'B'],
    ],
  );
  assert.equal(discussion[2].parentTitle, 'A shared keyword');
  assert.equal(discussion[0].item.source, 'alpha');
  assert.equal(read('Else').discussion[0].id, 'Y');
  assert.deepEqual(read('missing'), { linked: [], discussion: [] });
  assert.deepEqual(read('P'), { linked: [], discussion: [] });
});

test('visited ids break cycles, report dangling parents of explicitly linked records, never leak unrelated branches', () => {
  const records = [
    record('Q', 'question', []),
    record('Formal'),
    record('Lost'),
    record('Self'),
  ];
  const items = [
    comment('Formal', 'Loop'),
    comment('Loop', 'Formal'),
    comment('Self', 'Self'),
    comment('Lost', 'Gone'),
    comment('D', 'Dangling'),
    comment('XX', 'YY'),
    comment('YY', 'XX'),
  ];
  const { discussion } = indexQuestionRelations(records, items)('Q');
  assert.equal(discussion.length, 4);
  assert.equal(discussion.filter((row) => row.cycle).length, 3);
  assert.equal(discussion.find((row) => row.id === 'Lost').missing, true);
  assert.equal(discussion.find((row) => row.id === 'Lost').parentTitle, '');
  assert.equal(new Set(discussion.map((row) => row.id)).size, 4);
});

test('the iterative walk keeps exact depth over long chains including formerly accepted replies', () => {
  const items = Array.from({ length: 15000 }, (_, i) =>
    comment('C' + i, i === 0 ? 'Q' : 'C' + (i - 1)),
  );
  const out = traceReplies('Q', new Set(['C4']), items);
  assert.equal(out.length, 15000);
  assert.equal(out.at(-1).depth, 15000);
  assert.equal(out[4].id, 'C4');
  assert.ok(out.every((e) => !e.cycle && !e.missing));
});

test('keep the same ordering across pages when records share a timestamp', () => {
  const earlier = record('Z');
  const later = { ...record('A'), updatedAt: '2026-01-02' };
  const tie = { ...later, id: 'B' };
  assert.equal(newestFirst(later, later), 0);
  assert.equal(newestFirst(later, tie), -1);
  assert.equal(newestFirst(tie, later), 1);
  assert.equal(newestFirst(earlier, later), 1);
  assert.equal(newestFirst(later, earlier), -1);
  assert.deepEqual([earlier, tie, later].sort(newestFirst), [later, tie, earlier]);
});
