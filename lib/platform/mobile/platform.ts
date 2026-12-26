import type { LocalStore, Platform } from '../types.ts';
import type { SyncLock } from '../locks.ts';
import { createConnectionConfigStore } from '../../app/connection-config.ts';
import type { StorageLike, AppConfigDefaults } from '../../app/types.ts';
import { createNativeFetch } from './http.ts';
import type { BridgeCallFn } from './bridge.ts';
import { createQaGuardedFetch } from './qa-guard.ts';
import { createMobileNotificationPort } from './notifications.ts';
import {
  createMobileCredentialStore,
  type MobileCredentialStore,
} from './credentials.ts';

export const DEFAULT_GATEWAY_ORIGIN = 'https://research-desk.yanjian-lab.workers.dev';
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
    const gw = configStore.getGatewayUrl() || DEFAULT_GATEWAY_ORIGIN;
    return ['https://api.github.com', 'https://api.zotero.org', gw];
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
    downloadFile(name: string, contents: string, type = 'application/json') {
      const clean = name.replace(/[^\w.-]/g, '_').slice(0, 80) || 'yanjian-export.json';
      void deps
        .bridgeCall('exportText', {
          filename: clean,
          content: contents,
          mimeType: type,
        })
        .catch(() => undefined);
    },
    syncLock: createMobileSyncLock(),
    now: () => Date.now(),
    notifications: createMobileNotificationPort(deps.bridgeCall),
  };

  return { platform, credentials, flushCredentials: () => credentials.flush() };
}
