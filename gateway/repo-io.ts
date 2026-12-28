import { uniqueReportPaths } from '../lib/domain/report-files.ts';
import { reportLimit, validateReport, validIsoDate } from '../lib/domain/reports.ts';
import { FEEDBACK_PATH } from '../lib/domain/feedback.ts';
import { createReviewContext } from '../lib/domain/review.ts';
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

export async function gatewayReview(
  head: string,
  tracked: Map<string, string>,
  readTextAt: (p: string, ref: string, maxBytes?: number) => Promise<string | null>,
) {
  const files = new Map<string, string>();
  await Promise.all(
    ['data/state.json', FEEDBACK_PATH, 'data/aliases.json', 'data/desk.json'].map(
      async (path) => {
        const text = await readTextAt(
          path,
          head,
          path === 'data/desk.json' ? 16 * 1024 * 1024 : 1024 * 1024,
        );
        if (text !== null) files.set(path, text);
        else if (tracked.has(path)) throw new HttpFail(502, 'Missing review metadata');
      },
    ),
  );
  return createReviewContext(files, async (path) => {
    if (!tracked.has(path)) return null;
    const text = await readTextAt(path, head, 1024 * 1024);
    if (text === null) throw new HttpFail(502, 'Missing review decisions');
    return text;
  });
}

export interface DayFeed {
  reportPaths: string[];
  loadItems: (f: { path: string }) => Promise<{
    items?: CandidateItem[];
    skip?: boolean;
  }>;
}

// Bounded day inbox loader: non-recursive tracked listing, fetches ONLY reports
// whose logical date matches `date` (max 30/day). Never scans historical dates.
// Small status files parsed via shared parseWorkspaceFromFiles (single bridge rules).
export function createDayFeedLoader(
  transport: GitHubTransport,
  branch: string,
  readTextAt: (p: string, ref: string, maxBytes?: number) => Promise<string | null>,
) {
  return async function loadDayItems(date: string, sha = ''): Promise<DayFeed> {
    if (!validIsoDate(date)) throw new HttpFail(400, 'Invalid date');
    const head = sha || (await transport.getBranchHead(branch));
    const tracked = await transport.listTrackedPaths(head, { reviewOnly: true, date });
    const reportPaths = (
      await uniqueReportPaths(
        tracked.keys(),
        (p) => readTextAt(p, head, reportLimit),
        date,
      )
    ).slice(0, 30);

    const [texts, review] = await Promise.all([
      transport.readFilesAt(head, reportPaths),
      gatewayReview(head, tracked, readTextAt),
    ]);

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
      const items = await review.candidates(p, report);
      if (items) itemsByPath.set(p, items);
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
    const tracked = await transport.listTrackedPaths(head, { reviewOnly: true });
    const reportPaths = await uniqueReportPaths(tracked.keys(), (p) =>
      readTextAt(p, head, reportLimit),
    );

    const review = await gatewayReview(head, tracked, readTextAt);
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
          const items = await review.candidates(path, report);
          return items ? { items } : { skip: true };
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
