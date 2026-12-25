import {shaOK, StorageError} from './storage.mjs';
import {validRecord, idOK, sameEntry} from './records.mjs';
import {marker} from './reports.mjs';
import {boundedText} from './http-body.mjs';
import {digestToken} from './auth.mjs';
import {
  STATUSES, TASK_RE, QueryError, statusSets, validIsoDate, plainObject,
  paginateCandidates, decodeCursor,
} from './candidates.mjs';
import {
  readInboxReportEntries, readInboxAliases, githubReportLoader, findGitHubCandidateById,
  makeGitTreeGetter,
} from './inbox.mjs';
import {
  FEEDBACK_PATH, parseFeedback, feedbackText, upsertFeedbackItem, filterFeedback,
} from './feedback.mjs';
import {canonicalKeyFor} from './dedup.mjs';
import {handleIntegrations} from './integrations-api.mjs';

const MAX_JSON = 512 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const encodeBase64Url = bytes =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const randomToken = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));

function exactKeys(obj, allowed, required = allowed) {
  return plainObject(obj) &&
    Object.keys(obj).every(k => allowed.includes(k)) &&
    required.every(k => Object.hasOwn(obj, k));
}

function assertCsrf(request, config, auth) {
  if (auth.bearer) return;
  if (request.headers.get('Origin') !== config.origin) throw new HttpError(403, 'Same-origin request required');
}

async function readJsonBody(request, maxBytes = MAX_JSON) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'JSON required');
  }
  let text;
  try { text = await boundedText(request, maxBytes); }
  catch (e) { throw new HttpError(e instanceof RangeError ? 413 : 400, e instanceof RangeError ? 'Body too large' : 'Invalid body'); }
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

async function readFeedbackLedger(storage, ref) {
  try {
    return parseFeedback(await storage.readRawAt(FEEDBACK_PATH, ref, 1024 * 1024));
  } catch {
    throw new StorageError(502);
  }
}

export async function fetchCandidateFeed(deps, queryOpts = {}) {
  const {fetchGitHub, headers, config, storage} = deps;
  const sha = await storage.head();
  const getTree = makeGitTreeGetter(fetchGitHub, headers, config);
  const [files, aliases, snap, ledger] = await Promise.all([
    readInboxReportEntries(fetchGitHub, headers, config, sha, getTree),
    readInboxAliases(fetchGitHub, headers, config, sha, getTree),
    storage.snapshot(sha),
    readFeedbackLedger(storage, sha),
  ]);
  const sets = statusSets(snap.data, ledger);
  const loadItems = githubReportLoader({github: fetchGitHub, headers, config, aliases, sets});
  const page = await paginateCandidates(files, loadItems, queryOpts);
  return {sha, ...page};
}

function mapIntegrationError(error, fail) {
  if (error instanceof HttpError) return fail(error.status, error.message);
  if (error instanceof QueryError) return fail(400, error.message);
  if (error instanceof StorageError) {
    const msg = {
      400: 'Invalid library update',
      401: 'Session expired or GitHub token rejected',
      403: 'Storage permission denied',
      409: 'Repository changed; reload and retry',
      413: 'Library exceeds size limit',
    }[error.status] || 'Storage request failed';
    return fail(error.status || 502, msg);
  }
  const st = error?.status;
  return fail(Number.isInteger(st) && st >= 400 && st <= 599 ? st : 502, 'Request failed');
}

