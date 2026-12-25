import {extractDoi, canonicalKeyFor, canonicalizeUrl} from './dedup.mjs';

export class ZoteroError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export function validApiKey(k) {
  return typeof k === 'string' && k.length >= 16 && k.length <= 128 && !/\s/.test(k);
}

const headersFor = apiKey => ({
  'Zotero-API-Version': '3',
  'Zotero-API-Key': apiKey,
  'Content-Type': 'application/json',
  'User-Agent': 'Yanjian-Research-Desk',
});

async function zcall(fetchZ, apiKey, path, method = 'GET', body) {
  const res = await fetchZ('https://api.zotero.org' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: headersFor(apiKey),
    ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new ZoteroError('Zotero 凭据无效或权限不足。', 400);
    if (res.status === 404) throw new ZoteroError('Zotero 资源不存在（请核对用户 ID 或收藏夹 Key）。', 400);
    if (res.status === 429) throw new ZoteroError('Zotero 请求过于频繁，请稍后重试。', 502);
    throw new ZoteroError('Zotero 服务暂时不可用 (' + res.status + ')。', 502);
  }
  return res.json();
}

export async function verifyZoteroCredentials(fetchZ, userId, apiKey) {
  if (!/^[1-9]\d*$/.test(userId) || !validApiKey(apiKey)) {
    throw new ZoteroError('用户 ID 应为数字，API Key 格式不正确。', 400);
  }
  // Fetch one collection to verify key ownership and scope.
  const r = await zcall(fetchZ, apiKey, `/users/${userId}/collections?limit=1&format=json`);
  if (!Array.isArray(r)) throw new ZoteroError('Zotero 返回格式异常。', 502);
  return true;
}

export async function fetchZoteroCollections(fetchZ, userId, apiKey) {
  if (!/^[1-9]\d*$/.test(userId) || !validApiKey(apiKey)) throw new ZoteroError('Zotero 尚未配置。', 400);
  const rows = await zcall(fetchZ, apiKey, `/users/${userId}/collections?limit=100&format=json`);
  if (!Array.isArray(rows)) throw new ZoteroError('Zotero 返回格式异常。', 502);
  return rows
    .map(c => ({key: c?.key, name: c?.data?.name || '', parent: c?.data?.parentCollection || false}))
    .filter(c => typeof c.key === 'string' && /^[A-Z0-9]{8}$/.test(c.key))
    .map(c => ({key: c.key, name: String(c.name).slice(0, 120)}));
}

function itemMatchKeys(it) {
  const keys = new Set();
  const d = it?.data || {};
  if (d.DOI) {
    const doi = extractDoi('doi:' + d.DOI);
    if (doi) keys.add('doi:' + doi);
  }
  const u = canonicalizeUrl(d.url || '');
  if (u) keys.add('url:' + u);
  return keys;
}

// Search Zotero library for matching item by DOI or canonical URL; returns item or null.
export async function findInZotero(fetchZ, userId, apiKey, url, title = '') {
  const doi = extractDoi(url || '');
  const targetKeys = new Set();
  if (doi) targetKeys.add('doi:' + doi);
  const u = canonicalizeUrl(url || '');
  if (u) targetKeys.add('url:' + u);
  if (!targetKeys.size && !title) return null;

  const q = doi || (u ? u.slice(0, 80) : String(title).slice(0, 50));
  const rows = await zcall(fetchZ, apiKey,
    `/users/${userId}/items?format=json&limit=10&q=${encodeURIComponent(q)}`);
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    const it = row?.data?.itemType;
    if (it === 'note' || it === 'attachment') continue;
    const ks = itemMatchKeys(row);
    for (const k of targetKeys) if (ks.has(k)) return row;
  }
  return null;
}

function buildZoteroItem(cfg, entry) {
  const doi = extractDoi(entry.url || '');
  const isPaper = entry.kind === 'paper';
  const item = {
    itemType: isPaper ? 'journalArticle' : 'webpage',
    title: String(entry.title || '').slice(0, 500),
    url: entry.url || '',
    abstractNote: String(entry.body || '').slice(0, 20000),
    date: String(entry.updatedAt || '').slice(0, 10),
    tags: entry.topic ? [{tag: String(entry.topic).slice(0, 60)}] : [],
    collections: cfg.collectionKey ? [cfg.collectionKey] : [],
  };
  if (isPaper && doi) item.DOI = doi;
  return item;
}

// Push an accepted record to Zotero with pre-check against existing library items.
export async function pushToZotero(fetchZ, cfg, apiKey, entry) {
  if (!/^[1-9]\d*$/.test(cfg.userId) || !validApiKey(apiKey)) throw new ZoteroError('请先在集成设置中配置 Zotero。', 400);
  const existing = await findInZotero(fetchZ, cfg.userId, apiKey, entry.url || '', entry.title);
  if (existing && /^[A-Z0-9]{8}$/.test(existing.key)) {
    return {status: 'exists', key: existing.key, link: 'zotero://select/library/items/' + existing.key};
  }
  const payload = buildZoteroItem(cfg, entry);
  const out = await zcall(fetchZ, apiKey, `/users/${cfg.userId}/items`, 'POST', [payload]);
  const key = out?.successful?.['0']?.key || out?.unchanged?.['0']?.key || '';
  if (!/^[A-Z0-9]{8}$/.test(key)) {
    throw new ZoteroError('Zotero 未接受该条目（请检查目标收藏夹 Key 是否有效）。', 502);
  }
  const status = out?.successful?.['0'] ? 'created' : 'exists';
  return {status, key, link: 'zotero://select/library/items/' + key};
}
