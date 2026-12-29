export class LockBusyError extends Error {
  constructor(message = 'Another tab is syncing right now') {
    super(message);
    this.name = 'LockBusyError';
  }
}

export interface SyncLock {
  forWorkspace?(key: string): SyncLock;
  run<T>(work: () => Promise<T>): Promise<T>;
}

interface LockManagerLike {
  request<T>(
    name: string,
    options: { mode: 'exclusive'; ifAvailable: true },
    callback: (lock: unknown | null) => Promise<T>,
  ): Promise<T>;
}

export function createNavigatorLock(
  name = 'yanjian-github-sync',
  manager?: LockManagerLike | null,
): SyncLock {
  return {
    forWorkspace: (key) => createNavigatorLock(name + ':' + key, manager),
    async run<T>(work: () => Promise<T>): Promise<T> {
      const mgr =
        manager !== undefined
          ? manager
          : ((globalThis as { navigator?: { locks?: LockManagerLike } }).navigator
              ?.locks ?? null);
      if (!mgr) {
        // Fallback to an in-page exclusive chain when Web Locks are unavailable.
        return memoryFallback(name, work);
      }
      return mgr.request(
        name,
        { mode: 'exclusive', ifAvailable: true },
        async (lock) => {
          if (!lock) throw new LockBusyError();
          return work();
        },
      );
    },
  };
}

const chains = new Map<string, Promise<unknown>>();

function memoryFallback<T>(name: string, work: () => Promise<T>): Promise<T> {
  const prev = chains.get(name) || Promise.resolve();
  const next = prev.then(work);
  function release() {
    if (chains.get(name) === tail) chains.delete(name);
  }
  const tail = next.then(release, release);
  chains.set(name, tail);
  return next;
}
