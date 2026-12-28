import type { Platform } from '../platform/types.ts';
import { createMemoryLocalStore } from '../platform/memory-store.ts';
import { createCredentialStore } from '../platform/credentials.ts';
import type { StorageLike } from '../platform/credentials.ts';
import { createAppFacade } from './app-facade.ts';
import {
  withNoopNotificationApi,
  type Controller,
} from './notification-coordinator.ts';
import type { AppearanceApi } from './appearance-coordinator.ts';
import { seedDemoStore } from './demo-data.ts';
import type { Locale } from '../i18n/locale.ts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

export interface DemoSessionHandle {
  controller: Controller;
  stop: () => void;
}

export async function createDemoSessionHandle(deps: {
  appearance: AppearanceApi;
  openExternal: (url: string) => void;
  locale: Locale;
  now?: () => number;
}): Promise<DemoSessionHandle> {
  const store = createMemoryLocalStore();
  const credStore = createCredentialStore({
    local: createMemoryStorage(),
    session: createMemoryStorage(),
  });
  const offlineFetch: typeof fetch = async () => {
    throw new Error('network_failed');
  };
  const platform: Platform = {
    kind: 'web',
    workspace: store,
    credentials: credStore,
    fetch: offlineFetch,
    openExternal: deps.openExternal,
    downloadFile: () => {},
    syncLock: { run: (fn) => fn() },
    now: deps.now || (() => Date.now()),
  };

  await seedDemoStore(store, platform.now(), deps.locale === 'en');

  const facade = createAppFacade({
    platform,
    storage: createMemoryStorage(),
    sessionStorage: createMemoryStorage(),
  });
  const stopFacade = await facade.start();

  const controller = Object.assign(withNoopNotificationApi(facade), {
    observeAppearance: deps.appearance.observeAppearance,
    getAppearanceState: deps.appearance.getAppearanceState,
    setLanguagePreference: deps.appearance.setLanguagePreference,
    setThemePreference: deps.appearance.setThemePreference,
  }) as Controller;

  return {
    controller,
    stop() {
      stopFacade();
      store.close();
    },
  };
}
