import { sha256Hex } from './utils/encoding.ts';
import { fetchWithInit } from './utils/http.ts';
import { chooseObsidianPath, obsidianMarkdownFor } from './domain/integrations.ts';
import { extractDoi } from './domain/dedup.ts';
import { createGitHubTransport } from './sync/github-transport.ts';
import type { IntegrationsData, RecordEntry } from './domain/types.ts';
import type { FileChange } from './domain/workspace.ts';

export class ExternalPushError extends Error {
  status: number;
  retryAt?: number;
  constructor(message: string, status = 502, retryAt?: number) {
    super(message);
    this.name = 'ExternalPushError';
    this.status = status;
    if (retryAt !== undefined) this.retryAt = retryAt;
  }
}

export function validZoteroApiKey(k: string): boolean {
  return typeof k === 'string' && k.length >= 16 && k.length <= 128 && !/\s/.test(k);
}

function zHeaders(apiKey: string, extra?: Record<string, string>) {
  // Note: never set User-Agent in browser code (forbidden header).
  return {
    'Zotero-API-Version': '3',
    'Zotero-API-Key': apiKey,
    ...extra,
  };
}

async function zFetch(
  fetchImpl: typeof fetch,
  apiKey: string,
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { ...zHeaders(apiKey), ...init.headers };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetchImpl('https://api.zotero.org' + path, {
      method: init.method || 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(25000),
    });
  } catch {
    throw new ExternalPushError('无法连接 Zotero API，请检查网络后重试。');
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403)
      throw new ExternalPushError('Zotero API Key 无效或权限不足。', 401);
    if (res.status === 404)
      throw new ExternalPushError('Zotero 用户 ID 或收藏夹 Key 不存在。', 404);
    if (res.status === 409 || res.status === 412)
      throw new ExternalPushError(
        'Zotero 条目刚被其他端修改（版本冲突），请重新推送。',
        409,
      );
    if (res.status === 429 || res.headers.get('Backoff')) {
      const backoffSec = Number(
        res.headers.get('Backoff') || res.headers.get('Retry-After') || 30,
      );
      throw new ExternalPushError(
        'Zotero 要求稍后重试',
        429,
        Date.now() + (Number.isFinite(backoffSec) ? backoffSec : 30) * 1000,
      );
    }
    throw new ExternalPushError(`Zotero 返回错误 (${res.status})。`, res.status);
  }
  return res;
}

export async function listZoteroCollections(
  fetchImpl: typeof fetch,
  userId: string,
  apiKey: string,
): Promise<Array<{ key: string; name: string }>> {
  if (!/^[1-9]\d*$/.test(userId) || !validZoteroApiKey(apiKey)) {
    throw new ExternalPushError('用户 ID 应为数字，API Key 格式不正确。', 400);
  }
  const pageSize = 100;
  const result: Array<{ key: string; name: string }> = [];
  for (let page = 0; page < 20; page++) {
    const start = page * pageSize;
    const offset = start > 0 ? `&start=${start}` : '';
    const res = await zFetch(
      fetchImpl,
      apiKey,
      `/users/${userId}/collections?limit=${pageSize}${offset}&format=json`,
    );
    const rows = (await res.json()) as Array<{
      key?: string;
      data?: { name?: string };
    }>;
    if (!Array.isArray(rows)) throw new ExternalPushError('Zotero 返回格式异常。');
    result.push(
      ...rows
        .filter((c) => typeof c.key === 'string' && /^[A-Z0-9]{8}$/.test(c.key))
        .map((c) => ({ key: c.key!, name: String(c.data?.name || '').slice(0, 120) })),
    );
    const totalRaw = res.headers.get('total-results');
    const total = totalRaw === null ? NaN : Number(totalRaw);
    if (Number.isFinite(total)) {
      if (start + rows.length >= total || rows.length === 0) break;
    } else if (rows.length < pageSize) {
      break;
    }
  }
  return result;
}

