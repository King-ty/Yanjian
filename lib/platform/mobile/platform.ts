import type { LocalStore, Platform } from '../types.ts';
import type { SyncLock } from '../locks.ts';
import { createConnectionConfigStore } from '../../app/connection-config.ts';
import type { StorageLike, AppConfigDefaults } from '../../app/types.ts';
import { createNativeFetch } from './http.ts';
import { MobileBridgeError, type BridgeCallFn } from './bridge.ts';
import { createQaGuardedFetch } from './qa-guard.ts';
import { createMobileNotificationPort } from './notifications.ts';
import {
  createMobileCredentialStore,
  type MobileCredentialStore,
} from './credentials.ts';

const ALLOWED_OPEN_SCHEMES = new Set(['https:', 'zotero:', 'obsidian:']);

function createMobileSyncLock(): SyncLock {
  let chain: Promise<unknown> = Promise.resolve();
  return {
    run<T>(work: () => Promise<T>): Promise<T> {
      const next = chain.then(() => work());
      chain = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };
}

export async function createMobilePlatform(deps: {
  workspace: LocalStore;
  bridgeCall: BridgeCallFn;
  storage: StorageLike;
  configDefaults?: AppConfigDefaults;
  qaAllowedRepo?: string;
  randomUUID?: () => string;
}): Promise<{
  platform: Platform;
  credentials: MobileCredentialStore;
  flushCredentials: () => Promise<void>;
}> {
  const configStore = createConnectionConfigStore(
    deps.storage,
    deps.configDefaults || {},
  );
  const getAllowedOrigins = () => {
    const gw = configStore.getGatewayUrl();
    return ['https://api.github.com', 'https://api.zotero.org', ...(gw ? [gw] : [])];
  };
  const nativeFetch = createNativeFetch({
    bridgeCall: deps.bridgeCall,
    getAllowedOrigins,
  });
  const fetchImpl = deps.qaAllowedRepo
    ? createQaGuardedFetch(nativeFetch, () => deps.qaAllowedRepo as string)
    : nativeFetch;
  const credentials = await createMobileCredentialStore({
    bridgeCall: deps.bridgeCall,
    ...(deps.randomUUID ? { randomUUID: deps.randomUUID } : {}),
  });

  const platform: Platform = {
    kind: 'mobile',
    workspace: deps.workspace,
    credentials,
    fetch: fetchImpl,
    openExternal(url: string) {
      let proto = '';
      try {
        proto = new URL(url).protocol.toLowerCase();
      } catch {
        proto = '';
      }
      if (!ALLOWED_OPEN_SCHEMES.has(proto)) return;
      void deps.bridgeCall('openExternal', { url }).catch(() => undefined);
    },
    async downloadFile(name: string, contents: string, type = 'application/json') {
      const clean = name.replace(/[^\w.-]/g, '_').slice(0, 80) || 'yanjian-export.json';
      // Refuse oversized payloads before they hit the native message limit.
      if (contents.length > 5 * 1024 * 1024) throw new Error('Backup too large');
      try {
        await deps.bridgeCall(
          'exportText',
          { filename: clean, content: contents, mimeType: type },
          { timeoutMs: 5 * 60_000 },
        );
      } catch (error) {
        if (error instanceof MobileBridgeError && error.code === 'cancelled') return;
        throw error;
      }
    },
    syncLock: createMobileSyncLock(),
    now: () => Date.now(),
    notifications: createMobileNotificationPort(deps.bridgeCall),
  };

  return { platform, credentials, flushCredentials: () => credentials.flush() };
}
