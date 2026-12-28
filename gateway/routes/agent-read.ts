import { relationQuery, queryRelations } from '../../lib/domain/relation-query.ts';
import { assertRepositoryIdentity } from '../../lib/sync/github-transport.ts';
import { paginateCandidates, QueryError } from '../../lib/domain/candidates.ts';
import { parseFeedback, FEEDBACK_PATH } from '../../lib/domain/feedback.ts';
import { idOK, parseRecord, recordPath } from '../../lib/domain/records.ts';
import { parseRecordFilters } from '../../lib/domain/record-query.ts';
import { openLibraryIndex, LEGACY_BYTES } from '../../lib/domain/library-index.ts';
import { validIsoDate } from '../../lib/domain/reports.ts';
import type { GitHubTransport } from '../../lib/sync/github-transport.ts';
import type { RouteContext } from '../types.ts';
import type { DayFeed } from '../repo-io.ts';

export interface AgentRouteDeps {
  branch: string;
  transport: GitHubTransport;
  readTextAt: (p: string, ref: string, maxBytes?: number) => Promise<string | null>;
  loadDayItems: (date: string, sha?: string) => Promise<DayFeed>;
  loadAllItems: (sha?: string) => Promise<DayFeed>;
}

export async function handleAgentReadRoutes(
  ctx: RouteContext,
  deps: AgentRouteDeps,
): Promise<Response | null> {
  if (ctx.request.method !== 'GET') return null;
  const { pathname: path } = ctx.url;
  const { branch, transport, readTextAt, loadDayItems, loadAllItems } = deps;

  if (path === '/api/agent/v1/relations') {
    const args: Record<string, unknown> = {};
    for (const [key, value] of ctx.url.searchParams) {
      if (
        !['id', 'offset', 'limit', 'candidate'].includes(key) ||
        Object.hasOwn(args, key)
      )
        return ctx.fail(400, 'Unexpected or repeated query parameter');
      const number = key === 'limit' || key === 'offset';
      if (number && !/^\d+$/.test(value))
        return ctx.fail(400, 'Expected a numeric page parameter');
      args[key] = number ? Number(value) : value;
    }
    const input = relationQuery(args);
    const meta = await transport.getRepoMeta();
    const expected = ctx.env.DATA_REPO_ID;
    try {
      assertRepositoryIdentity(
        meta,
        transport.ownerRepo,
        expected === undefined ? undefined : Number(expected),
      );
    } catch {
      return ctx.fail(403, 'Expected the configured private repository');
    }
    const sha = await transport.getBranchHead(branch);
    const result = await queryRelations(input, {
      read: (p, max) => readTextAt(p, sha, max),
      maxDelta: 16,
      list: (catalog) =>
        transport.listTrackedPaths(sha, {
          reviewOnly: true,
          previous: {
            directories: catalog.directories,
            files: Object.fromEntries(
              [...catalog.reports].map(([p, row]) => [p, row.sha]),
            ),
          },
        }),
    });
    return ctx.send(200, { ...result, sha });
  }

  if (path === '/api/agent/v1/inbox') {
    const status = (ctx.url.searchParams.get('status') || 'all') as
      | 'pending'
      | 'accepted'
      | 'dismissed'
      | 'all';
    // Default stays UTC today (date-bounded <30 subrequests for Cloudflare 50 cap).
    // scope=all opts into legacy-style cross-day whiteboard with bounded lazy scan + cursor pages.
    const scopeAll = ctx.url.searchParams.get('scope') === 'all';
    const dateParam = ctx.url.searchParams.get('date') || '';
    const task = ctx.url.searchParams.get('task') || '';
    const source = ctx.url.searchParams.get('source') || '';
    const q = ctx.url.searchParams.get('q') || '';
    const cursor = ctx.url.searchParams.get('cursor') || '';
    const limit = Number(ctx.url.searchParams.get('limit') ?? 20);
    if (
      !['pending', 'accepted', 'dismissed', 'all'].includes(status) ||
      (dateParam && !validIsoDate(dateParam)) ||
      dateParam.length > 10 ||
      task.length > 40 ||
      source.length > 32 ||
      q.length > 80 ||
      cursor.length > 256 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 50
    ) {
      return ctx.fail(400, 'Invalid inbox query');
    }
    const date = scopeAll ? '' : dateParam || new Date().toISOString().slice(0, 10);
    try {
      const sha = await transport.getBranchHead(branch);
      const feed = scopeAll ? await loadAllItems(sha) : await loadDayItems(date, sha);
      const page = await paginateCandidates(
        feed.reportPaths.map((p) => ({ path: p })),
        feed.loadItems,
        scopeAll
          ? { status, limit, q, date: '', task, source, cursor, maxScan: 14 }
          : { status, limit, q, date, task, source, cursor, maxScan: 30 },
      );
      return ctx.send(
        200,
        scopeAll ? { ...page, date: '', sha } : { ...page, date, sha },
      );
    } catch (e) {
      if (e instanceof QueryError) return ctx.fail(400, e.message);
      throw e;
    }
  }

  if (path === '/api/agent/v1/interests') {
    const sha = await transport.getBranchHead(branch);
    const md = await readTextAt('interests.md', sha, 256 * 1024);
    if (md === null) return ctx.fail(404, 'Missing interests.md');
    return ctx.send(200, { markdown: md, sha });
  }

  if (path === '/api/agent/v1/feedback') {
    const limit = Number(ctx.url.searchParams.get('limit') ?? 30);
    const q = (ctx.url.searchParams.get('q') || '').trim().toLowerCase();
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || q.length > 80) {
      return ctx.fail(400, 'Invalid feedback query');
    }
    const sha = await transport.getBranchHead(branch);
    const ledger = parseFeedback(await readTextAt(FEEDBACK_PATH, sha, 1024 * 1024));
    const list = q
      ? ledger.items.filter((x) =>
          [x.title, x.url, x.topic, x.reason, x.task]
            .join(' ')
            .toLowerCase()
            .includes(q),
        )
      : ledger.items;
    return ctx.send(200, { items: list.slice(0, limit), total: list.length, sha });
  }

  if (path === '/api/agent/v1/records') {
    const q = ctx.url.searchParams.get('q') || '';
    const offset = Number(ctx.url.searchParams.get('offset') ?? 0);
    const limit = Number(ctx.url.searchParams.get('limit') ?? 10);
    if (
      q.length > 256 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 50
    ) {
      return ctx.fail(400, 'Invalid pagination or query');
    }
    const filters = parseRecordFilters(
      [...ctx.url.searchParams.entries()].filter(
        ([k]) => !['q', 'offset', 'limit'].includes(k),
      ),
      true,
    );
    const sha = await transport.getBranchHead(branch);
    const deskRaw = await readTextAt('data/desk.json', sha, LEGACY_BYTES);
    if (deskRaw === null) return ctx.fail(404, 'Missing index');
    const index = await openLibraryIndex(deskRaw, (p, max) => readTextAt(p, sha, max));
    return ctx.send(200, {
      ...(await index.search({ query: q, offset, limit, filters })),
      sha,
    });
  }

  if (path.startsWith('/api/agent/v1/records/')) {
    const id = decodeURIComponent(path.slice('/api/agent/v1/records/'.length));
    if (!idOK(id)) return ctx.fail(400, 'Invalid record ID');
    const sha = await transport.getBranchHead(branch);
    // Markdown remains recoverable even while an owner repairs a damaged index.
    // Only the four permitted paths are probed at this revision.
    const matches = (
      await Promise.all(
        ['paper', 'question', 'idea', 'note'].map(async (kind) => {
          const path = 'records/' + kind + '/' + id + '.md';
          const text = await readTextAt(path, sha, 512 * 1024);
          if (text === null) return null;
          const entry = parseRecord(text);
          if (recordPath(entry) !== path)
            throw new Error('Inconsistent record identity');
          return entry;
        }),
      )
    ).filter((e) => e !== null);
    if (!matches.length) return ctx.fail(404, 'Record not found');
    if (matches.length > 1) return ctx.fail(409, 'Duplicate record ID');
    return ctx.send(200, { entry: matches[0], sha });
  }

  return null;
}
