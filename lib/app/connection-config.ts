import type { AppConfigDefaults, ConnectionConfig, StorageLike } from './types.ts';

const CONN_KEY = 'yanjian.connection.v1';
// v1 was written even when the user only saved a PAT. Never infer consent from it.
const GW_KEY = 'yanjian.gateway.approved.v2';
const OLD_GW_KEY = 'yanjian.gateway.url.v1';

export function normalizeGatewayUrl(input: string): string {
  const raw = input.trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('网关地址需为 https:// 开头');
  }
  const local =
    url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  if (
    (!local && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    /[?#\\\s]/.test(raw)
  ) {
    throw new Error('网关地址需为 https:// 开头');
  }
  return url.href.replace(/\/+$/, '');
}

const AUTOSYNC_KEY = 'yanjian.autosync.enabled.v1';

export function createConnectionConfigStore(
  storage: StorageLike,
  defaults: AppConfigDefaults = {},
) {
  function readConnection(): ConnectionConfig {
    try {
      const raw = storage.getItem(CONN_KEY);
      if (raw) {
        const p = JSON.parse(raw) as Partial<ConnectionConfig>;
        return {
          ownerRepo: typeof p.ownerRepo === 'string' ? p.ownerRepo : '',
          branch: typeof p.branch === 'string' && p.branch ? p.branch : 'main',
          ...(typeof p.expectedRepoId === 'number'
            ? { expectedRepoId: p.expectedRepoId }
            : {}),
        };
      }
    } catch {
      // Corrupt or unavailable storage falls back to defaults.
    }
    return { ownerRepo: defaults.ownerRepo || '', branch: 'main' };
  }

  function readGatewayUrl(key = GW_KEY): string {
    try {
      const saved = storage.getItem(key);
      return saved ? normalizeGatewayUrl(saved) : '';
    } catch {
      return '';
    }
  }

  function readAutoSyncEnabled(): boolean {
    try {
      return storage.getItem(AUTOSYNC_KEY) !== '0';
    } catch {
      return true;
    }
  }

  return {
    getConnection: readConnection,
    setConnection(next: ConnectionConfig) {
      try {
        storage.setItem(CONN_KEY, JSON.stringify(next));
      } catch {
        // Keep in-memory config in caller even if persistence unavailable.
      }
    },
    getGatewayUrl: () => readGatewayUrl(),
    getLegacyGatewayUrl: () => readGatewayUrl(OLD_GW_KEY),
    setGatewayUrl(url: string) {
      const next = url.trim() ? normalizeGatewayUrl(url) : '';
      if (next) storage.setItem(GW_KEY, next);
      else storage.removeItem(GW_KEY);
      storage.removeItem(OLD_GW_KEY);
      return next;
    },
    getAutoSyncEnabled: readAutoSyncEnabled,
    setAutoSyncEnabled(enabled: boolean) {
      try {
        storage.setItem(AUTOSYNC_KEY, enabled ? '1' : '0');
      } catch {
        // ignore
      }
    },
  };
}
