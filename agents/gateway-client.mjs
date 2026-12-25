// CLI / MCP client for the slim Yanjian HTTP gateway using a scoped Agent token.
// Configured via YANJIAN_GATEWAY_URL and YANJIAN_AGENT_TOKEN. Never prints token on errors.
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
  let res;
  try {
    res = await fetcher(cfg.base + '/api/agent/v1' + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(25000),
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer ' + cfg.token,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    check(false, 'Could not reach the Yanjian gateway. Check network and gateway URL.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* ignore non-JSON error body */ }
  if (!res.ok) {
    const detail = data && typeof data.error === 'string' ? data.error.replace(/[\r\n]/g, ' ').slice(0, 140) : '';
    const statusLabel = res.status === 401 ? 'Agent token invalid or expired' : res.status === 403 ? 'Agent token scope forbidden' : 'Gateway request failed (HTTP ' + res.status + ')';
    check(false, detail ? `${statusLabel}: ${detail}` : statusLabel);
  }
  check(data && typeof data === 'object' && !Array.isArray(data), 'Gateway returned unexpected response format.');
  return data;
}

export async function invokeGateway(command, input, cfg, fetcher = fetch) {
  if (command === 'interests') return gwRequest(cfg, '/interests', 'GET', undefined, fetcher);
  if (command === 'list') {
    const { offset = 0, limit = 10 } = input;
    return gwRequest(cfg, `/records?offset=${offset}&limit=${limit}`, 'GET', undefined, fetcher);
  }
  if (command === 'search') {
    const { query, offset = 0, limit = 10 } = input;
    return gwRequest(cfg, `/records?q=${encodeURIComponent(query)}&offset=${offset}&limit=${limit}`, 'GET', undefined, fetcher);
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
