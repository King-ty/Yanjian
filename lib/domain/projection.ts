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

type FoldSummary = NonNullable<CandidateItem['folded']>[number];

function isFoldablePending(it: CandidateItem): boolean {
  return (
    it.status === 'pending' &&
    !it.about &&
    (it.dedupKey.startsWith('url:') || it.dedupKey.startsWith('doi:'))
  );
}

export function foldPendingDuplicates(items: CandidateItem[]): CandidateItem[] {
  const groups = new Map<string, FoldSummary[]>();
  for (const it of items) {
    if (!isFoldablePending(it)) continue;
    const list = groups.get(it.dedupKey) || [];
    list.push({
      id: it.id,
      source: it.source || it.task,
      date: it.date,
      task: it.task,
      title: it.title,
      body: it.body,
    });
    groups.set(it.dedupKey, list);
  }
  const emitted = new Set<string>();
  const out: CandidateItem[] = [];
  for (const it of items) {
    const g = groups.get(it.dedupKey);
    if (!isFoldablePending(it) || !g) {
      out.push(it);
      continue;
    }
    if (emitted.has(it.dedupKey)) continue;
    emitted.add(it.dedupKey);
    out.push(g.length > 1 ? { ...it, folded: g } : it);
  }
  return out;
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
  const rawItems: CandidateItem[] = [];
  for (const path of paths) {
    const report = state.reports[path];
    const ids = await reportCandidateIds(report, path, state.aliases);
    if (!ids) continue;
    const row = toCandidateItems(report, ids, sets);
    for (const it of row) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      rawItems.push(it);
    }
  }

  const items = foldPendingDuplicates(rawItems);
  const counts = { pending: 0, accepted: 0, dismissed: 0, total: items.length };
  for (const it of items) {
    if (it.status === 'pending') counts.pending++;
    else if (it.status === 'accepted') counts.accepted++;
    else counts.dismissed++;
  }

  return { items, records, counts };
}
