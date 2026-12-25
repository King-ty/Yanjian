import {shaOK, StorageError} from './storage.mjs';
import {validRecord, idOK, sameEntry} from './records.mjs';
import {marker} from './reports.mjs';
import {boundedText} from './http-body.mjs';
import {digestToken} from './auth.mjs';
import {
  STATUSES, TASK_RE, QueryError, statusSets, statusOf, validIsoDate, plainObject,
  paginateCandidates, decodeCursor,
} from './candidates.mjs';
import {
  readInboxReportEntries, readInboxAliases, githubReportLoader, findGitHubCandidateById,
  makeGitTreeGetter,
} from './inbox.mjs';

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
  if (request.headers.get('Origin') !== config.origin) {
    throw new HttpError(403, 'Same-origin request required');
  }
}

async function readJsonBody(request, maxBytes = MAX_JSON) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'JSON required');
  }
  let text;
  try {
    text = await boundedText(request, maxBytes);
  } catch (e) {
    throw new HttpError(e instanceof RangeError ? 413 : 400, e instanceof RangeError ? 'Body too large' : 'Invalid body');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

export async function handleV1(ctx) {
  const {request, url, path, auth, config, vault, storage, fetchGitHub, headers, send, fail} = ctx;
  try {
    if (path === '/api/v1/inbox') {
      if (request.method !== 'GET') return fail(405, 'Method not allowed');
      const status = url.searchParams.get('status') || 'all';
      const date = url.searchParams.get('date') || '';
      const task = url.searchParams.get('task') || '';
      const q = url.searchParams.get('q') || '';
      const cursor = url.searchParams.get('cursor') || '';
      const limit = Number(url.searchParams.get('limit') ?? 20);
      if (!STATUSES.includes(status) || (date && !validIsoDate(date)) || (task && !TASK_RE.test(task)) ||
          q.length > 80 || !Number.isInteger(limit) || limit < 1 || limit > 50 || cursor.length > 256 ||
          decodeCursor(cursor) === null) {
        return fail(400, 'Invalid query parameters');
      }
      const sha = await storage.head();
      const getTree = makeGitTreeGetter(fetchGitHub, headers, config);
      const [files, aliases, snap] = await Promise.all([
        readInboxReportEntries(fetchGitHub, headers, config, sha, getTree),
        readInboxAliases(fetchGitHub, headers, config, sha, getTree),
        storage.snapshot(sha),
      ]);
      const loadItems = githubReportLoader({github: fetchGitHub, headers, config, aliases, sets: statusSets(snap.data)});
      const page = await paginateCandidates(files, loadItems, {status, date, task, q, limit, cursor});
      return send(200, {sha, ...page});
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
      const extraKeys = action === 'accept' ? ['kind', 'links', 'title', 'topic', 'body', 'url'] : [];
      if (!exactKeys(input, ['sha', 'id', 'action', ...extraKeys], ['sha', 'id', 'action'])) {
        return fail(400, 'Unexpected fields for action');
      }
      if (input.kind !== undefined && !['paper', 'question', 'note', 'idea'].includes(input.kind)) {
        return fail(400, 'Invalid kind');
      }
      if (input.links !== undefined &&
          (!Array.isArray(input.links) || input.links.length > 32 || !input.links.every(idOK) ||
           new Set(input.links).size !== input.links.length)) {
        return fail(400, 'Invalid links');
      }
      for (const k of ['title', 'topic', 'body', 'url']) {
        if (input[k] !== undefined && typeof input[k] !== 'string') return fail(400, 'Invalid field ' + k);
      }

      const result = await storage.applyChange({
        sha: input.sha,
        build: async current => {
          const sets = statusSets(current.data);
          const aliases = await readInboxAliases(fetchGitHub, headers, config, current.sha);
          const item = await findGitHubCandidateById(
            fetchGitHub, headers, config, current.sha, input.id, aliases, sets);
          if (!item) throw new HttpError(404, 'Candidate not found');
          const dismissedArr = Array.isArray(current.data.dismissed) ? current.data.dismissed : [];
          const isDismissed = dismissedArr.includes(item.id);
          const isAccepted = current.data.entries.some(e => e.id === item.id);

          if (action === 'dismiss') {
            if (isDismissed) return null;
            return {next: {...current.data, dismissed: [...dismissedArr, item.id]}, changedId: null};
          }
          if (action === 'restore') {
            if (!isDismissed) return null;
            return {next: {...current.data, dismissed: dismissedArr.filter(x => x !== item.id)}, changedId: null};
          }
          // accept: never overwrite an already-accepted formal record.
          if (isAccepted) return null;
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
          if (isDismissed) next.dismissed = dismissedArr.filter(x => x !== item.id);
          return {next, changedId: record.id};
        },
      });
      const nextStatus = statusOf(input.id, statusSets(result.data));
      return send(200, {
        sha: result.sha, id: input.id, status: nextStatus,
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
      return send(200, {
        sha: result.sha, entry: input.entry, unchanged: result.unchanged,
        data: result.data, partial: result.partial,
      });
    }

    if (path === '/api/v1/tokens') {
      // API tokens can never mint, list or revoke other tokens.
      if (auth.bearer || !auth.token) {
        return fail(403, 'Token management requires a browser session');
      }
      if (request.method === 'GET') {
        const tokens = await vault.listApiTokens();
        return send(200, {
          tokens: tokens.map(t => ({
            id: t.id, label: t.label, createdAt: t.createdAt,
            expiresAt: t.expires ? new Date(t.expires).toISOString() : null,
          })),
        });
      }
      assertCsrf(request, config, auth);
      if (request.method === 'POST') {
        const input = await readJsonBody(request, 8192);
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
        // Store owner's GitHub OAuth token encrypted alongside token metadata so
        // bearer requests can read/write GitHub through the same storage layer.
        await vault.createApiToken(id, {label, createdAt: now, githubToken: auth.token}, expires);
        return send(201, {token, id, label, expiresAt: new Date(expires).toISOString()});
      }
      if (request.method === 'DELETE') {
        const input = await readJsonBody(request, 8192);
        if (!exactKeys(input, ['id']) || typeof input.id !== 'string' || !/^[\w-]{43}$/.test(input.id)) {
          return fail(400, 'Invalid token id');
        }
        await vault.dropApiToken(input.id);
        return send(200, {ok: true, id: input.id});
      }
      return fail(405, 'Method not allowed');
    }

    return fail(404, 'Not found');
  } catch (error) {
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
    if (error instanceof SyntaxError) return fail(502, 'Upstream response invalid');
    const st = error?.status;
    return fail(Number.isInteger(st) && st >= 400 && st <= 599 ? st : 502, 'Request failed');
  }
}
