import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDay, dayOffset, inboxGroups } from '../../lib/domain/inbox-groups.ts';

const date = '2027-01-02';
const sample = (day, status = 'pending', extra = {}) => ({
  id: day,
  date: day,
  source: 'A',
  status,
  ...extra,
});

test('inbox partitions use calendar days across New Year, leap days, midnight and clock skew', () => {
  assert.equal(calendarDay(new Date(2026, 11, 31, 23, 59, 59)), '2026-12-31');
  assert.equal(calendarDay(new Date(2027, 0, 1, 0, 0, 0)), '2027-01-01');
  assert.equal(dayOffset('2024-03-01', -1), '2024-02-29');
  assert.equal(dayOffset('2026-03-09', -1), '2026-03-08');
  const rows = [
    '2026-12-26',
    '2026-12-27',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
    '2027-01-03',
  ].map((d) => sample(d));
  const { groups, selected, total } = inboxGroups(rows, date);
  assert.equal(total, rows.length);
  assert.equal(selected, 'today');
  assert.deepEqual(
    groups.map((g) => g.rows.map((r) => r.date)),
    [
      ['2027-01-03', '2027-01-02'],
      ['2027-01-01'],
      ['2026-12-31', '2026-12-27'],
      ['2026-12-26'],
    ],
  );
  assert.equal(groups[0].future, true);
  assert.equal(inboxGroups(rows, '2027-01-04').selected, 'yesterday');
  assert.equal(inboxGroups(rows, '2027-02-01').selected, 'earlier');
  assert.equal(inboxGroups([], date).selected, undefined);
});

test('choose the most recent pending group or the newest nonempty reviewed group', () => {
  const reviewed = [sample(date, 'dismissed'), sample('2027-01-01', 'accepted')];
  assert.equal(inboxGroups(reviewed, date).selected, 'today');
  assert.equal(
    inboxGroups([...reviewed, sample('2026-12-28')], date).selected,
    'recent',
  );
  assert.equal(inboxGroups(reviewed, date, { to: '2027-01-01' }).selected, 'yesterday');
  assert.equal(
    inboxGroups(reviewed, date, { from: '2027-01-01', to: '2026-12-31' }).total,
    0,
  );
});

test('a cross-day match uses the latest qualifying delivery once, retaining the canonical review target', () => {
  const item = sample(date, 'dismissed', {
    folded: [
      { date, source: 'A' },
      { date: '2026-12-26', source: 'B' },
      { date: '2026-12-29', source: 'B' },
    ],
  });
  const rows = [item];
  assert.equal(inboxGroups(rows, date).total, 1);
  const result = inboxGroups(rows, date, { source: 'B' });
  assert.equal(result.selected, 'recent');
  assert.equal(result.total, 1);
  assert.equal(result.groups[2].rows[0].item, item);
  assert.equal(result.groups[2].rows[0].date, '2026-12-29');
  assert.equal(inboxGroups(rows, date, { source: 'B', from: date }).total, 0);
  assert.equal(
    inboxGroups(rows, date, { from: '2026-12-26', to: '2026-12-26' }).selected,
    'earlier',
  );
  assert.equal(inboxGroups(rows, date, { source: 'A', to: '2026-12-26' }).total, 0);
  assert.equal(item.date, date);
});
