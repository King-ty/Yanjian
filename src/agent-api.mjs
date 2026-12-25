// Scoped Agent HTTP API (/api/agent/v1).
// Agent Tokens (Bearer) can ONLY reach this prefix (enforced in worker.mjs) and these
// endpoints NEVER write formal records or non-agent inbox files.
import {StorageError} from './storage.mjs';
import {searchIndexEntries, idOK} from './records.mjs';
import {reportLimit, validURL} from './reports.mjs';
import {QueryError} from './candidates.mjs';
import {checkCandidatesAgainst} from './dedup.mjs';
import {parseFeedback, FEEDBACK_PATH} from './feedback.mjs';
import {buildSubmission, submissionIds, SubmitError} from './submissions.mjs';
import {fetchCandidateFeed} from './v1.mjs';

function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every(k => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

class HttpFail extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function readBodyLimited(request, limit) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpFail(415, 'JSON required');
  }
  let text;
  const reader = request.body?.getReader();
  if (!reader) throw new HttpFail(400, 'Body required');
  const parts = [];
  let size = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new HttpFail(413, 'Body too large'); }
    parts.push(value);
  }
  const blob = new Uint8Array(size);
  let off = 0;
  for (const p of parts) { blob.set(p, off); off += p.byteLength; }
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(blob); }
  catch { throw new HttpFail(400, 'UTF-8 required'); }
  try { return JSON.parse(text); } catch { throw new HttpFail(400, 'Invalid JSON'); }
}

export async function handleAgentApi(ctx) {
  const {request, url, path, auth, config, storage, fetchGitHub, headers, send, fail} = ctx;
  const deps = {fetchGitHub, headers, config, storage};

  try {
    if (path === '/api/agent/v1/interests' && request.method === 'GET') {
      const sha = await storage.head();
      const md = await storage.readRawAt('interests.md', sha, 256 * 1024);
      if (md === null) return fail(404, 'Missing interests.md');
      return send(200, {markdown: md, sha});
    }

    if (path === '/api/agent/v1/records' && request.method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 10);
      if (q.length > 256 || !Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
        return fail(400, 'Invalid pagination or query');
      }
      const snap = await storage.snapshot();
      return send(200, {...searchIndexEntries({...snap.data, partial: snap.partial}, q, offset, limit), sha: snap.sha});
    }

    if (path.startsWith('/api/agent/v1/records/') && request.method === 'GET') {
      const id = decodeURIComponent(path.slice('/api/agent/v1/records/'.length));
      if (!idOK(id)) return fail(400, 'Invalid record ID');
      const sha = await storage.head();
      const {entry} = await storage.detail(id, sha);
      return send(200, {entry, sha});
    }

    if (path === '/api/agent/v1/inbox' && request.method === 'GET') {
      const status = url.searchParams.get('status') || 'all';
      const date = url.searchParams.get('date') || '';
      const task = url.searchParams.get('task') || '';
      const source = url.searchParams.get('source') || '';
      const q = url.searchParams.get('q') || '';
      const cursor = url.searchParams.get('cursor') || '';
      const limit = Number(url.searchParams.get('limit') ?? 20);
      if (status.length > 12 || date.length > 10 || task.length > 40 || source.length > 32 || q.length > 80 || cursor.length > 256 ||
          !Number.isInteger(limit) || limit < 1 || limit > 50) return fail(400, 'Invalid inbox query');
      try {
        const page = await fetchCandidateFeed(deps, {status, date, task, source, q, limit, cursor});
        return send(200, page);
      } catch (e) {
        if (e instanceof QueryError) return fail(400, e.message);
        throw e;
      }
    }

    if (path === '/api/agent/v1/feedback' && request.method === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? 30);
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || q.length > 80) return fail(400, 'Invalid feedback query');
      const sha = await storage.head();
      const ledger = parseFeedback(await storage.readRawAt(FEEDBACK_PATH, sha, 1024 * 1024));
      const list = q ? ledger.items.filter(x => [x.title, x.url, x.topic, x.reason, x.task].join(' ').toLowerCase().includes(q)) : ledger.items;
      return send(200, {items: list.slice(0, limit), total: list.length, sha});
    }

    if (path === '/api/agent/v1/check' && request.method === 'POST') {
      if (!auth.bearer && request.headers.get('Origin') !== config.origin) return fail(403, 'Same-origin required');
      const body = await readBodyLimited(request, 64 * 1024);
      let items = null;
      if (body && Array.isArray(body.items)) items = body.items;
      else if (body && Array.isArray(body.urls)) items = body.urls.map(u => ({url: u}));
      if (!items || items.length < 1 || items.length > 20) return fail(400, 'items must have 1–20 entries');
      const norm = items.map(x => {
        if (!x || typeof x !== 'object') throw new HttpFail(400, 'Invalid item');
        const u = typeof x.url === 'string' ? x.url : '';
        const t = typeof x.title === 'string' ? x.title : '';
        if ((u && !validURL(u)) || u.length > 2048 || t.length > 240 || (!u && !t)) throw new HttpFail(400, 'Invalid url or title');
        return {url: u, title: t};
      });

      const sha = await storage.head();
      const [snap, fbText] = await Promise.all([
        storage.snapshot(sha),
        storage.readRawAt(FEEDBACK_PATH, sha, 1024 * 1024),
      ]);
      const ledger = parseFeedback(fbText);
      let inboxItems = [];
      try {
        const feed = await fetchCandidateFeed(deps, {status: 'all', limit: 50, q: '', cursor: '', maxScan: 20});
        inboxItems = feed.items || [];
      } catch {}
      const results = checkCandidatesAgainst(norm, {entries: snap.data.entries, feedbackItems: ledger.items, inboxItems});
      return send(200, {sha, results});
    }

    if (path === '/api/agent/v1/submissions' && request.method === 'POST') {
      if (!auth.bearer && request.headers.get('Origin') !== config.origin) return fail(403, 'Same-origin required');
      const input = await readBodyLimited(request, 32 * 1024);
      const built = buildSubmission(input, {forcedSource: auth.agent ? auth.agentName : ''});
      const ids = await submissionIds(built);
      const created = await storage.createInboxFile(built.path, built.text);
      const savedText = await storage.readBranchFile(built.path, reportLimit);
      if (savedText === null) return fail(502, 'Could not verify submission. Retry using the same key.');
      let prev;
      try { prev = JSON.parse(savedText); } catch {}
      if (!deepEqual(prev, built.report)) {
        return fail(409, 'Candidate key already used with different content. No overwrite allowed.');
      }
      return send(created ? 201 : 200, {path: built.path, status: created ? 'created' : 'unchanged', verified: true, ids});
    }

    return fail(404, 'Not found');
  } catch (e) {
    if (e instanceof HttpFail) return fail(e.status, e.message);
    if (e instanceof SubmitError) return fail(400, e.message);
    if (e instanceof StorageError) {
      const status = [400, 401, 403, 404, 409, 413].includes(e.status) ? e.status : 502;
      const msg = status === 404 ? 'Record not found' : status === 409 ? 'Branch changed, retry or key conflict' : 'Storage request failed';
      return fail(status, msg);
    }
    return fail(502, 'Agent request failed');
  }
}
