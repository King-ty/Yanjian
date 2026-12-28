import {
  buildSubmission,
  submissionIds,
  isAgentTarget,
} from '../../lib/domain/submissions.ts';
import { uniqueReportPaths } from '../../lib/domain/report-files.ts';
import { validURL, validateReport, reportLimit } from '../../lib/domain/reports.ts';
import { checkCandidatesAgainst } from '../../lib/domain/dedup.ts';
import { gatewayReview } from '../repo-io.ts';
import type { CandidateItem } from '../../lib/domain/types.ts';
import { assertRepositoryIdentity } from '../../lib/sync/github-transport.ts';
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
    if (!isAgentTarget(built.path)) {
      return ctx.fail(400, 'Invalid submission target path');
    }
    const meta = await transport.getRepoMeta();
    const expected = ctx.env.DATA_REPO_ID;
    try {
      assertRepositoryIdentity(
        meta,
        transport.ownerRepo,
        expected === undefined ? undefined : Number(expected),
        true,
      );
    } catch {
      return ctx.fail(
        403,
        'Submissions require the configured private writable repository',
      );
    }
    const ids = await submissionIds(built);
    try {
      let location = built.path;
      const outcome = await transport.createImmutableInboxFile({
        onLocation: (path) => {
          location = path;
        },
        branch,
        path: built.path,
        text: built.text,
        opId: crypto.randomUUID(),
      });
      return ctx.send(outcome === 'created' ? 201 : 200, {
        path: location,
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
    const tracked = await transport.listTrackedPaths(sha, { reviewOnly: true });
    if (!tracked.has('data/desk.json'))
      throw new HttpFail(502, 'Missing library index');
    const recentPaths = (
      await uniqueReportPaths(tracked.keys(), (p) => readTextAt(p, sha, reportLimit))
    )
      .reverse()
      .slice(0, CHECK_INBOX_REPORT_LIMIT);

    const [review, reportTexts] = await Promise.all([
      gatewayReview(sha, tracked, readTextAt),
      transport.readFilesAt(sha, recentPaths),
    ]);
    const inboxItems: CandidateItem[] = [];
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
      const row = await review.candidates(p, report);
      if (row) inboxItems.push(...row);
    }

    const results = checkCandidatesAgainst(norm, {
      entries: review.entries,
      feedbackItems: review.ledger.items,
      inboxItems,
    });
    return ctx.send(200, { sha, results });
  }

  return null;
}
