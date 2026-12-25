import { reportPath } from './reports.ts';
import { reportCandidateIds, statusSets, toCandidateItems } from './candidates.ts';
import { deriveFeedbackLedger, type WorkspaceState } from './workspace.ts';
import type { CandidateItem, RecordEntry } from './types.ts';

export interface ProjectedFeed {
  items: CandidateItem[];
  records: RecordEntry[];
  counts: {
    pending: number;
    accepted: number;
    dismissed: number;
    total: number;
  };
}

export async function projectFeed(state: WorkspaceState): Promise<ProjectedFeed> {
  const records = Object.values(state.records).sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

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
    const ids = await reportCandidateIds(report, path, state.aliases);
    if (!ids) continue;
    const row = toCandidateItems(report, ids, sets);
    for (const it of row) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      items.push(it);
    }
  }

  const counts = { pending: 0, accepted: 0, dismissed: 0, total: items.length };
  for (const it of items) {
    if (it.status === 'pending') counts.pending++;
    else if (it.status === 'accepted') counts.accepted++;
    else counts.dismissed++;
  }

  return { items, records, counts };
}
