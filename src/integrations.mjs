// Non-secret integration settings and external links stored in data/integrations.json.
// Secrets (like Zotero API key) are NEVER stored here; they live encrypted in DeskVault.

export const INTEGRATIONS_PATH = 'data/integrations.json';
const str = (s, n) => typeof s === 'string' && s.length <= n;
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
const keysExact = (o, ks) => plain( o) && Object.keys(o).length === ks.length && ks.every(k => Object.hasOwn(o, k));
const keysSubset = (o, allowed) => plain(o) && Object.keys(o).every(k => allowed.includes(k));

export const integrationsPath = INTEGRATIONS_PATH;

export function safeVaultDir(dir) {
  if (typeof dir !== 'string' || !dir || dir.length > 120 || dir.startsWith('/') || dir.endsWith('/')) return false;
  return dir.split('/').every(seg => seg && seg !== '.' && seg !== '..' && !/[\\:*?"<>|#\[\]\x00-\x1f]/.test(seg));
}

export function validObsidianConfig(c) {
  if (!keysExact(c, ['repo', 'repoId', 'branch', 'dir', 'vault'])) return false;
  return typeof c.repo === 'string' && /^[\w-]+\/[\w.-]+$/.test(c.repo) && !c.repo.endsWith('.git') &&
    typeof c.repoId === 'string' && /^[1-9]\d*$/.test(c.repoId) &&
    typeof c.branch === 'string' && /^[\w-][\w.-]{0,119}$/.test(c.branch) && !c.branch.includes('..') && !c.branch.includes('/') &&
    safeVaultDir(c.dir) && str(c.vault, 80) && c.vault.trim().length > 0;
}

export function validZoteroConfig(c) {
  if (!keysSubset(c, ['userId', 'collectionKey', 'autoPush'])) return false;
  if (!['userId', 'collectionKey'].every(k => Object.hasOwn(c, k))) return false;
  if (typeof c.userId !== 'string' || !/^[1-9]\d*$/.test(c.userId)) return false;
  if (typeof c.collectionKey !== 'string' || (c.collectionKey !== '' && !/^[A-Z0-9]{8}$/.test(c.collectionKey))) return false;
  if (c.autoPush !== undefined && typeof c.autoPush !== 'boolean') return false;
  return true;
}

export function validExternalLinks(links) {
  if (!plain(links)) return false;
  const keys = Object.keys(links);
  if (keys.length > 50000) return false;
  for (const id of keys) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return false;
    const v = links[id];
    if (!keysSubset(v, ['zotero', 'obsidian'])) return false;
    if (v.zotero !== undefined && !(plain(v.zotero) && keysExact(v.zotero, ['key']) && typeof v.zotero.key === 'string' && /^[A-Z0-9]{8}$/.test(v.zotero.key))) return false;
    if (v.obsidian !== undefined && !(plain(v.obsidian) && keysExact(v.obsidian, ['path', 'vault']) &&
        typeof v.obsidian.path === 'string' && v.obsidian.path.endsWith('.md') && v.obsidian.path.length <= 300 &&
        !v.obsidian.path.startsWith('/') && v.obsidian.path.split('/').every(seg => seg && seg !== '.' && seg !== '..') &&
        str(v.obsidian.vault, 80) && v.obsidian.vault.length > 0)) return false;
  }
  return true;
}

export function validIntegrationsData(v) {
  if (!keysSubset(v, ['version', 'obsidian', 'zotero', 'links']) || !Object.hasOwn(v, 'version') || v.version !== 1) return false;
  if (v.obsidian !== undefined && !validObsidianConfig(v.obsidian)) return false;
  if (v.zotero !== undefined && !validZoteroConfig(v.zotero)) return false;
  if (v.links !== undefined && !validExternalLinks(v.links)) return false;
  return true;
}

export function emptyIntegrations() {
  return {version: 1};
}

export function parseIntegrations(text) {
  if (text === null || text === undefined) return emptyIntegrations();
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('Invalid integrations JSON'); }
  if (!validIntegrationsData(parsed)) throw new Error('Invalid integrations schema');
  return parsed;
}

export function integrationsText(v) {
  if (!validIntegrationsData(v)) throw new Error('Invalid integrations value');
  return JSON.stringify(v) + '\n';
}

const yamlStr = s => JSON.stringify(String(s ?? ''));

export function cleanWikiTitle(s) {
  return String(s || '').replace(/[#\[\]^|\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function obsidianMarkdownFor(record, questionTitles = {}) {
  const topic = record.topic ? [record.topic] : [];
  const lines = [
    '---',
    'title: ' + yamlStr(record.title),
    'kind: ' + yamlStr(record.kind),
    'topic: ' + yamlStr(record.topic || ''),
    'tags: ' + JSON.stringify(topic.map(t => String(t).replace(/[\[\],]/g, '')).filter(Boolean)),
    'source_url: ' + yamlStr(record.url || ''),
    'updated: ' + yamlStr(record.updatedAt),
    'yanjian_id: ' + yamlStr(record.id),
  ];
  if (record._zoteroKey) lines.push('zotero_key: ' + yamlStr(record._zoteroKey));
  lines.push('---', '');
  if (record.url) lines.push('> 原文：' + record.url, '');
  lines.push(record.body || '');
  const linked = (record.links || []).map(id => cleanWikiTitle(questionTitles[id])).filter(Boolean);
  if (linked.length) {
    lines.push('', '## 关联研究问题', '');
    for (const t of linked) lines.push('- [[' + t + ']]');
  }
  return lines.join('\n').replace(/\n{4,}/g, '\n\n\n') + '\n';
}

function safeBaseName(title, fallbackId) {
  const cleaned = String(title || '')
    .replace(/[\\/:*?"<>|#\[\]^]/g, ' ')
    .replace(/[\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 70)
    .replace(/[. ]+$/, '');
  return cleaned || fallbackId;
}

// Compute target path inside vault. Never overwrite a note not owned by this record.
// existingLookup(path) returns file text content if present in vault, or null if absent.
export async function chooseObsidianPath(dir, record, existingLookup, preferredPath = '') {
  const base = safeBaseName(record.title, record.id);
  const shortId = record.id.replace(/[^A-Za-z0-9]/g, '').slice(-6) || record.id.slice(0, 6);
  const cleanPref = typeof preferredPath === 'string' && preferredPath.startsWith(dir + '/') &&
    preferredPath.endsWith('.md') && !preferredPath.includes('..') && !preferredPath.startsWith('/') ? preferredPath : '';
  const candidates = [
    ...(cleanPref ? [cleanPref] : []),
    dir + '/' + base + '.md',
    dir + '/' + base + '-' + shortId + '.md',
    dir + '/' + record.id + '.md',
  ];
  const seen = new Set();
  const unique = candidates.filter(p => !seen.has(p) && (seen.add(p), true));
  for (const p of unique) {
    const existing = await existingLookup(p);
    if (existing === null || existing === undefined) return p;
    if (existing.includes('yanjian_id: "' + record.id + '"') || existing.includes('yanjian_id: ' + record.id)) return p;
  }
  return dir + '/' + record.id + '-' + shortId + '.md';
}
