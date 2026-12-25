import {
  createCredentialStore,
  type CredentialPort,
  type StorageLike,
} from './credentials.ts';

export function createBrowserCredentialStore(): CredentialPort {
  const memLocal: StorageLike & { data: Map<string, string> } = {
    data: new Map(),
    getItem(k) {
      return this.data.get(k) ?? null;
    },
    setItem(k, v) {
      this.data.set(k, v);
    },
    removeItem(k) {
      this.data.delete(k);
    },
  };
  const hasWindow = typeof window !== 'undefined';
  return createCredentialStore({
    local: hasWindow ? window.localStorage : memLocal,
    session: hasWindow
      ? window.sessionStorage
      : { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    addStorageListener: hasWindow
      ? (cb) => {
          const handler = (e: StorageEvent) => cb(e.key);
          window.addEventListener('storage', handler);
          return () => window.removeEventListener('storage', handler);
        }
      : undefined,
  });
}
