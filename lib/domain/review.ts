import { parseFeedback, FEEDBACK_PATH } from './feedback.ts';
import { parseWorkspaceFromFiles, type WorkspaceState } from './workspace.ts';
import { reportCandidateIds, statusSets, toCandidateItems } from './candidates.ts';
import { validateReport } from './reports.ts';
import type { FeedbackLedger, CandidateItem, StatusSets } from './types.ts';

type Entry = { id: string; url?: string; title?: string };
type Decisions = WorkspaceState['decisions'];

// Formal entries take precedence. A monthly decision is authoritative even when the
// bounded negative feedback ledger has already dropped its descriptive row.
export function reviewSets(
  entries: Entry[],
  decisions: Decisions,
  ledger: FeedbackLedger,
) {
  const sets = statusSets({ entries, dismissed: Object.keys(decisions) }, ledger);
  sets.reasons = new Map(Object.entries(decisions).map(([id, d]) => [id, d.reason]));
  return sets;
}

function fallbackEntries(files: Map<string, string>): Entry[] {
  // Read-only legacy feeds may have only the old state.order ID list.
  try {
    const desk = JSON.parse(files.get('data/desk.json') || '{}');
    if (Array.isArray(desk?.entries))
      return desk.entries.filter((e: Entry) => typeof e?.id === 'string');
  } catch {
    /* state.order below */
  }
  try {
    const ids = JSON.parse(files.get('data/state.json') || '{}')?.order;
    if (Array.isArray(ids))
      return ids
        .filter((id: unknown) => typeof id === 'string')
        .map((id: string) => ({ id }));
  } catch {
    /* no usable legacy index */
  }
  return [];
}

// One reader per pinned revision. Fetch each month's file at most once, even when a
// cursor page loads multiple reports concurrently. Never carry this cache across calls.
export function createReviewContext(
  files: Map<string, string>,
  readMonth: (path: string) => Promise<string | null>,
  entries: Entry[] = fallbackEntries(files),
) {
  const { state, warnings } = parseWorkspaceFromFiles(files);
  if (warnings.some((w) => w.includes('aliases')))
    throw new Error('Invalid data/aliases.json');
  const ledger = parseFeedback(files.get(FEEDBACK_PATH));
  const cache = new Map<string, Promise<StatusSets>>();
  async function readSets(path: string) {
    const text = await readMonth(path);
    if (text === null) return reviewSets(entries, state.decisions, ledger);
    const parsed = parseWorkspaceFromFiles(new Map([[path, text]]));
    if (parsed.warnings.length) throw new Error('Invalid review decisions: ' + path);
    return reviewSets(
      entries,
      { ...state.decisions, ...parsed.state.decisions },
      ledger,
    );
  }
  async function candidates(
    path: string,
    report: unknown,
  ): Promise<CandidateItem[] | null> {
    if (!validateReport(report, path)) return null;
    const ids = await reportCandidateIds(report, path, state.aliases);
    if (!ids) return null;
    const shard = 'data/decisions/' + report.date.slice(0, 7) + '.json';
    let task = cache.get(shard);
    if (!task) {
      task = readSets(shard);
      cache.set(shard, task);
    }
    return toCandidateItems(report, ids, await task);
  }
  return { candidates, entries, ledger, aliases: state.aliases };
}