export async function handleV1(ctx, externalDeps = {}) {
  const {request, url, path, auth, config, vault, storage, fetchGitHub, headers, send, fail} = ctx;
  try {
    if (path.startsWith('/api/v1/integrations')) {
      return await handleIntegrations({...ctx, fetchZotero: externalDeps.fetchZotero}, externalDeps);
    }

    if (path === '/api/v1/feedback' && request.method === 'GET') {
      const sha = await storage.head();
      const ledger = await readFeedbackLedger(storage, sha);
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const limit = Number(url.searchParams.get('limit') ?? 50);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200 || q.length > 80) return fail(400, 'Invalid feedback query');
      const filtered = q ? ledger.items.filter(x => [x.title, x.url, x.topic, x.reason, x.task].join(' ').toLowerCase().includes(q)) : ledger.items;
      return send(200, {sha, items: filtered.slice(0, limit), total: filtered.length});
    }

    if (path === '/api/v1/inbox') {
      if (request.method !== 'GET') return fail(405, 'Method not allowed');
      const status = url.searchParams.get('status') || 'all';
      const date = url.searchParams.get('date') || '';
      const task = url.searchParams.get('task') || '';
      const source = url.searchParams.get('source') || '';
      const q = url.searchParams.get('q') || '';
      const cursor = url.searchParams.get('cursor') || '';
      const limit = Number(url.searchParams.get('limit') ?? 20);
      if (!STATUSES.includes(status) || (date && !validIsoDate(date)) || (task && !TASK_RE.test(task)) ||
          (source && !/^[a-z0-9][a-z0-9-]{0,23}$/.test(source)) ||
          q.length > 80 || !Number.isInteger(limit) || limit < 1 || limit > 50 || cursor.length > 256 ||
          decodeCursor(cursor) === null) {
        return fail(400, 'Invalid query parameters');
      }
      const page = await fetchCandidateFeed({fetchGitHub, headers, config, storage},
        {status, date, task, source, q, limit, cursor});
      return send(200, page);
    }

    if (path === '/api/v1/inbox/decisions') {
      if (request.method !== 'POST') return fail(405, 'Method not allowed');
      assertCsrf(request, config, auth);
      const input = await readJsonBody(request, 64 * 1024);
      if (!plainObject(input) || !shaOK(input.sha) || typeof input.id !== 'string' || !marker.test(input.id)) {
        return fail(400, 'Invalid decision');
      }
      const action = input.action;
      if (!['accept', 'dismiss', 'restore'].includes(action)) return fail(400, 'Invalid action');
      const extraKeys = action === 'accept'
        ? ['kind', 'links', 'title', 'topic', 'body', 'url']
        : action === 'dismiss' ? ['reason'] : [];
      if (!exactKeys(input, ['sha', 'id', 'action', ...extraKeys], ['sha', 'id', 'action'])) {
        return fail(400, 'Unexpected fields for action');
      }
      if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > 40)) {
        return fail(400, 'Invalid reason');
      }
      if (input.kind !== undefined && !['paper', 'question', 'note', 'idea'].includes(input.kind)) return fail(400, 'Invalid kind');
      if (input.links !== undefined &&
          (!Array.isArray(input.links) || input.links.length > 32 || !input.links.every(idOK) ||
           new Set(input.links).size !== input.links.length)) return fail(400, 'Invalid links');
      for (const k of ['title', 'topic', 'body', 'url']) {
        if (input[k] !== undefined && typeof input[k] !== 'string') return fail(400, 'Invalid field ' + k);
      }

      const result = await storage.applyChange({
        sha: input.sha,
        build: async current => {
          const ledger = await readFeedbackLedger(storage, current.sha);
          const sets = statusSets(current.data, ledger);
          const aliases = await readInboxAliases(fetchGitHub, headers, config, current.sha);
          const item = await findGitHubCandidateById(fetchGitHub, headers, config, current.sha, input.id, aliases, sets);
          if (!item) throw new HttpError(404, 'Candidate not found');
          const {key, strong} = canonicalKeyFor({url: item.url, title: item.title});
          const dismissedArr = Array.isArray(current.data.dismissed) ? current.data.dismissed : [];
          const isInDismissedArr = dismissedArr.includes(item.id);
          const matchesSource = f => f.id === item.id || (strong && key && f.key === key);

          if (action === 'dismiss') {
            const cleanReason = (input.reason || '').trim();
            const curFb = ledger.items.find(f => f.id === item.id);
            const alreadyEff = item.status === 'dismissed';
            if (alreadyEff) {
              // Tag/update reason on an already-dismissed source without touching records/index.
              if (curFb && (curFb.reason || '') === cleanReason && isInDismissedArr && !input.reason) {
                return {unchanged: true, meta: {status: 'dismissed', recordId: item.recordId}};
              }
              if (!curFb && input.reason === undefined) {
                return {unchanged: true, meta: {status: 'dismissed', recordId: item.recordId}};
              }
              let nextLedger = ledger;
              if (curFb) {
                nextLedger = filterFeedback(ledger, f => f.id !== curFb.id);
                nextLedger = upsertFeedbackItem(nextLedger, {...curFb, reason: cleanReason});
              } else if (input.reason !== undefined) {
                nextLedger = upsertFeedbackItem(nextLedger, {
                  id: item.id, url: item.url || '', title: item.title, topic: item.topic || '',
                  category: item.category, task: item.task, key, reason: cleanReason, at: new Date().toISOString(),
                });
              }
              const ledgerUnchanged = JSON.stringify(nextLedger) === JSON.stringify(ledger);
              if (ledgerUnchanged && isInDismissedArr) {
                return {unchanged: true, meta: {status: 'dismissed', recordId: item.recordId}};
              }
              return {
                next: isInDismissedArr ? current.data : {...current.data, dismissed: [...dismissedArr, item.id]},
                changedId: null,
                extraFiles: {[FEEDBACK_PATH]: feedbackText(nextLedger)},
                meta: {status: 'dismissed', recordId: item.recordId},
              };
            }
            const nextLedger = upsertFeedbackItem(ledger, {
              id: item.id, url: item.url || '', title: item.title, topic: item.topic || '',
              category: item.category, task: item.task, key, reason: cleanReason, at: new Date().toISOString(),
            });
            return {
              next: {...current.data, dismissed: [...dismissedArr, item.id]},
              changedId: null,
              extraFiles: {[FEEDBACK_PATH]: feedbackText(nextLedger)},
              meta: {status: 'dismissed', recordId: item.id},
            };
          }

          if (action === 'restore') {
            const nextDismissed = dismissedArr.filter(x => x !== item.id);
            const nextLedger = filterFeedback(ledger, f => !matchesSource(f));
            const ledgerSame = JSON.stringify(nextLedger) === JSON.stringify(ledger);
            if (nextDismissed.length === dismissedArr.length && ledgerSame) {
              return {unchanged: true, meta: {status: item.status === 'accepted' ? 'accepted' : 'pending', recordId: item.recordId}};
            }
            return {
              next: {...current.data, dismissed: nextDismissed},
              changedId: null,
              extraFiles: {[FEEDBACK_PATH]: feedbackText(nextLedger)},
              meta: {status: current.data.entries.some(e => e.id === item.recordId) ? 'accepted' : 'pending', recordId: item.recordId},
            };
          }

          // accept: if source URL already in formal library, never create duplicate record.
          if (item.status === 'accepted' && item.recordId) {
            // Clean up any stale negative feedback for this source if present.
            const cleanLedger = filterFeedback(ledger, f => !matchesSource(f));
            if (JSON.stringify(cleanLedger) !== JSON.stringify(ledger) || isInDismissedArr) {
              return {
                next: {...current.data, dismissed: dismissedArr.filter(x => x !== item.id && x !== input.id)},
                changedId: null,
                extraFiles: {[FEEDBACK_PATH]: feedbackText(cleanLedger)},
                meta: {status: 'accepted', recordId: item.recordId},
              };
            }
            return {unchanged: true, meta: {status: 'accepted', recordId: item.recordId}};
          }

          const record = {
            id: item.id,
            kind: input.kind || (item.category === '论文' ? 'paper' : 'note'),
            title: input.title !== undefined ? input.title : item.title,
            topic: input.topic !== undefined ? input.topic : item.topic,
            body: input.body !== undefined ? input.body : item.body,
            url: input.url !== undefined ? input.url : item.url,
            links: input.links !== undefined ? input.links : [],
            starred: false,
            updatedAt: new Date().toISOString(),
          };
          if (!validRecord(record)) throw new HttpError(400, 'Invalid record fields');
          const next = {...current.data, entries: [...current.data.entries, record]};
          if (isInDismissedArr) next.dismissed = dismissedArr.filter(x => x !== item.id);
          const cleanLedger = filterFeedback(ledger, f => !matchesSource(f));
          const extraFiles = {};
          if (JSON.stringify(cleanLedger) !== JSON.stringify(ledger)) extraFiles[FEEDBACK_PATH] = feedbackText(cleanLedger);
          return {next, changedId: record.id, extraFiles, meta: {status: 'accepted', recordId: record.id}};
        },
      });
      const meta = result.meta || {status: 'accepted', recordId: input.id};
      return send(200, {
        sha: result.sha, id: input.id, status: meta.status, recordId: meta.recordId,
        unchanged: result.unchanged, data: result.data, partial: result.partial,
      });
    }

    if (path === '/api/v1/records') {
      if (request.method !== 'PUT') return fail(405, 'Method not allowed');
      assertCsrf(request, config, auth);
      const input = await readJsonBody(request);
      if (!exactKeys(input, ['sha', 'entry']) || !shaOK(input.sha) || !validRecord(input.entry)) {
        return fail(400, 'Invalid record payload');
      }
      const result = await storage.applyChange({
        sha: input.sha,
        build: async current => {
          const idx = current.data.entries.findIndex(e => e.id === input.entry.id);
          if (idx !== -1 && current.data.entries[idx].kind !== input.entry.kind) {
            throw new HttpError(400, 'Record kind cannot change');
          }
          if (idx !== -1 && sameEntry(current.data.entries[idx], input.entry)) return null;
          const entries = current.data.entries.slice();
          if (idx === -1) entries.push(input.entry);
          else entries[idx] = input.entry;
          return {next: {...current.data, entries}, changedId: input.entry.id};
        },
      });
      return send(200, {sha: result.sha, entry: input.entry, unchanged: result.unchanged, data: result.data, partial: result.partial});
    }

    if (path === '/api/v1/tokens' || path === '/api/v1/agent-tokens') {
      // Token management is browser-session-only; neither human nor agent tokens can mint tokens.
      if (auth.bearer || !auth.token) return fail(403, 'Token management requires a browser session');
      const isAgentTok = path === '/api/v1/agent-tokens';
      if (request.method === 'GET') {
        const rows = isAgentTok ? await vault.listAgentTokens() : await vault.listApiTokens();
        return send(200, {
          tokens: rows.map(t => ({
            id: t.id,
            ...(isAgentTok ? {agent: t.agent} : {label: t.label}),
            createdAt: t.createdAt,
            expiresAt: t.expires ? new Date(t.expires).toISOString() : null,
          })),
        });
      }
      assertCsrf(request, config, auth);
      if (request.method === 'POST') {
        const input = await readJsonBody(request, 8192);
        if (isAgentTok) {
          if (!exactKeys(input, ['agent', 'days'], ['agent'])) return fail(400, 'Invalid agent token request');
          const agent = input.agent;
          const days = input.days ?? 90;
          if (typeof agent !== 'string' || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(agent) || !Number.isInteger(days) || days < 1 || days > 365) {
            return fail(400, 'agent must be 1-24 lowercase letters/digits/hyphens; days 1-365');
          }
          const token = randomToken();
          const id = await digestToken(token);
          const now = Date.now();
          const expires = now + days * 86400000;
          await vault.createAgentToken(id, {agent, createdAt: now, githubToken: auth.token}, expires);
          return send(201, {token, id, agent, expiresAt: new Date(expires).toISOString()});
        }
        if (!exactKeys(input, ['label', 'days'], [])) return fail(400, 'Invalid token request');
        const label = input.label ?? '';
        const days = input.days ?? 30;
        if (typeof label !== 'string' || label.length > 60 || !Number.isInteger(days) || days < 1 || days > 365) {
          return fail(400, 'Invalid label or days');
        }
        const token = randomToken();
        const id = await digestToken(token);
        const now = Date.now();
        const expires = now + days * 86400000;
        await vault.createApiToken(id, {label, createdAt: now, githubToken: auth.token}, expires);
        return send(201, {token, id, label, expiresAt: new Date(expires).toISOString()});
      }
      if (request.method === 'DELETE') {
        const input = await readJsonBody(request, 8192);
        if (!exactKeys(input, ['id']) || typeof input.id !== 'string' || !/^[\w-]{43}$/.test(input.id)) {
          return fail(400, 'Invalid token id');
        }
        if (isAgentTok) await vault.dropAgentToken(input.id);
        else await vault.dropApiToken(input.id);
        return send(200, {ok: true, id: input.id});
      }
      return fail(405, 'Method not allowed');
    }

    return fail(404, 'Not found');
  } catch (error) {
    return mapIntegrationError(error, fail);
  }
}
