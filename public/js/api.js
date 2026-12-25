export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const statusMessages = {
  400: '内容或参数未通过校验，请检查输入。',
  403: '当前无访问权限或来源校验未通过。',
  404: '未找到对应的记录或候选。',
  409: '仓库刚刚有更新，版本已过期。',
  413: '内容超过存储大小限制。',
  415: '请求格式需要为 JSON。',
  503: '服务暂不可用，请稍后重试。',
};

export function createApi(fetchImpl) {
  async function request(path, options = {}) {
    const signal = options.signal || AbortSignal.timeout(30000);
    const response = await fetchImpl(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      ...options,
      signal,
    });
    if (response.status === 401) throw new ApiError(401, '登录已过期，请重新登录。');
    if (!response.ok) {
      let detail = '';
      try { detail = (await response.json())?.error || ''; } catch {}
      throw new ApiError(response.status, detail && response.status < 500 ? detail : (statusMessages[response.status] || '仓库请求失败，请稍后重试。'));
    }
    if (response.status === 204) return {};
    return response.json();
  }

  const post = (path, method, body) => request(path, {
    method,
    headers: {'Content-Type': 'application/json', 'X-Research-Desk': '1'},
    body: JSON.stringify(body || {}),
  });

  return {
    getDesk: () => request('/api/desk', {method: 'GET'}),
    getRecord: (id, rev) => request('/api/records/' + encodeURIComponent(id) + '?rev=' + encodeURIComponent(rev), {method: 'GET'}),
    getInbox({status = 'pending', task = '', source = '', q = '', limit = 20, cursor = '', signal} = {}) {
      const params = new URLSearchParams({status, limit: String(limit)});
      if (task) params.set('task', task);
      if (source) params.set('source', source);
      if (q) params.set('q', q);
      if (cursor) params.set('cursor', cursor);
      return request('/api/v1/inbox?' + params.toString(), {method: 'GET', ...(signal ? {signal} : {})});
    },
    decide: payload => post('/api/v1/inbox/decisions', 'POST', payload),
    putRecord: (entry, sha) => post('/api/v1/records', 'PUT', {sha, entry}),
    listTokens: () => request('/api/v1/tokens', {method: 'GET'}),
    createToken: (label, days) => post('/api/v1/tokens', 'POST', {label, days}),
    revokeToken: id => post('/api/v1/tokens', 'DELETE', {id}),
    listAgentTokens: () => request('/api/v1/agent-tokens', {method: 'GET'}),
    createAgentToken: (agent, days) => post('/api/v1/agent-tokens', 'POST', {agent, days}),
    revokeAgentToken: id => post('/api/v1/agent-tokens', 'DELETE', {id}),
    getIntegrationStatus: () => request('/api/v1/integrations/status', {method: 'GET'}),
    saveZoteroConfig: payload => post('/api/v1/integrations/zotero/config', 'POST', payload),
    clearZoteroConfig: () => post('/api/v1/integrations/zotero/config', 'DELETE', {}),
    getZoteroCollections: () => request('/api/v1/integrations/zotero/collections', {method: 'GET'}),
    pushZotero: recordId => post('/api/v1/integrations/zotero/push', 'POST', {recordId}),
    checkZotero: urls => post('/api/v1/integrations/zotero/check', 'POST', {urls}),
    saveObsidianConfig: payload => post('/api/v1/integrations/obsidian/config', 'POST', payload),
    clearObsidianConfig: () => post('/api/v1/integrations/obsidian/config', 'DELETE', {}),
    pushObsidian: recordId => post('/api/v1/integrations/obsidian/push', 'POST', {recordId}),
  };
}
