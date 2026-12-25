import {
  reportPath,
  reportLimit,
  validateReport,
  validIsoDate,
} from '../lib/domain/reports.ts';
import { parseFeedback, FEEDBACK_PATH } from '../lib/domain/feedback.ts';
import { statusSets } from '../lib/domain/candidates.ts';
import { parseWorkspaceFromFiles } from '../lib/domain/workspace.ts';
import { reportCandidateIds, toCandidateItems } from '../lib/domain/candidates.ts';
import type { GitHubTransport } from '../lib/sync/github-transport.ts';
import type { CandidateItem } from '../lib/domain/types.ts';
import type { GatewayEnv } from './types.ts';
import { HttpFail } from './http.ts';

export function createRepoTextReader(env: GatewayEnv, fetchImpl: typeof fetch) {
  return async function readTextAt(
    p: string,
    ref: string,
    maxBytes = 1024 * 1024,
  ): Promise<string | null> {
    const enc = p.split('/').map(encodeURIComponent).join('/');
    const r = await fetchImpl(
      `https://api.github.com/repos/${env.DATA_REPO}/contents/${enc}?ref=${encodeURIComponent(ref)}`,
      {
        method: 'GET',
        headers: {
          Authorization: 'Bearer ' + env.GITHUB_VAULT_TOKEN,
          Accept: 'application/vnd.github.raw+json',
          'User-Agent': 'Yanjian-Gateway',
        },
        redirect: 'manual',
        cache: 'no-store',
      },
    );
    if (r.status === 404) return null;
    if (!r.ok) throw new HttpFail(502, 'GitHub read failed');
    const bytes = await r.arrayBuffer();
    if (bytes.byteLength > maxBytes) throw new HttpFail(413, 'File too large');
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  };
}

export interface DayFeed {
  reportPaths: string[];
  loadItems: (f: { path: string }) => Promise<{
    items?: CandidateItem[];
    skip?: boolean;
  }>;
}

// Bounded day inbox loader: non-recursive tracked listing, fetches ONLY reports
// whose filename starts with `date` (max 30/day). Never scans historical dates.
// Small status files parsed via shared parseWorkspaceFromFiles (single bridge rules).
export function createDayFeedLoader(
  transport: GitHubTransport,
  branch: string,
  readTextAt: (p: string, ref: string, maxBytes?: number) => Promise<string | null>,
) {
  return async function loadDayItems(date: string, sha = ''): Promise<DayFeed> {
    if (!validIsoDate(date)) throw new HttpFail(400, 'Invalid date');
    const head = sha || (await transport.getBranchHead(branch));
    const tracked = await transport.listTrackedPaths(head);
    const reportPaths = [...tracked.keys()]
      .filter((p) => reportPath.test(p) && p.startsWith('inbox/' + date + '-'))
      .sort()
      .slice(0, 30);

    const shardPath = `data/decisions/${date.slice(0, 7)}.json`;
    const [texts, stateText, fbText, aliasText, shardText, deskText] =
      await Promise.all([
        transport.readFilesAt(head, reportPaths),
        readTextAt('data/state.json', head, 1024 * 1024),
        readTextAt(FEEDBACK_PATH, head, 1024 * 1024),
        readTextAt('data/aliases.json', head, 256 * 1024),
        readTextAt(shardPath, head, 1024 * 1024),
        readTextAt('data/desk.json', head, 2 * 1024 * 1024),
      ]);

    const smallFiles = new Map<string, string>();
    for (const [p, t] of [
      ['data/state.json', stateText],
      [FEEDBACK_PATH, fbText],
      ['data/aliases.json', aliasText],
      [shardPath, shardText],
      ['data/desk.json', deskText],
    ] as Array<[string, string | null]>) {
      if (typeof t === 'string') smallFiles.set(p, t);
    }

    const parsed = parseWorkspaceFromFiles(smallFiles).state;
    const dismissedIds = Object.entries(parsed.decisions)
      .filter(([, d]) => d.status === 'dismissed')
      .map(([cid]) => cid);

    let deskEntries: Array<{ id: string; url?: string; title?: string }> = [];
    if (deskText) {
      try {
        const d = JSON.parse(deskText) as {
          entries?: Array<{ id?: unknown; url?: unknown; title?: unknown }>;
        };
        if (Array.isArray(d.entries)) {
          deskEntries = d.entries
            .filter((e) => e && typeof e.id === 'string')
            .map((e) => ({
              id: e.id as string,
              ...(typeof e.url === 'string' ? { url: e.url } : {}),
              ...(typeof e.title === 'string' ? { title: e.title } : {}),
            }));
        }
      } catch {
        // fall back to state.order IDs below
      }
    }
    if (!deskEntries.length && stateText) {
      try {
        const st = JSON.parse(stateText) as { order?: unknown };
        if (Array.isArray(st.order)) {
          deskEntries = st.order
            .filter((x): x is string => typeof x === 'string')
            .map((id) => ({ id }));
        }
      } catch {
        // empty entries fallback
      }
    }

    const sets = statusSets(
      { entries: deskEntries, dismissed: dismissedIds },
      parseFeedback(fbText),
    );

    const itemsByPath = new Map<string, CandidateItem[]>();
    for (const p of reportPaths) {
      const text = texts.get(p);
      if (text == null) continue;
      let report: unknown;
      try {
        report = JSON.parse(text);
      } catch {
        continue;
      }
      if (!validateReport(report, p)) continue;
      const ids = await reportCandidateIds(report, p, parsed.aliases);
      if (!ids) continue;
      itemsByPath.set(p, toCandidateItems(report, ids, sets));
    }

    return {
      reportPaths,
      loadItems: async (f: { path: string }) => ({
        items: itemsByPath.get(f.path) || [],
      }),
    };
  };
}

