import { buildSubmission, submissionIds } from '../../lib/domain/submissions.ts';
import { validURL, validateReport, reportPath } from '../../lib/domain/reports.ts';
import { parseFeedback, FEEDBACK_PATH } from '../../lib/domain/feedback.ts';
import { checkCandidatesAgainst } from '../../lib/domain/dedup.ts';
import {
  reportCandidateIds,
  toCandidateItems,
  statusSets,
} from '../../lib/domain/candidates.ts';
import { parseWorkspaceFromFiles } from '../../lib/domain/workspace.ts';
import type { CandidateItem } from '../../lib/domain/types.ts';
import { SyncError } from '../../lib/sync/errors.ts';
import { HttpFail, readBodyJson } from '../http.ts';
import type { RouteContext } from '../types.ts';
import type { AgentRouteDeps } from './agent-read.ts';

// Bound recent inbox reports scanned by /check so multi-day dedup never depends on
// server UTC date and stays well below Cloudflare's 50 subrequest cap (~23 calls).
export const CHECK_INBOX_REPORT_LIMIT = 12;

export async function handleAgentWriteRoutes(
  ctx: RouteContext,
  deps: AgentRouteDeps,
  agentName: string,
): Promise<Response | null> {
  if (ctx.request.method !== 'POST') return null;
  const { pathname: path } = ctx.url;
  const { branch, transport, readTextAt } = deps;

  if (path === '/api/agent/v1/submissions') {
    const input = await readBodyJson(ctx.request, 32 * 1024);
    const built = buildSubmission(input, { forcedSource: agentName });
    // Hard invariant: only immutable inbox/agent-*.json files may be created.
    if (
      !/^inbox\/\d{4}-\d{2}-\d{2}-agent-[a-z0-9][a-z0-9-]{0,23}\.json$/.test(built.path)
    ) {
      return ctx.fail(400, 'Invalid submission target path');
    }
    const ids = await submissionIds(built);
    try {
      const outcome = await transport.createImmutableInboxFile({
        branch,
        path: built.path,
        text: built.text,
        opId: crypto.randomUUID(),
      });
      return ctx.send(outcome === 'created' ? 201 : 200, {
        path: built.path,
        status: outcome === 'created' ? 'created' : 'unchanged',
        verified: true,
        ids,
      });
    } catch (err) {
      if (err instanceof SyncError && err.status === 409) {
        return ctx.fail(
          409,
          'Candidate key already used with different content. No overwrite allowed.',
        );
      }
      throw err;
    }
  }

  if (path === '/api/agent/v1/check') {
    const body = await readBodyJson(ctx.request, 64 * 1024);
    const items = Array.isArray(body.items)
      ? body.items
      : Array.isArray(body.urls)
        ? (body.urls as unknown[]).map((u) => ({ url: u }))
        : null;
    if (!items || items.length < 1 || items.length > 20)
      return ctx.fail(400, 'items must have 1–20 entries');

    const norm = items.map((x) => {
      if (!x || typeof x !== 'object') throw new HttpFail(400, 'Invalid item');
      const raw = x as { url?: unknown; title?: unknown };
      const u = typeof raw.url === 'string' ? raw.url : '';
      const t = typeof raw.title === 'string' ? raw.title : '';
      if ((u && !validURL(u)) || u.length > 2048 || t.length > 240 || (!u && !t)) {
        throw new HttpFail(400, 'Invalid url or title');
      }
      return { url: u, title: t };
    });

    const sha = await transport.getBranchHead(branch);
    const tracked = await transport.listTrackedPaths(sha);
    const recentPaths = [...tracked.keys()]
      .filter((p) => reportPath.test(p))
      .sort()
      .reverse()
      .slice(0, CHECK_INBOX_REPORT_LIMIT);

    const [stateText, fbText, aliasText, deskText, reportTexts] = await Promise.all([
      readTextAt('data/state.json', sha, 1024 * 1024),
      readTextAt(FEEDBACK_PATH, sha, 1024 * 1024),
      readTextAt('data/aliases.json', sha, 256 * 1024),
      readTextAt('data/desk.json', sha, 4 * 1024 * 1024),
      transport.readFilesAt(sha, recentPaths),
    ]);
    const ledger = parseFeedback(fbText);
    const deskEntries = deskText
      ? (
          JSON.parse(deskText) as {
            entries?: Array<{ id: string; url: string; title: string }>;
          }
        ).entries || []
      : [];
    const smallFiles = new Map<string, string>();
    for (const [p, t] of [
      ['data/state.json', stateText],
      [FEEDBACK_PATH, fbText],
      ['data/aliases.json', aliasText],
      ['data/desk.json', deskText],
    ] as Array<[string, string | null]>) {
      if (typeof t === 'string') smallFiles.set(p, t);
    }
    const ws = parseWorkspaceFromFiles(smallFiles).state;
    const dismissedIds = Object.entries(ws.decisions)
      .filter(([, d]) => d.status === 'dismissed')
      .map(([cid]) => cid);
    const sets = statusSets({ entries: deskEntries, dismissed: dismissedIds }, ledger);

    const inboxItems: Array<{
      id: string;
      dedupKey: string;
      status: CandidateItem['status'];
    }> = [];
    for (const p of recentPaths) {
      const text = reportTexts.get(p);
      if (text == null) continue;
      let report: unknown;
      try {
        report = JSON.parse(text);
      } catch {
        continue;
      }
      if (!validateReport(report, p)) continue;
      const ids = await reportCandidateIds(report, p, ws.aliases);
      if (!ids) continue;
      for (const it of toCandidateItems(report, ids, sets)) {
        inboxItems.push({ id: it.id, dedupKey: it.dedupKey, status: it.status });
      }
    }

    const results = checkCandidatesAgainst(norm, {
      entries: deskEntries,
      feedbackItems: ledger.items,
      inboxItems,
    });
    return ctx.send(200, { sha, results });
  }

  return null;
}