// Web API q is phrase-search over titles/creators (not DOI/extra/url even with qmode=everything).
// Use a short leading title phrase (first 4 words, or 24 chars for unspaced CJK titles) so suffix
// edits still recall candidates; strict exact matching is always done client-side afterwards.
function titleRecallQuery(title: string): string {
  const clean = title.trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  const words = clean.split(' ');
  if (words.length === 1) return words[0].slice(0, 24);
  return words.slice(0, 4).join(' ').slice(0, 60).trim();
}

function markerMatch(extra: unknown, id: string) {
  return (
    typeof extra === 'string' &&
    extra.split(/\r?\n/).some((line) => line.trim() === 'Yanjian-ID: ' + id)
  );
}

export async function findExistingZoteroItem(
  fetchImpl: typeof fetch,
  userId: string,
  apiKey: string,
  url: string,
  title = '',
  exactRecordId?: string,
): Promise<{ key: string; title: string } | null> {
  if (!/^[1-9]\d*$/.test(userId) || !validZoteroApiKey(apiKey)) return null;
  const doi = extractDoi(url);
  const q = titleRecallQuery(title) || doi || (url ? url.slice(0, 80) : '');
  if (!q) return null;
  try {
    const res = await zFetch(
      fetchImpl,
      apiKey,
      `/users/${userId}/items?q=${encodeURIComponent(q)}&limit=25&format=json`,
    );
    const rows = (await res.json()) as Array<{
      key?: string;
      data?: { title?: string; DOI?: string; url?: string; extra?: string };
    }>;
    if (!Array.isArray(rows)) return null;
    const targetUrl = url;
    const match = rows.find((r) => {
      if (!r.key) return false;
      if (exactRecordId && markerMatch(r.data?.extra, exactRecordId)) return true;
      if (doi && typeof r.data?.DOI === 'string' && r.data.DOI.toLowerCase() === doi)
        return true;
      if (targetUrl && r.data?.url === targetUrl) return true;
      if (!exactRecordId && title && r.data?.title === title) return true;
      return false;
    });
    return match?.key
      ? { key: match.key, title: String(match.data?.title || title) }
      : null;
  } catch {
    return null;
  }
}

export function buildZoteroItemPayload(
  record: RecordEntry,
  collectionKey = '',
): Record<string, unknown> {
  const doi = extractDoi(record.url);
  const isArxiv = /arxiv\.org/i.test(record.url || '');
  const itemType =
    record.kind === 'paper'
      ? doi && !isArxiv
        ? 'journalArticle'
        : isArxiv
          ? 'preprint'
          : 'journalArticle'
      : 'webpage';
  const payload: Record<string, unknown> = {
    itemType,
    title: record.title,
    url: record.url || '',
    abstractNote: record.body,
    extra: 'Yanjian-ID: ' + record.id,
  };
  if (doi) payload.DOI = doi;
  if (collectionKey && /^[A-Z0-9]{8}$/.test(collectionKey))
    payload.collections = [collectionKey];
  return payload;
}