// Cross-day inbox feed for legacy-compatible /api/agent/v1/inbox without `date`.
// Lists inbox report paths non-recursively once and loads report text lazily per
// file (paginateCandidates batches <=4 and caps scan via maxScan), never prefetching
// historical reports or touching records/.
export function createAllInboxFeedLoader(
  transport: GitHubTransport,
  branch: string,
  readTextAt: (p: string, ref: string, maxBytes?: number) => Promise<string | null>,
) {
  return async function loadAllInboxItems(sha = ''): Promise<DayFeed> {
    const head = sha || (await transport.getBranchHead(branch));
    const tracked = await transport.listTrackedPaths(head);
    const reportPaths = [...tracked.keys()]
      .filter((p) => reportPath.test(p) && p.startsWith('inbox/'))
      .sort();

    // Only 4 small metadata files (+ lazy per-report reads bounded by maxScan in route) so
    // even a fully-scanned cross-day request stays far below Cloudflare's 50 subrequest cap.
    const [stateText, fbText, aliasText, deskText] = await Promise.all([
      readTextAt('data/state.json', head, 1024 * 1024),
      readTextAt(FEEDBACK_PATH, head, 1024 * 1024),
      readTextAt('data/aliases.json', head, 256 * 1024),
      readTextAt('data/desk.json', head, 2 * 1024 * 1024),
    ]);

    const smallFiles = new Map<string, string>();
    for (const [p, t] of [
      ['data/state.json', stateText],
      [FEEDBACK_PATH, fbText],
      ['data/aliases.json', aliasText],
      ['data/desk.json', deskText],
    ] as Array<[string, string | null]>) {
      if (typeof t === 'string') smallFiles.set(p, t);
    }

    const parsed = parseWorkspaceFromFiles(smallFiles).state;
    const dismissedIds = Object.entries(parsed.decisions)
      .filter(([, d]) => d.status === 'dismissed')
      .map(([cid]) => cid);

    let deskEntries: Array<{ id: string; url?: string; title?: string }> = [];
    if (deskText) {
      try {
        const d = JSON.parse(deskText) as {
          entries?: Array<{ id?: unknown; url?: unknown; title?: unknown }>;
        };
        if (Array.isArray(d.entries)) {
          deskEntries = d.entries
            .filter((e) => e && typeof e.id === 'string')
            .map((e) => ({
              id: e.id as string,
              ...(typeof e.url === 'string' ? { url: e.url } : {}),
              ...(typeof e.title === 'string' ? { title: e.title } : {}),
            }));
        }
      } catch {
        // fall back to empty entries
      }
    }

    const sets = statusSets(
      { entries: deskEntries, dismissed: dismissedIds },
      parseFeedback(fbText),
    );

    const cache = new Map<
      string,
      Promise<{ items?: CandidateItem[]; skip?: boolean }>
    >();
    const loadOne = (path: string) => {
      let pending = cache.get(path);
      if (!pending) {
        pending = (async () => {
          const text = await readTextAt(path, head, reportLimit);
          if (text === null) return { skip: true };
          let report: unknown;
          try {
            report = JSON.parse(text);
          } catch {
            return { skip: true };
          }
          if (!validateReport(report, path)) return { skip: true };
          const ids = await reportCandidateIds(report, path, parsed.aliases);
          if (!ids) return { skip: true };
          return { items: toCandidateItems(report, ids, sets) };
        })();
        cache.set(path, pending);
      }
      return pending;
    };

    return {
      reportPaths,
      loadItems: (f: { path: string }) => loadOne(f.path),
    };
  };
}
