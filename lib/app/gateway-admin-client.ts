import { fetchWithInit } from '../utils/http.ts';
import type { AgentTokenRow, MintedAgentToken } from './types.ts';

export function createGatewayAdminClient(deps: {
  fetchImpl: typeof fetch;
  getGatewayUrl: () => string;
  getOwnerToken: () => string;
}) {
  async function request<T>(path: string, method: string, body?: unknown): Promise<T> {
    const gw = deps.getGatewayUrl().trim().replace(/\/+$/, '');
    if (!gw) throw new Error('请先填写兼容网关地址');
    const ownerToken = deps.getOwnerToken();
    if (!ownerToken) {
      throw new Error('请先通过 GitHub 连接（PAT 或一键登录）后再管理 Agent 口令');
    }

    let res: Response;
    try {
      res = await fetchWithInit(deps.fetchImpl, gw + path, {
        method,
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer ' + ownerToken,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        cache: 'no-store',
      });
    } catch {
      throw new Error('无法连接兼容网关，请确认网关地址可访问且已部署最新版本');
    }

    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      // Non-JSON error body: fall through to generic status message.
    }
    if (!res.ok) {
      const msg =
        typeof data.error === 'string'
          ? data.error.slice(0, 200)
          : 'HTTP ' + res.status;
      throw new Error(msg);
    }
    return data as unknown as T;
  }

  return {
    async listAgentTokens(): Promise<AgentTokenRow[]> {
      const r = await request<{ tokens?: AgentTokenRow[] }>(
        '/auth/agent-tokens',
        'GET',
      );
      return Array.isArray(r.tokens) ? r.tokens : [];
    },

    async mintAgentToken(agent: string, days: number): Promise<MintedAgentToken> {
      return request<MintedAgentToken>('/auth/agent-tokens', 'POST', {
        agent,
        days,
      });
    },

    async revokeAgentToken(id: string): Promise<void> {
      await request('/auth/agent-tokens', 'DELETE', { id });
    },
  };
}
