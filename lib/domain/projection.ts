import { workspaceReportPaths } from './report-files.ts';
import { reportCandidateIds, statusSets, toCandidateItems } from './candidates.ts';
import { reviewSets } from './review.ts';
import { deriveFeedbackLedger, type WorkspaceState } from './workspace.ts';
import type { CandidateItem, RecordEntry, StatusSets } from './types.ts';

export interface ProjectedFeed {
  items: CandidateItem[];
  records: RecordEntry[];
  counts: { pending: number; accepted: number; dismissed: number; total: number };
}

export function reviewKey(
  it: Pick<CandidateItem, 'about' | 'id' | 'dedupKey'>,
): string {
  return !it.about && (it.dedupKey.startsWith('url:') || it.dedupKey.startsWith('doi:'))
    ? it.dedupKey
    : 'item:' + it.id;
}

export function foldRecommendations(
  items: CandidateItem[],
  decisions: WorkspaceState['decisions'] = {},
): CandidateItem[] {
  const groups = new Map<string, CandidateItem[]>();
  for (const it of items) {
    const key = reviewKey(it);
    const g = groups.get(key);
    if (g) g.push(it);
    else groups.set(key, [it]);
  }
  return Array.from(groups.values(), (group) => {
    const [lead] = group;
    if (group.length === 1) return lead;
    const accepted = group.find((it) => it.status === 'accepted');
    // Old devices may have decided only one sibling or left conflicting reasons.
    // Prefer a formal record, then the most recent explicit decision.
    const result =
      accepted ??
      group
        .filter((it) => it.status === 'dismissed')
        .sort((a, b) =>
          (decisions[b.id]?.at ?? '').localeCompare(decisions[a.id]?.at ?? ''),
        )[0] ??
      lead;
    return {
      ...lead,
      status: result.status,
      reason: result.reason,
      recordId: accepted?.recordId ?? lead.id,
      folded: group.map((it) => ({
        id: it.id,
        source: it.source || it.task,
        date: it.date,
        task: it.task,
        title: it.title,
        body: it.body,
      })),
    };
  });
}

export async function collectSources(
  state: WorkspaceState,
  sets: StatusSets,
  includeDeliveries = false,
): Promise<CandidateItem[]> {
  const paths = workspaceReportPaths(state.reports).reverse();
  const seen = new Set<string>();
  const items: CandidateItem[] = [];
  for (const path of paths) {
    const report = state.reports[path];
    const ids = await reportCandidateIds(report, path, state.aliases);
    if (!ids) continue;
    for (const it of toCandidateItems(report, ids, sets)) {
      if (!includeDeliveries && seen.has(it.id)) continue;
      seen.add(it.id);
      items.push(it);
    }
  }
  return items;
}

// Populated by the human feed. No UI-supplied IDs can expand an edit. Only IDs
// of actual duplicates live in this cache, scoped to immutable workspace maps.
const memberships = new WeakMap<
  WorkspaceState['reports'],
  {
    aliases: WorkspaceState['aliases'];
    byId: Map<string, readonly string[]>;
  }
>();
function rememberGroups(state: WorkspaceState, cards: CandidateItem[]) {
  const byId = new Map<string, readonly string[]>();
  for (const card of cards) {
    if (!card.folded) continue;
    const ids = card.folded.map((it) => it.id);
    for (const id of ids) byId.set(id, ids);
  }
  memberships.set(state.reports, { aliases: state.aliases, byId });
  return byId;
}

export async function reviewMembers(
  state: WorkspaceState,
  id: string,
): Promise<readonly string[]> {
  const hit = memberships.get(state.reports);
  if (hit?.aliases === state.aliases) return hit.byId.get(id) ?? [id];
  const items = await collectSources(state, statusSets({}));
  return rememberGroups(state, foldRecommendations(items)).get(id) ?? [id];
}

export async function projectFeed(state: WorkspaceState): Promise<ProjectedFeed> {
  const records = Object.values(state.records).sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const sets = reviewSets(records, state.decisions, await deriveFeedbackLedger(state));
  const items = foldRecommendations(await collectSources(state, sets), state.decisions);
  rememberGroups(state, items);
  const counts = { pending: 0, accepted: 0, dismissed: 0, total: items.length };
  for (const it of items) counts[it.status]++;
  return { items, records, counts };
}
