import {
  INTEGRATIONS_PATH, parseIntegrations, integrationsText, validObsidianConfig,
} from './integrations.mjs';
import {
  ZoteroError, verifyZoteroCredentials, fetchZoteroCollections, pushToZotero, findInZotero,
} from './zotero.mjs';
import {ObsidianError, verifyObsidianRepo, pushToObsidian} from './obsidian.mjs';
import {StorageError} from './storage.mjs';
import {idOK} from './records.mjs';
import {validURL} from './reports.mjs';
import {boundedText} from './http-body.mjs';

const keysOk = (o, allowed, req = []) => o && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).every(k => allowed.includes(k)) && req.every(k => Object.hasOwn(o, k));

async function readObsToken(vault) {
  if (typeof vault.readVaultSecret !== 'function') return null;
  const row = await vault.readVaultSecret('obsidianToken');
  return row && typeof row.token === 'string' ? row.token : null;
}
async function hasObsToken(vault) { return !!(await readObsToken(vault)); }

export async function handleIntegrations(ctx, deps) {
  const {request, path, auth, config, vault, storage, fetchGitHub, headers, send, fail} = ctx;
  const fetchZ = deps.fetchZotero || fetch;

  try {
    // Integration config & manual push touch external secrets and vault repos:
    // require owner browser session cookie (never Agent tokens or Bearer tokens).
    if (auth.bearer || !auth.token) return fail(403, 'Browser session required for integrations');
    const isWrite = request.method !== 'GET';
    if (isWrite && request.headers.get('Origin') !== config.origin) return fail(403, 'Same-origin request required');

    const readInt = async ref => {
      const text = await storage.readRawAt(INTEGRATIONS_PATH, ref, 1024 * 1024);
      try { return parseIntegrations(text); }
      catch { throw new StorageError(502); }
    };
    const writeInt = mutator => updateIntWithRetry(storage, mutator);
    const readJson = async () => {
      let text;
      try { text = await boundedText(request, 64 * 1024); }
      catch { throw new StorageError(400); }
      try { return JSON.parse(text || '{}'); }
      catch { throw new StorageError(400); }
    };
    const getSecret = async () => {
      if (typeof vault.readVaultSecret !== 'function') return null;
      return vault.readVaultSecret('zotero');
    };

    if (path === '/api/v1/integrations/status' && request.method === 'GET') {
      const sha = await storage.head();
      const int = await readInt(sha);
      const sec = await getSecret();
      const z = int.zotero;
      return send(200, {
        zotero: {
          configured: !!(sec && sec.apiKey && z && z.userId),
          userId: z?.userId || '',
          collectionKey: z?.collectionKey || '',
          autoPush: !!z?.autoPush,
        },
        obsidian: int.obsidian ? {configured: true, ...int.obsidian, tokenSaved: await hasObsToken(vault)} : {configured: false, tokenSaved: await hasObsToken(vault)},
        links: int.links || {},
      });
    }

    if (path === '/api/v1/integrations/zotero/config' && request.method === 'POST') {
      const body = await readJson();
      if (!keysOk(body, ['userId', 'apiKey', 'collectionKey', 'autoPush'])) return fail(400, 'Invalid fields');
      const sha = await storage.head();
      const int = await readInt(sha);
      const sec = await getSecret();
      const userId = body.userId !== undefined ? String(body.userId) : int.zotero?.userId;
      if (typeof userId !== 'string' || !/^[1-9]\d*$/.test(userId)) return fail(400, 'Zotero 用户 ID 需为数字');
      if (body.userId && body.userId !== int.zotero?.userId && !body.apiKey && sec?.apiKey) {
        // Re-verify existing key still belongs when user changes anyway via API call below.
      }
      const apiKey = body.apiKey || sec?.apiKey || '';
      if (!apiKey) return fail(400, '首次配置 Zotero 需要提供 API Key');
      const collectionKey = body.collectionKey !== undefined ? body.collectionKey : (int.zotero?.collectionKey || '');
      const autoPush = body.autoPush !== undefined ? !!body.autoPush : !!int.zotero?.autoPush;
      await verifyZoteroCredentials(fetchZ, userId, apiKey);
      if (collectionKey && !/^[A-Z0-9]{8}$/.test(collectionKey)) return fail(400, '收藏夹 Key 格式需为 8 位字母数字');
      await vault.saveVaultSecret('zotero', {apiKey});
      await writeInt(cur => ({...cur, zotero: {userId, collectionKey, autoPush}}));
      return send(200, {ok: true, zotero: {configured: true, userId, collectionKey, autoPush}});
    }

    if (path === '/api/v1/integrations/zotero/config' && request.method === 'DELETE') {
      if (typeof vault.dropVaultSecret === 'function') await vault.dropVaultSecret('zotero');
      await writeInt(cur => { const {zotero, ...rest} = cur; return {...rest}; });
      return send(200, {ok: true});
    }

    if (path === '/api/v1/integrations/zotero/collections' && request.method === 'GET') {
      const sha = await storage.head();
      const int = await readInt(sha);
      const sec = await getSecret();
      if (!int.zotero?.userId || !sec?.apiKey) return fail(400, '请先保存 Zotero 用户 ID 与 API Key');
      const collections = await fetchZoteroCollections(fetchZ, int.zotero.userId, sec.apiKey);
      return send(200, {collections});
    }

    if (path === '/api/v1/integrations/zotero/check' && request.method === 'POST') {
      const body = await readJson();
      if (!keysOk(body, ['urls']) || !Array.isArray(body.urls) || body.urls.length < 1 || body.urls.length > 5 ||
          !body.urls.every(u => u === '' || validURL(u))) return fail(400, 'Invalid urls');
      const sha = await storage.head();
      const int = await readInt(sha);
      const sec = await getSecret();
      if (!int.zotero?.userId || !sec?.apiKey) return send(200, {configured: false, results: []});
      const results = [];
      for (const u of body.urls) {
        if (!u) { results.push({url: u, inZotero: false, key: ''}); continue; }
        const found = await findInZotero(fetchZ, int.zotero.userId, sec.apiKey, u, '');
        results.push({url: u, inZotero: !!found, key: found?.key || ''});
      }
      return send(200, {configured: true, results});
    }

    if (path === '/api/v1/integrations/zotero/push' && request.method === 'POST') {
      const body = await readJson();
      if (!keysOk(body, ['recordId']) || !idOK(body.recordId)) return fail(400, 'Invalid recordId');
      const sha = await storage.head();
      const int = await readInt(sha);
      const sec = await getSecret();
      if (!int.zotero?.userId || !sec?.apiKey) return fail(400, '尚未配置 Zotero 集成');
      const {entry} = await storage.detail(body.recordId, sha);
      const out = await pushToZotero(fetchZ, int.zotero, sec.apiKey, entry);
      await writeInt(cur => ({
        ...cur,
        links: {...(cur.links || {}), [body.recordId]: {...(cur.links?.[body.recordId] || {}), zotero: {key: out.key}}},
      }));
      return send(200, {recordId: body.recordId, status: out.status, key: out.key, link: out.link});
    }

    if (path === '/api/v1/integrations/obsidian/config' && request.method === 'POST') {
      const body = await readJson();
      if (!keysOk(body, ['repo', 'repoId', 'branch', 'dir', 'vault', 'token'], ['repo', 'repoId', 'vault'])) return fail(400, 'Invalid fields');
      const cfg = {
        repo: body.repo,
        repoId: String(body.repoId),
        branch: body.branch || 'main',
        dir: body.dir || 'Yanjian',
        vault: body.vault,
      };
      if (!validObsidianConfig(cfg)) return fail(400, 'Obsidian 配置格式不正确（目录不可含特殊符号或 ..）');
      if (body.token !== undefined && (typeof body.token !== 'string' || body.token.length < 20 || /\s/.test(body.token))) {
        return fail(400, 'Vault GitHub Token 格式不正确');
      }
      const existingPat = await readObsToken(vault);
      const pat = body.token || existingPat || '';
      if (!pat) return fail(400, '请提供 vault 专用 GitHub Token（细粒度 PAT，仅授权该私有仓库 Contents 读写）');
      const vHeaders = {...headers, Authorization: 'Bearer ' + pat};
      await verifyObsidianRepo(fetchGitHub, vHeaders, cfg);
      await vault.saveVaultSecret('obsidianToken', {token: pat});
      await writeInt(cur => ({...cur, obsidian: cfg}));
      return send(200, {ok: true, obsidian: cfg, tokenSaved: true});
    }

    if (path === '/api/v1/integrations/obsidian/config' && request.method === 'DELETE') {
      if (typeof vault.dropVaultSecret === 'function') await vault.dropVaultSecret('obsidianToken');
      await writeInt(cur => { const {obsidian, ...rest} = cur; return {...rest}; });
      return send(200, {ok: true});
    }

    if (path === '/api/v1/integrations/obsidian/push' && request.method === 'POST') {
      const body = await readJson();
      if (!keysOk(body, ['recordId']) || !idOK(body.recordId)) return fail(400, 'Invalid recordId');
      const sha = await storage.head();
      const int = await readInt(sha);
      if (!int.obsidian) return fail(400, '尚未配置 Obsidian 集成');
      const pat = await readObsToken(vault);
      if (!pat) return fail(400, '缺少 vault 专用 GitHub Token，请重新保存 Obsidian 配置');
      const vHeaders = {...headers, Authorization: 'Bearer ' + pat};
      const snap = await storage.snapshot(sha);
      const entry = (await storage.detail(body.recordId, sha)).entry;
      const zKey = int.links?.[body.recordId]?.zotero?.key;
      const rec = zKey ? {...entry, _zoteroKey: zKey} : entry;
      const qTitles = Object.fromEntries(snap.data.entries.filter(e => e.kind === 'question').map(q => [q.id, q.title]));
      const out = await pushToObsidian(fetchGitHub, vHeaders, int.obsidian, rec, qTitles, int.links?.[body.recordId] || null);
      await writeInt(cur => ({
        ...cur,
        links: {
          ...(cur.links || {}),
          [body.recordId]: {...(cur.links?.[body.recordId] || {}), obsidian: {path: out.path, vault: out.vault}},
        },
      }));
      return send(200, out);
    }

    return fail(404, 'Not found');
  } catch (e) {
    if (e instanceof ZoteroError || e instanceof ObsidianError) return fail(e.status, e.message);
    if (e instanceof StorageError) return fail(e.status || 502, e.status === 400 ? 'Invalid request' : e.status === 409 ? 'Branch changed, retry' : 'Storage request failed');
    return fail(502, 'Integration request failed');
  }
}

async function updateIntWithRetry(storage, mutator) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const sha = await storage.head();
      return await storage.applyChange({
        sha,
        build: async current => {
          const cur = parseIntegrations(await storage.readRawAt(INTEGRATIONS_PATH, current.sha, 1024 * 1024));
          const next = mutator(cur);
          return {next: current.data, extraFiles: {[INTEGRATIONS_PATH]: integrationsText(next)}};
        },
      });
    } catch (e) {
      if (!(e instanceof StorageError) || e.status !== 409 || attempt === 1) throw e;
    }
  }
}
