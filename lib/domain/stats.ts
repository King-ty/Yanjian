import { reportPath } from './reports.ts';
import { reportCandidateIds, toCandidateItems, statusSets } from './candidates.ts';
import { deriveFeedbackLedger, type WorkspaceState } from './workspace.ts';
import type { CandidateItem } from './types.ts';

export interface SourceStatRow {
  source: string;
  total: number;
  accepted: number;
  dismissed: number;
  pending: number;
  decidedAcceptRate: number | null;
  aboutCount: number;
}

export interface ReviewStats {
  days: number | null;
  startDate: string;
  endDate: string;
  overview: {
    total: number;
    accepted: number;
    dismissed: number;
    pending: number;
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
  positive: {
    starredRecords: number;
    questionRecords: number;
  };
}

const DAY_MS = 86_400_000;
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function acceptRate(accepted: number, dismissed: number): number | null {
  const decided = accepted + dismissed;
  return decided > 0 ? accepted / decided : null;
}

// Pure local statistics over synced workspace entities (no network, no LLM).
// Window filters candidates by report.date; statuses are dedup-aware so duplicate
// re-submissions settle with their canonical source instead of inflating human work.
export async function computeReviewStats(
  state: WorkspaceState,
  days: number | null = 14,
  now: Date = new Date(),
): Promise<ReviewStats> {
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 36500)) {
    throw new Error('Invalid stats window days');
  }
  const endDate = isoDay(now.getTime());
  const startDate =
    days === null
      ? ''
      : isoDay(Date.parse(endDate + 'T00:00:00.000Z') - (days - 1) * DAY_MS);
  const inWindow = (date: string): boolean =>
    !startDate || (date >= startDate && date <= endDate);

  const records = Object.values(state.records);
  const dismissedIds = Object.entries(state.decisions)
    .filter(([, d]) => d.status === 'dismissed')
    .map(([cid]) => cid);
  const ledger = await deriveFeedbackLedger(state);
  const sets = statusSets({ entries: records, dismissed: dismissedIds }, ledger);

  const paths = Object.keys(state.reports)
    .filter((p) => reportPath.test(p))
    .sort()
    .reverse();
  const seen = new Set<string>();
  const items: CandidateItem[] = [];
  for (const path of paths) {
    const report = state.reports[path];
    if (!inWindow(report.date)) continue;
    const ids = await reportCandidateIds(report, path, state.aliases);
    if (!ids) continue;
    for (const it of toCandidateItems(report, ids, sets)) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      items.push(it);
    }
  }

  const overview = {
    total: items.length,
    accepted: 0,
    dismissed: 0,
    pending: 0,
    decidedAcceptRate: null as number | null,
    aboutTotal: 0,
    aboutAccepted: 0,
    aboutPending: 0,
  };
  const sourceMap = new Map<string, SourceStatRow>();
  const reasonMap = new Map<string, number>();
  const latency = {
    sameDay: 0,
    within1Day: 0,
    days2to3: 0,
    over3Days: 0,
    totalMeasured: 0,
  };

  for (const it of items) {
    if (it.status === 'accepted') overview.accepted++;
    else if (it.status === 'dismissed') overview.dismissed++;
    else overview.pending++;

    if (it.about) {
      overview.aboutTotal++;
      if (it.status === 'accepted') overview.aboutAccepted++;
      else if (it.status === 'pending') overview.aboutPending++;
    }

    const label = it.source || it.task;
    let row = sourceMap.get(label);
    if (!row) {
      row = {
        source: label,
        total: 0,
        accepted: 0,
        dismissed: 0,
        pending: 0,
        decidedAcceptRate: null,
        aboutCount: 0,
      };
      sourceMap.set(label, row);
    }
    row.total++;
    if (it.status === 'accepted') row.accepted++;
    else if (it.status === 'dismissed') row.dismissed++;
    else row.pending++;
    if (it.about) row.aboutCount++;

    if (it.status === 'dismissed') {
      const tags = [
        ...new Set(
          it.reason
            .split(/[、,，]/)
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ];
      for (const tag of tags.length ? tags : ['未填理由']) {
        reasonMap.set(tag, (reasonMap.get(tag) || 0) + 1);
      }
    }

    const d = state.decisions[it.id];
    if (d && d.status === 'dismissed') {
      const diffDays = Math.round(
        (Date.parse(d.at.slice(0, 10) + 'T00:00:00.000Z') -
          Date.parse(it.date + 'T00:00:00.000Z')) /
          DAY_MS,
      );
      latency.totalMeasured++;
      if (diffDays <= 0) latency.sameDay++;
      else if (diffDays === 1) latency.within1Day++;
      else if (diffDays <= 3) latency.days2to3++;
      else latency.over3Days++;
    }
  }

  overview.decidedAcceptRate = acceptRate(overview.accepted, overview.dismissed);
  const bySource = [...sourceMap.values()]
    .sort(
      (a, b) =>
        b.total - a.total || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0),
    )
    .map((r) => ({
      ...r,
      decidedAcceptRate: acceptRate(r.accepted, r.dismissed),
    }));
  const reasons = [...reasonMap.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

  return {
    days,
    startDate,
    endDate,
    overview,
    bySource,
    reasons,
    latency,
    positive: {
      starredRecords: records.filter((r) => r.starred).length,
      questionRecords: records.filter((r) => r.kind === 'question').length,
    },
  };
}
