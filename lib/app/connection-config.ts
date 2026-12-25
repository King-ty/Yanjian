import type { AppConfigDefaults, ConnectionConfig, StorageLike } from './types.ts';

const CONN_KEY = 'yanjian.connection.v1';
const GW_KEY = 'yanjian.gateway.url.v1';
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

  function readGatewayUrl(): string {
    try {
      const saved = storage.getItem(GW_KEY);
      if (saved !== null) return saved;
    } catch {
      // ignore storage failure
    }
    return (defaults.gatewayUrl || '').trim();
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
    getGatewayUrl: readGatewayUrl,
    setGatewayUrl(url: string) {
      try {
        storage.setItem(GW_KEY, url);
      } catch {
        // ignore
      }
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
