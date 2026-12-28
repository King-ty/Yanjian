import type { BackupInfo, LocalSnapshot, LocalStore, SyncMeta } from './types.ts';
import type { WorkspaceState } from '../domain/workspace.ts';
import { emptyWorkspace, cloneWorkspace } from '../domain/workspace.ts';
import { createDraftSession, cloneStoredBase } from './workspace-tx.ts';
import { journalDiffAgainstState, type UnsyncedJournal } from './unsynced-journal.ts';

type StoreName =
  | 'records'
  | 'decisions'
  | 'tombstones'
  | 'reports'
  | 'kv'
  | 'meta'
  | 'backups';
const ALL_STORES: StoreName[] = [
  'records',
  'decisions',
  'tombstones',
  'reports',
  'kv',
  'meta',
  'backups',
];
const ENTITY_STORES = ['records', 'decisions', 'tombstones', 'reports'] as const;

const DEFAULT_META: SyncMeta = {
  dirtySince: null,
  unverifiedOps: [],
  notBefore: 0,
  autoBlocked: null,
};

const DEFAULT_AUX = {
  aliases: {},
  integrations: { version: 1 } as WorkspaceState['integrations'],
  interests: '# Reading interests\n',
};

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    tx.onerror = () => {};
  });
}

export function createIndexedDbStore(
  deps: {
    factory?: IDBFactory;
    dbName?: string;
    events?: { announce(): void; subscribe(listener: () => void): () => void };
    now?: () => number;
    journal?: UnsyncedJournal;
  } = {},
): LocalStore {
  const dbName = deps.dbName || 'yanjian-local-v1';
  const now = deps.now || (() => Date.now());
  let dbPromise: Promise<IDBDatabase> | null = null;
  let storeQueue: Promise<unknown> = Promise.resolve();
  let snapshot: LocalSnapshot = {
    state: emptyWorkspace(),
    base: {
      headOid: '',
      state: emptyWorkspace(),
      fileShas: {},
      fileTexts: {},
    },
    meta: { ...DEFAULT_META },
    conflicts: [],
    revision: 0,
  };
  let opened = false;
  const listeners = new Set<(s: LocalSnapshot) => void>();
  let unsubscribeEvents: (() => void) | null = null;

  function database(): Promise<IDBDatabase> {
    if (!dbPromise) {
      const factory = deps.factory || globalThis.indexedDB;
      if (!factory)
        return Promise.reject(new Error('IndexedDB unavailable in this environment'));
      const opening = new Promise<IDBDatabase>((resolve, reject) => {
        const req = factory.open(dbName, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          for (const name of ALL_STORES) {
            if (!d.objectStoreNames.contains(name)) d.createObjectStore(name);
          }
        };
        req.onsuccess = () => {
          const d = req.result;
          d.onversionchange = () => d.close();
          d.onclose = () => {
            if (dbPromise === opening) dbPromise = null;
          };
          resolve(d);
        };
        req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      });
      dbPromise = opening;
      opening.catch(() => {
        if (dbPromise === opening) dbPromise = null;
      });
    }
    return dbPromise;
  }

  async function loadFromDb(): Promise<LocalSnapshot> {
    const db = await database();
    const tx = db.transaction(ALL_STORES, 'readonly');
    const done = txDone(tx);

    const readPairs = async (name: StoreName) =>
      Promise.all([
        requestToPromise(tx.objectStore(name).getAllKeys()),
        requestToPromise(tx.objectStore(name).getAll()),
      ]);
    const [recP, decP, tombP, repP, kvP, metaP] = await Promise.all([
      readPairs('records'),
      readPairs('decisions'),
      readPairs('tombstones'),
      readPairs('reports'),
      readPairs('kv'),
      readPairs('meta'),
    ]);
    await done;

    const toRecord = <T>([ks, vs]: [IDBValidKey[], T[]]): Record<string, T> => {
      const out: Record<string, T> = {};
      for (let i = 0; i < ks.length; i++) out[String(ks[i])] = vs[i] as T;
      return out;
    };
    const toMap = ([ks, vs]: [IDBValidKey[], unknown[]]) => {
      const m = new Map<string, unknown>();
      for (let i = 0; i < ks.length; i++) m.set(String(ks[i]), vs[i]);
      return m;
    };
    const kvMap = toMap(kvP);
    const metaMap = toMap(metaP);
    const aux = {
      ...DEFAULT_AUX,
      ...(kvMap.get('aux') as Partial<typeof DEFAULT_AUX> | undefined),
    };
    const baseRaw = (kvMap.get('base') as StoredBaseLike | undefined) || undefined;
    const base = baseRaw
      ? cloneStoredBase({
          headOid: baseRaw.headOid || '',
          state: baseRaw.state || emptyWorkspace(),
          fileShas: baseRaw.fileShas,
          fileTexts: baseRaw.fileTexts,
        })
      : { headOid: '', state: emptyWorkspace(), fileShas: {}, fileTexts: {} };

    return {
      state: {
        records: toRecord(recP),
        decisions: toRecord(decP),
        tombstones: toRecord(tombP),
        reports: toRecord(repP),
        aliases: aux.aliases || {},
        integrations: aux.integrations || { version: 1 },
        interests: aux.interests ?? DEFAULT_AUX.interests,
      },
      base,
      meta: {
        ...DEFAULT_META,
        ...(metaMap.get('sync') as Partial<SyncMeta> | undefined),
      },
      undo: (metaMap.get('undo') as LocalSnapshot['undo']) ?? [],
      conflicts: (metaMap.get('conflicts') as LocalSnapshot['conflicts']) || [],
      revision: (metaMap.get('revision') as number | undefined) || 0,
    };
  }

  type StoredBaseLike = {
    headOid?: string;
    state?: WorkspaceState;
    fileShas?: Record<string, string>;
    fileTexts?: Record<string, string>;
  };

  function emit(): void {
    for (const fn of listeners) fn(snapshot);
  }

  const api: LocalStore = {
    async open() {
      if (opened) return;
      snapshot = await loadFromDb();
      opened = true;

      const recovery = journalDiffAgainstState(
        deps.journal?.read() ?? null,
        snapshot.state,
      );
      if (recovery) {
        await api.transact((tx) => {
          if (recovery.decisions) {
            for (const [cid, v] of Object.entries(recovery.decisions)) {
              if (v === null) tx.deleteDecision(cid);
              else tx.putDecision(cid, v);
            }
          }
          if (recovery.records) {
            for (const [rid, v] of Object.entries(recovery.records)) {
              if (v === null) tx.deleteRecord(rid);
              else tx.putRecord(v);
            }
          }
          if (recovery.tombstones) {
            for (const [tid, v] of Object.entries(recovery.tombstones)) {
              if (v === null) tx.deleteTombstone(tid);
              else tx.putTombstone(v);
            }
          }
          if (recovery.interests !== undefined) tx.setInterests(recovery.interests);
        });
      }

      if (deps.events) {
        unsubscribeEvents = deps.events.subscribe(() => {
          void api.reload().catch(() => {});
        });
      }
    },

    getSnapshot() {
      return snapshot;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    reload() {
      const run = storeQueue.then(async () => {
        snapshot = await loadFromDb();
        emit();
      });
      storeQueue = run.catch(() => {});
      return run;
    },

    async transact(mutator, opts = {}) {
      const run = storeQueue.then(async () => {
        if (!opened) await api.open();
        // Serialize across tabs too. Check the revision under the write lock before
        // invoking a mutator so a rebase never runs application side effects twice.
        const db = await database();
        for (;;) {
          const idbTx = db.transaction(ALL_STORES, 'readwrite');
          const done = txDone(idbTx);
          void done.catch(() => {});
          const prev = snapshot;
          const session = createDraftSession(prev);
          let nextSnapshot: LocalSnapshot;
          try {
            const diskRevision =
              (await requestToPromise(idbTx.objectStore('meta').get('revision'))) ?? 0;
            if (diskRevision !== prev.revision) {
              await done;
              snapshot = await loadFromDb();
              continue;
            }
            mutator(session.tx);
            if (!session.hasAnyChange(opts.forceBackup)) {
              await done;
              return;
            }
            nextSnapshot = session.finalize(prev, now(), opts.remote);
            for (const col of ENTITY_STORES) {
              const store = idbTx.objectStore(col);
              for (const [k, v] of session.dirty[col]) {
                if (v === null) store.delete(k);
                else store.put(v, k);
              }
            }
            if (session.auxChanged) {
              idbTx.objectStore('kv').put(
                {
                  aliases: session.state.aliases,
                  integrations: session.state.integrations,
                  interests: session.state.interests,
                },
                'aux',
              );
            }
            if (session.baseChanged)
              idbTx.objectStore('kv').put(nextSnapshot.base, 'base');
            if (session.conflictsChanged)
              idbTx.objectStore('meta').put(nextSnapshot.conflicts, 'conflicts');
            if (session.undoChanged)
              idbTx.objectStore('meta').put(session.undo, 'undo');
            if (session.metaChanged)
              idbTx.objectStore('meta').put(nextSnapshot.meta, 'sync');
            idbTx.objectStore('meta').put(nextSnapshot.revision, 'revision');

            if (opts.forceBackup) {
              const info: BackupInfo = {
                id: now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
                at: now(),
                reason: opts.reason || 'manual',
              };
              idbTx
                .objectStore('backups')
                .put({ info, state: cloneWorkspace(prev.state) }, info.id);
            }
            await done;
          } catch (err) {
            try {
              idbTx.abort();
            } catch {
              // already completed/aborted
            }
            throw err;
          }

          snapshot = nextSnapshot;
          emit();
          deps.events?.announce();

          if (deps.journal) {
            if (nextSnapshot.meta.dirtySince === null) deps.journal.clear();
            else if (session.baseChanged)
              deps.journal.retainUnconfirmed?.(nextSnapshot.base.state);
            else if (!opts.remote) {
              const delta = session.journalDelta();
              if (delta) deps.journal.recordDelta(delta);
            }
          }

          if (opts.forceBackup) {
            try {
              const backups = await api.listBackups();
              if (backups.length > 30) {
                const bdb = await database();
                const btx = bdb.transaction('backups', 'readwrite');
                const bdone = txDone(btx);
                for (const b of backups.slice(30))
                  btx.objectStore('backups').delete(b.id);
                await bdone;
              }
            } catch {
              // Pruning failure is non-fatal.
            }
          }
          break;
        }
      });
      storeQueue = run.catch(() => {});
      await run;
    },

    async listBackups() {
      const db = await database();
      const tx = db.transaction('backups', 'readonly');
      const done = txDone(tx);
      const rows = (await requestToPromise(
        tx.objectStore('backups').getAll(),
      )) as Array<{ info: BackupInfo }>;
      await done;
      return rows.map((r) => r.info).sort((a, b) => b.at - a.at);
    },

    async readBackup(id) {
      const db = await database();
      const tx = db.transaction('backups', 'readonly');
      const done = txDone(tx);
      const row = (await requestToPromise(tx.objectStore('backups').get(id))) as
        | { state: WorkspaceState }
        | undefined;
      await done;
      return row ? cloneWorkspace(row.state) : null;
    },

    close() {
      unsubscribeEvents?.();
      unsubscribeEvents = null;
      if (dbPromise) {
        void dbPromise.then((d) => d.close()).catch(() => {});
        dbPromise = null;
      }
      opened = false;
    },
  };

  return api;
}
