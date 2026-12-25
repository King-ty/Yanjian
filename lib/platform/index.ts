import type { Platform } from './types.ts';
import { createBrowserCredentialStore } from './browser-credentials.ts';
export type { Platform } from './types.ts';
import { createIndexedDbStore } from './web-store.ts';
import { createWorkspaceEvents } from './events.ts';
import { createLocalStorageJournal } from './unsynced-journal.ts';
import { createNavigatorLock } from './locks.ts';

let cachedPlatform: Platform | null = null;

export function createWebPlatform(overrides: Partial<Platform> = {}): Platform {
  const events = createWorkspaceEvents();
  const journal =
    typeof window !== 'undefined'
      ? createLocalStorageJournal(window.localStorage)
      : undefined;
  const workspace =
    overrides.workspace ||
    createIndexedDbStore({
      dbName: 'yanjian-local-v1',
      ...(journal ? { journal } : {}),
      events: {
        announce: () => events.announce(),
        subscribe: (fn) => events.subscribe(fn),
      },
    });
  const credentials = overrides.credentials || createBrowserCredentialStore();
  return {
    kind: 'web',
    workspace,
    credentials,
    fetch: overrides.fetch || ((input, init) => fetch(input, init)),
    openExternal:
      overrides.openExternal ||
      ((url) => {
        if (typeof window !== 'undefined') {
          if (url.startsWith('obsidian://') || url.startsWith('zotero://')) {
            window.location.href = url;
          } else {
            window.open(url, '_blank', 'noopener,noreferrer');
          }
        }
      }),
    downloadFile:
      overrides.downloadFile ||
      ((name, contents, type = 'application/json') => {
        if (typeof document === 'undefined') return;
        const url = URL.createObjectURL(new Blob([contents], { type }));
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }),
    syncLock: overrides.syncLock || createNavigatorLock(),
    now: overrides.now || (() => Date.now()),
  };
}

export function getPlatform(): Platform {
  if (!cachedPlatform) cachedPlatform = createWebPlatform();
  return cachedPlatform;
}

export function setPlatformForTests(p: Platform | null): void {
  cachedPlatform = p;
}
