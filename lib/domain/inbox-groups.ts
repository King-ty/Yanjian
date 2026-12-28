import type { CandidateItem } from './types.ts';

// Reports carry a calendar date, with no time zone attached. Locate the
// reader's current date locally, then do date arithmetic on calendar days.
export function calendarDay(time: Date) {
  return [
    time.getFullYear(),
    String(time.getMonth() + 1).padStart(2, '0'),
    String(time.getDate()).padStart(2, '0'),
  ].join('-');
}
export function dayOffset(date: string, delta: number) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export type InboxPeriod = 'today' | 'yesterday' | 'recent' | 'earlier';
export type InboxGroup = {
  key: InboxPeriod;
  rows: { item: CandidateItem; date: string; source: string }[];
  future: boolean;
};
type Range = { from?: string; to?: string; source?: string };

export function inboxGroups(
  items: readonly CandidateItem[],
  today: string,
  { from, to, source }: Range = {},
) {
  const yesterday = dayOffset(today, -1),
    start = dayOffset(today, -6);
  const keys: InboxPeriod[] = ['today', 'yesterday', 'recent', 'earlier'];
  const groups: InboxGroup[] = keys.map((key) => ({ key, rows: [], future: false }));
  let total = 0;
  for (const item of items) {
    let date = '',
      matched = '';
    for (const delivery of item.folded?.length ? item.folded : [item]) {
      const name = delivery.source || delivery.task;
      if (
        (source && source !== name) ||
        (from && delivery.date < from) ||
        (to && delivery.date > to)
      )
        continue;
      if (delivery.date > date) {
        date = delivery.date;
        matched = name;
      }
    }
    if (!date) continue;
    // Some sources stamp tomorrow's date ahead of the reader's midnight.
    // Retain them in the latest group and make the extended label explicit.
    const group =
      groups[date >= today ? 0 : date === yesterday ? 1 : date >= start ? 2 : 3];
    if (date > today) group.future = true;
    group.rows.push({ item, date, source: matched });
    total++;
  }
  for (const group of groups)
    group.rows.sort((a, b) => (a.date > b.date ? -1 : a.date < b.date ? 1 : 0));
  const selected = (
    groups.find((g) => g.rows.some((r) => r.item.status === 'pending')) ??
    groups.find((g) => g.rows.length)
  )?.key;
  return { groups, selected, total };
}
