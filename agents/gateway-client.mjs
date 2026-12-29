// CLI / MCP client for the slim Yanjian HTTP gateway using a scoped Agent token.
// Configured via YANJIAN_GATEWAY_URL and YANJIAN_AGENT_TOKEN. Never prints token on errors.
import { parseRecordFilters } from '../lib/domain/record-query.ts';
import { check } from './store.mjs';

export function gatewayConfigFromEnv(env) {
  const url = String(env.YANJIAN_GATEWAY_URL || '').trim().replace(/\/+$/, '');
  const token = String(env.YANJIAN_AGENT_TOKEN || '').trim();
  if (!url) return null;
  check(url.startsWith('https://') || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url), 'YANJIAN_GATEWAY_URL must be https:// (or local http loopback).');
  check(url.length <= 300, 'YANJIAN_GATEWAY_URL is too long.');
  check(/^[A-Za-z0-9_-]{43}$/.test(token), 'YANJIAN_AGENT_TOKEN must be a 43-character agent token.');
  return { base: url, token };
}

async function gwRequest(cfg, path, method, body, fetcher) {
  // A single lookup can stream several index parts from a private repository.
  // Keep the original submission deadline and never replay a timed-out write.
  const indexed = path.startsWith('/records') || path.startsWith('/relations?') ||
    path.startsWith('/inbox?') || path === '/check';
  const signal = AbortSignal.timeout(indexed ? 120_000 : 25_000);
  let res;
  function checkDeadline() {
    check(!signal.aborted, path === '/submissions'
      ? 'Gateway submission timed out. Check the inbox before retrying with the same batch key.'
      : 'Gateway query timed out. Retry later or use a local checkout.');
  }
  try {
    res = await fetcher(cfg.base + '/api/agent/v1' + path, {
      method,
      redirect: 'error',
      signal,
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer ' + cfg.token,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    checkDeadline();
    check(false, 'Could not reach the Yanjian gateway. Check network and gateway URL.');
  }
  let data = null;
  try { data = await res.json(); } catch { checkDeadline(); }
  if (!res.ok) {
    const detail = data && typeof data.error === 'string' ? data.error.replace(/[\r\n]/g, ' ').slice(0, 140) : '';
    const statusLabel = res.status === 401 ? 'Agent token invalid or expired' : res.status === 403 ? 'Agent token scope forbidden' : 'Gateway request failed (HTTP ' + res.status + ')';
    check(false, detail ? `${statusLabel}: ${detail}` : statusLabel);
  }
  check(data && typeof data === 'object' && !Array.isArray(data), 'Gateway returned unexpected response format.');
  return data;
}

export async function invokeGateway(command, input, cfg, fetcher = fetch) {
  if (command === 'relations') return gwRequest(cfg,'/relations?'+new URLSearchParams(input).toString(),'GET',undefined,fetcher);
  if (command === 'interests') return gwRequest(cfg, '/interests', 'GET', undefined, fetcher);
  if (command === 'list'||command === 'search') {
    const { query, offset = 0, limit = 10, ...rest } = input;
    const params=new URLSearchParams();
    if(command==='search'){
      check(typeof query==='string'&&query.trim()&&query.length<=256,'Invalid search query.');
      params.set('q',query);
    }
    params.set('offset',String(offset));params.set('limit',String(limit));
    for(const [key,value] of Object.entries(parseRecordFilters(Object.entries(rest))))params.set(key,String(value));
    return gwRequest(cfg, '/records?'+params.toString(), 'GET', undefined, fetcher);
  }
  if (command === 'get') {
    const data = await gwRequest(cfg, `/records/${encodeURIComponent(input.id)}`, 'GET', undefined, fetcher);
    return data.entry;
  }
  if (command === 'feedback') {
    const { query = '', limit = 30 } = input;
    const params = new URLSearchParams({ limit: String(limit), q: query });
    return gwRequest(cfg, '/feedback?' + params.toString(), 'GET', undefined, fetcher);
  }
  if (command === 'inbox') {
    const { date = '', task = '', source = '', status = 'all', query = '', cursor = '', limit = 20 } = input;
    const params = new URLSearchParams({ status, q: query, limit: String(limit) });
    if (date) params.set('date', date);
    if (task) params.set('task', task);
    if (source) params.set('source', source);
    if (cursor) params.set('cursor', cursor);
    return gwRequest(cfg, '/inbox?' + params.toString(), 'GET', undefined, fetcher);
  }
  if (command === 'check') return gwRequest(cfg, '/check', 'POST', { items: input.items }, fetcher);
  if (command === 'submit') {
    return gwRequest(cfg, '/submissions', 'POST', input, fetcher);
  }
  check(false, 'Unsupported gateway command.');
}