// Browser-direct Zotero push. Idempotent per external push task via Zotero-Write-Token.
// Returns the Zotero item key. Never throws away Yanjian local data on failure.
export async function pushRecordToZotero(opts: {
  fetchImpl: typeof fetch;
  userId: string;
  apiKey: string;
  collectionKey?: string;
  existingKey?: string;
  existingVersion?: number;
  requireLookup?: boolean;
  record: RecordEntry;
  writeToken: string; // UUID per push task, stable across retries of same task
}): Promise<{ key: string; status: 'created' | 'updated' | 'linked' }> {
  const { fetchImpl, userId, apiKey, record } = opts;
  if (!/^[1-9]\d*$/.test(userId) || !validZoteroApiKey(apiKey)) {
    throw new ExternalPushError('请先填写有效的 Zotero 用户 ID 与 API Key。', 400);
  }
  const writeToken = opts.writeToken
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 32)
    .padEnd(32, '0');
  const payload = buildZoteroItemPayload(record, opts.collectionKey || '');

  if (opts.existingKey) {
    const getRes = await zFetch(
      fetchImpl,
      apiKey,
      `/users/${userId}/items/${opts.existingKey}?format=json`,
    );
    const item = (await getRes.json()) as {
      key?: string;
      version?: number;
      data?: Record<string, unknown>;
    };
    if (item?.key) {
      const mergedData = {
        ...item.data,
        title: payload.title,
        abstractNote: payload.abstractNote,
        url: payload.url,
        ...(opts.collectionKey
          ? {
              collections: [
                ...new Set([
                  ...(Array.isArray(item.data?.collections)
                    ? item.data.collections
                    : []),
                  opts.collectionKey,
                ]),
              ],
            }
          : {}),
      };
      const ver =
        typeof item.version === 'number' ? item.version : opts.existingVersion || 0;
      await zFetch(fetchImpl, apiKey, `/users/${userId}/items/${opts.existingKey}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'If-Unmodified-Since-Version': String(ver),
          'Zotero-Write-Token': writeToken,
        },
        body: mergedData,
      });
      return { key: opts.existingKey, status: 'updated' };
    }
  }

  // Dedup pre-check: Web API q searches title/creator (not DOI/extra/url fields even with
  // qmode=everything per official API docs), so recall by title and match strictly client-side
  // on exact DOI, Yanjian-ID marker or exact URL — never by title similarity alone.
  const doi = extractDoi(record.url);
  const q = titleRecallQuery(record.title);
  if (q) {
    try {
      const searchRes = await zFetch(
        fetchImpl,
        apiKey,
        `/users/${userId}/items?q=${encodeURIComponent(q)}&limit=25&format=json`,
      );
      const rows = (await searchRes.json()) as Array<{
        key?: string;
        data?: { title?: string; DOI?: string; extra?: string; url?: string };
      }>;
      const match = Array.isArray(rows)
        ? rows.find(
            (r) =>
              (doi &&
                typeof r.data?.DOI === 'string' &&
                r.data.DOI.toLowerCase() === doi) ||
              (typeof r.data?.extra === 'string' &&
                markerMatch(r.data.extra, record.id)) ||
              (record.url &&
                typeof r.data?.url === 'string' &&
                r.data.url === record.url),
          )
        : undefined;
      if (match?.key) return { key: match.key, status: 'linked' };
    } catch (e) {
      if (opts.requireLookup) throw e;
      // Legacy standalone callers can opt out of a required preflight.
    }
  }

  const res = await zFetch(fetchImpl, apiKey, `/users/${userId}/items`, {
    method: 'POST',
    headers: { 'Zotero-Write-Token': writeToken },
    body: [payload],
  });
  const body = (await res.json()) as { successful?: Record<string, { key?: string }> };
  const first = body.successful ? Object.values(body.successful)[0] : undefined;
  const key = first?.key || res.headers.get('location')?.split('/').pop() || '';
  if (!key || !/^[A-Z0-9]{8}$/.test(key)) {
    throw new ExternalPushError('Zotero 已接收但未返回条目 Key，请稍后检查 Zotero。');
  }
  return { key, status: 'created' };
}

// Browser-direct Obsidian vault push using non-force GraphQL createCommitOnBranch.
// A note ID identifies the record, but the user may have edited the exported
// file in Obsidian. Only update an intact export, including on CAS retries.
async function intactExport(text: string, id: string): Promise<boolean> {
  const marker = /^---\nyanjian_export_sha256: "([a-f0-9]{64})"\n/.exec(text);
  if (!marker) return false;
  const raw = '---\n' + text.slice(marker[0].length);
  const end = raw.indexOf('\n---\n', 4);
  return (
    end > 0 &&
    raw
      .slice(4, end)
      .split('\n')
      .includes('yanjian_id: ' + JSON.stringify(id)) &&
    (await sha256Hex(raw)) === marker[1]
  );
}

export async function pushRecordToObsidian(opts: {
  fetchImpl: typeof fetch;
  config: NonNullable<IntegrationsData['obsidian']>;
  vaultToken: string; // fine-grained PAT scoped to vault repo
  record: RecordEntry;
  questionTitles: Record<string, string>;
  existingPath?: string;
}): Promise<{
  status: 'created' | 'updated' | 'unchanged';
  path: string;
  deepLink: string;
}> {
  const { config, record } = opts;
  const transport = createGitHubTransport({
    ownerRepo: config.repo,
    token: opts.vaultToken,
    fetchImpl: opts.fetchImpl,
  });

  // Safety gate: never push notes into a public/wrong repo or mismatched repoId.
  const repoMeta = await transport.getRepoMeta();
  if (
    repoMeta.private !== true ||
    repoMeta.archived ||
    repoMeta.full_name.toLowerCase() !== config.repo.toLowerCase() ||
    String(repoMeta.id) !== String(config.repoId)
  ) {
    throw new ExternalPushError(
      'Obsidian vault 仓库必须是私有且未归档的仓库，且数字 ID 与配置一致（已拒绝写入）。',
      403,
    );
  }

  const raw = obsidianMarkdownFor(record, opts.questionTitles);
  const content =
    '---\nyanjian_export_sha256: "' + (await sha256Hex(raw)) + '"\n' + raw.slice(4);
  for (let attempt = 0; attempt < 3; attempt++) {
    const head = await transport.getBranchHead(config.branch);
    const lookupPath = async (p: string): Promise<string | null> => {
      // Read raw file via GitHub contents API for vault repo.
      const safeP = p.split('/').map(encodeURIComponent).join('/');
      const res = await fetchWithInit(
        opts.fetchImpl,
        `https://api.github.com/repos/${config.repo}/contents/${safeP}?ref=${encodeURIComponent(head)}`,
        {
          headers: {
            Authorization: 'Bearer ' + opts.vaultToken,
            Accept: 'application/vnd.github.raw+json',
          },
          cache: 'no-store',
        },
      );
      if (res.status === 404) return null;
      if (!res.ok)
        throw new ExternalPushError('读取 Obsidian vault 文件失败。', res.status);
      return res.text();
    };

    const targetPath = await chooseObsidianPath(
      config.dir,
      record,
      lookupPath,
      opts.existingPath || '',
    );
    const prevText = await lookupPath(targetPath);

    if (prevText !== null) {
      const owns =
        prevText.includes('yanjian_id: "' + record.id + '"') ||
        prevText.includes('yanjian_id: ' + record.id);
      if (!owns) {
        throw new ExternalPushError(
          '目标文件已存在且不属于研笺记录，已拒绝覆盖。',
          409,
        );
      }
    }

    // Treat a byte-identical legacy export as a no-op. A different legacy
    // note has no trustworthy baseline for distinguishing an edit.
    const status =
      prevText === null
        ? 'created'
        : prevText === content || prevText === raw
          ? 'unchanged'
          : 'updated';
    if (
      status === 'updated' &&
      prevText !== null &&
      !(await intactExport(prevText, record.id))
    ) {
      throw new ExternalPushError(
        '笔记已修改或缺少导出校验信息，已保留原文。请先备份并核对两边的内容。',
        409,
      );
    }
    const deepLink =
      'obsidian://open?vault=' +
      encodeURIComponent(config.vault) +
      '&file=' +
      encodeURIComponent(targetPath.replace(/\.md$/, ''));

    if (status === 'unchanged') return { status, path: targetPath, deepLink };

    try {
      const changes: FileChange[] = [{ path: targetPath, content }];
      await transport.commitFiles({
        branch: config.branch,
        expectedHeadOid: head,
        headline: `yanjian: ${status === 'created' ? 'add' : 'update'} ${record.title.slice(0, 40)}`,
        opId: crypto.randomUUID(),
        changes,
      });
      return { status, path: targetPath, deepLink };
    } catch (err) {
      if ((err as { name?: string }).name === 'HeadMovedError') continue;
      throw new ExternalPushError(
        (err as Error).message || 'Obsidian vault 写入失败。',
      );
    }
  }
  throw new ExternalPushError('vault 分支并发更新频繁，请稍后重试。');
}
