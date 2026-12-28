import { createIndexedDbStore } from './web-store.ts';
import { createLocalStorageJournal } from './unsynced-journal.ts';
import { createWorkspaceEvents } from './events.ts';
import type { StorageLike } from './credentials.ts';
import type { LocalStore } from './types.ts';

// Unbound v1 data remains accessible locally. No workspace adopts it by inference.
export function createDeviceWorkspace(
  dbName: string,
  storage: StorageLike | undefined,
  key = '',
): LocalStore {
  const suffix = key ? ':' + key : '';
  const events = createWorkspaceEvents('yanjian-changes-v1' + suffix);
  const store = createIndexedDbStore({
    dbName: dbName + suffix,
    ...(storage
      ? {
          journal: createLocalStorageJournal(
            storage,
            'yanjian.unsynced.journal.v1' + suffix,
          ),
        }
      : {}),
    events,
  });
  return {
    ...store,
    close() {
      store.close();
      events.close();
    },
  };
}
