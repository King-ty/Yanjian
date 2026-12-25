import { buildSubmission, submissionIds } from '../../lib/domain/submissions.ts';
import { validURL } from '../../lib/domain/reports.ts';
import { parseFeedback, FEEDBACK_PATH } from '../../lib/domain/feedback.ts';
import { checkCandidatesAgainst } from '../../lib/domain/dedup.ts';
import { paginateCandidates } from '../../lib/domain/candidates.ts';
import { SyncError } from '../../lib/sync/errors.ts';
import { HttpFail, readBodyJson } from '../http.ts';
import type { RouteContext } from '../types.ts';
import type { AgentRouteDeps } from './agent-read.ts';

export async function handleAgentWriteRoutes(
  ctx: RouteContext,
  deps: AgentRouteDeps,
  agentName: string,
): Promise<Response | null> {
  if (ctx.request.method !== 'POST') return null;
  const { pathname: path } = ctx.url;
  const { branch, transport, readTextAt, loadDayItems } = deps;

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
    const [fbText, deskText] = await Promise.all([
      readTextAt(FEEDBACK_PATH, sha, 1024 * 1024),
      readTextAt('data/desk.json', sha, 4 * 1024 * 1024),
    ]);
    const ledger = parseFeedback(fbText);
    const deskEntries = deskText
      ? (
          JSON.parse(deskText) as {
            entries?: Array<{ id: string; url: string; title: string }>;
          }
        ).entries || []
      : [];
    const today = new Date().toISOString().slice(0, 10);
    const day = await loadDayItems(today, sha);
    const page = await paginateCandidates(
      day.reportPaths.map((p) => ({ path: p })),
      day.loadItems,
      { status: 'all', limit: 50, maxScan: 30 },
    );
    const results = checkCandidatesAgainst(norm, {
      entries: deskEntries,
      feedbackItems: ledger.items,
      inboxItems: page.items,
    });
    return ctx.send(200, { sha, results });
  }

  return null;
}
