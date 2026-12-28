import { reviewSets } from './review.ts';
import { collectSources, foldRecommendations, reviewKey } from './projection.ts';
import { deriveFeedbackLedger, type WorkspaceState } from './workspace.ts';
import { calendarDay, dayOffset } from './inbox-groups.ts';
import { reasonParts } from './feedback.ts';
import type { CandidateItem } from './types.ts';

interface Counts {
  total: number;
  accepted: number;
  dismissed: number;
  pending: number;
}

export interface PaperStats extends Counts {
  paperDeliveries: number;
  paperTotal: number;
  paperReviewed: number;
  decidedAcceptRate: number | null;
}
export interface SourceStatRow extends PaperStats {
  source: string;
  aboutCount: number;
  exclusive: number;
  shared: number;
  repeats: number;
  repeatRate: number | null;
  trend: Array<PaperStats & { date: string }>;
}

export interface ReviewStats {
  days: number | null;
  startDate: string;
  endDate: string;
  overview: Counts & {
    paperTotal: number;
    paperReviewed: number;
    paperAccepted: number;
    decidedAcceptRate: number | null;
    aboutTotal: number;
    aboutAccepted: number;
    aboutPending: number;
  };
  bySource: SourceStatRow[];
  reasons: Array<{ tag: string; count: number }>;
  latency: {
    sameDay: number;
    within1Day: number;
    days2to3: number;
    over3Days: number;
    totalMeasured: number;
  };
  positive: { starredRecords: number; questionRecords: number };
}

type Outcome = CandidateItem['status'];
function tally() {
  return { total: 0, deliveries: 0, papers: new Map<string, Outcome>() };
}
type Tally = ReturnType<typeof tally>;
function add(value: Tally, key: string, status: Outcome, paper: boolean) {
  value.total++;
  if (!paper) return;
  value.deliveries++;
  value.papers.set(key, status);
}
function paperStats(value: Tally): PaperStats {
  const counts = { accepted: 0, dismissed: 0, pending: 0 };
  for (const status of value.papers.values()) counts[status]++;
  const paperReviewed = counts.accepted + counts.dismissed;
  return {
    total: value.total,
    ...counts,
    paperTotal: value.papers.size,
    paperDeliveries: value.deliveries,
    paperReviewed,
    decidedAcceptRate: paperReviewed ? counts.accepted / paperReviewed : null,
  };
}

type Source = { all: Tally; periods: Map<string, Tally>; about: number };
function sourceRows(sources: Map<string, Source>, names: Map<string, Set<string>>) {
  const rows: SourceStatRow[] = [];
  for (const [source, { all, periods, about }] of sources) {
    let exclusive = 0;
    for (const key of all.papers.keys()) if (names.get(key)?.size === 1) exclusive++;
    const repeats = all.deliveries - all.papers.size;
    rows.push({
      source,
      ...paperStats(all),
      aboutCount: about,
      exclusive,
      shared: all.papers.size - exclusive,
      repeats,
      repeatRate: all.deliveries ? repeats / all.deliveries : null,
      trend: [...periods]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, period]) => ({ date, ...paperStats(period) })),
    });
  }
  return rows.sort(
    (a, b) =>
      b.total - a.total || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0),
  );
}

// Dates select deliveries. Effective outcomes always come from the complete
// review groups, even if a later sibling is outside the selected window.
export async function computeReviewStats(
  state: WorkspaceState,
  days: number | null = 14,
  now: Date = new Date(),
): Promise<ReviewStats> {
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 36500))
    throw new Error('Invalid stats window days');
  const endDate = calendarDay(now);
  const startDate = days === null ? '' : dayOffset(endDate, 1 - days);
  const records = Object.values(state.records);
  const sets = reviewSets(records, state.decisions, await deriveFeedbackLedger(state));
  const deliveries = await collectSources(state, sets, true);
  const outcomes = new Map(
    foldRecommendations(deliveries, state.decisions).map((item) => [
      reviewKey(item),
      item,
    ]),
  );
  const sources = new Map<string, Source>();
  const names = new Map<string, Set<string>>();
  const papers = tally();
  const people = new Map<string, { item: CandidateItem; first: string; at: string }>();
  for (const row of deliveries) {
    if (startDate && (row.date < startDate || row.date > endDate)) continue;
    const key = reviewKey(row),
      item = outcomes.get(key)!;
    const group = people.get(key) ?? { item, first: row.date, at: '' };
    if (row.date < group.first) group.first = row.date;
    const at = state.decisions[row.id]?.at;
    if (at && at > group.at) group.at = at;
    people.set(key, group);

    const name = row.source || row.task;
    const source = sources.get(name) ?? {
      all: tally(),
      periods: new Map<string, Tally>(),
      about: 0,
    };
    const date = days === null ? row.date.slice(0, 7) : row.date;
    const period = source.periods.get(date) ?? tally();
    const paper = !row.about && row.category === '论文';
    if (row.about) source.about++;
    if (paper) {
      const authors = names.get(key) ?? new Set<string>();
      authors.add(name);
      names.set(key, authors);
    }
    add(papers, key, item.status, paper);
    add(source.all, key, item.status, paper);
    add(period, key, item.status, paper);
    source.periods.set(date, period);
    sources.set(name, source);
  }

  const p = paperStats(papers);
  const overview = {
    total: people.size,
    accepted: 0,
    dismissed: 0,
    pending: 0,
    paperTotal: p.paperTotal,
    paperReviewed: p.paperReviewed,
    paperAccepted: p.accepted,
    decidedAcceptRate: p.decidedAcceptRate,
    aboutTotal: 0,
    aboutAccepted: 0,
    aboutPending: 0,
  };
  const reasonMap = new Map<string, number>();
  const latency = {
    sameDay: 0,
    within1Day: 0,
    days2to3: 0,
    over3Days: 0,
    totalMeasured: 0,
  };
  for (const { item, first, at } of people.values()) {
    overview[item.status]++;
    if (item.about) {
      overview.aboutTotal++;
      if (item.status === 'accepted') overview.aboutAccepted++;
      else if (item.status === 'pending') overview.aboutPending++;
    }
    if (item.status !== 'dismissed') continue;
    const parts = reasonParts(item.reason);
    for (const tag of parts.length ? parts : ['未填理由'])
      reasonMap.set(tag, (reasonMap.get(tag) || 0) + 1);
    if (!at) continue;
    const diffDays =
      (Date.parse(calendarDay(new Date(at))) - Date.parse(first)) / 86_400_000;
    latency.totalMeasured++;
    if (diffDays <= 0) latency.sameDay++;
    else if (diffDays === 1) latency.within1Day++;
    else if (diffDays <= 3) latency.days2to3++;
    else latency.over3Days++;
  }
  return {
    days,
    startDate,
    endDate,
    overview,
    bySource: sourceRows(sources, names),
    reasons: [...reasonMap]
      .map(([tag, count]) => ({ tag, count }))
      .sort(
        (a, b) => b.count - a.count || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0),
      ),
    latency,
    positive: {
      starredRecords: records.filter((r) => r.starred).length,
      questionRecords: records.filter((r) => r.kind === 'question').length,
    },
  };
}
