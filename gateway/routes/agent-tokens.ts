import type { KVNamespaceListResult } from '@cloudflare/workers-types';
import { randomBase64Url, sha256Base64Url } from '../../lib/utils/encoding.ts';
import { HttpFail, readBodyJson } from '../http.ts';
import { requireOwnerGitHubAuth, validAgentSlug } from '../guards.ts';
import type { RouteContext } from '../types.ts';

interface AgentTokenMeta {
  agent: string;
  createdAt: number;
  expiresAt: number;
}

interface TokenListRow {
  id: string;
  agent: string;
  createdAt: number | null;
  expiresAt: number | null;
}

const MAX_LIST_KEYS = 500;
const PAGE_LIMIT = 100;

async function listAllAgentKeys(kv: RouteContext['env']['AGT_KV']): Promise<string[]> {
  const names: string[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_KEYS / PAGE_LIMIT; page++) {
    const res: KVNamespaceListResult<unknown, string> = await kv.list({
      prefix: 'agt:',
      limit: PAGE_LIMIT,
      ...(cursor ? { cursor } : {}),
    });
    for (const k of res.keys) {
      if (!seen.has(k.name)) {
        seen.add(k.name);
        names.push(k.name);
      }
    }
    // Stop on complete, missing cursor, or non-advancing cursor (never duplicate pages).
    if (res.list_complete || !res.cursor || res.cursor === cursor) break;
    cursor = res.cursor;
  }
  return names;
}

async function readTokenRows(
  ctx: RouteContext,
  names: string[],
): Promise<TokenListRow[]> {
  const rows: TokenListRow[] = [];
  for (let i = 0; i < names.length; i += 25) {
    const batch = names.slice(i, i + 25);
    const values = await Promise.all(
      batch.map((name) =>
        ctx.env.AGT_KV.get<{
          agent?: unknown;
          createdAt?: unknown;
          expiresAt?: unknown;
        }>(name, 'json').then((v) => ({ name, v })),
      ),
    );
    for (const { name, v } of values) {
      if (!v || !validAgentSlug(v.agent)) continue;
      rows.push({
        id: name.slice('agt:'.length),
        agent: v.agent,
        createdAt: typeof v.createdAt === 'number' ? v.createdAt : null,
        expiresAt: typeof v.expiresAt === 'number' ? v.expiresAt : null,
      });
    }
  }
  rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return rows;
}

export async function handleAgentTokenRoutes(
  ctx: RouteContext,
): Promise<Response | null> {
  if (ctx.url.pathname !== '/auth/agent-tokens') return null;
  if (!ctx.allowOrigin) return ctx.fail(403, 'Browser Origin must be allowlisted');
  if (!['GET', 'POST', 'DELETE'].includes(ctx.request.method)) {
    return ctx.fail(405, 'Method not allowed');
  }

  await requireOwnerGitHubAuth(ctx);
  const kv = ctx.env.AGT_KV;

  if (ctx.request.method === 'GET') {
    const names = await listAllAgentKeys(kv);
    const rows = await readTokenRows(ctx, names);
    return ctx.send(200, {
      tokens: rows,
      total: rows.length,
      truncated: names.length >= MAX_LIST_KEYS,
    });
  }

  if (ctx.request.method === 'POST') {
    const body = await readBodyJson(ctx.request, 4096);
    if (!Object.keys(body).every((k) => ['agent', 'days'].includes(k))) {
      throw new HttpFail(400, 'Unexpected fields');
    }
    const days = body.days === undefined ? 90 : Number(body.days);
    if (!validAgentSlug(body.agent)) {
      throw new HttpFail(
        400,
        'agent 必须是 1–24 位小写字母、数字或连字符（不能以连字符开头）',
      );
    }
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      throw new HttpFail(400, 'days 必须是 1–365 的整数');
    }
    const token = randomBase64Url(32); // 43-char base64url, legacy compatible format
    const id = await sha256Base64Url(token);
    const now = Date.now();
    const rec: AgentTokenMeta = {
      agent: body.agent,
      createdAt: now,
      expiresAt: now + days * 86400000,
    };
    await kv.put('agt:' + id, JSON.stringify(rec));
    // Token returned ONLY in this creation response.
    return ctx.send(201, { token, id, ...rec });
  }

  // DELETE
  const body = await readBodyJson(ctx.request, 4096);
  if (
    Object.keys(body).length !== 1 ||
    typeof body.id !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(body.id)
  ) {
    throw new HttpFail(400, 'Invalid token id');
  }
  await kv.delete('agt:' + body.id);
  return ctx.send(200, { ok: true, id: body.id });
}
