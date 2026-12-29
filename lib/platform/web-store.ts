import type {
  DownloadRow,
  BackupInfo,
  BackupRow,
  LocalSnapshot,
  LocalStore,
  SyncMeta,
} from './types.ts';
import type { StoredBase, WorkspaceState } from '../domain/workspace.ts';
import { emptyWorkspace, cloneWorkspace } from '../domain/workspace.ts';
import { expiredBackups, historyRow } from './history.ts';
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

  function readBase(raw?: Partial<StoredBase>): StoredBase {
    return cloneStoredBase({
      headOid: raw?.headOid || '',
      cache: raw?.cache,
      state: raw?.state || emptyWorkspace(),
      fileShas: raw?.fileShas,
      fileTexts: raw?.fileTexts,
    });
  }

  function deferredBase(headOid: string): StoredBase {
    const unavailable = () => {
      throw Error('Call ensureBase() before reading the stored base');
    };
    return Object.defineProperties(
      { headOid, loaded: false },
      {
        state: { get: unavailable },
        fileTexts: { get: unavailable },
        fileShas: { get: unavailable },
      },
    ) as StoredBase;
  }

  async function loadFromDb(withBase = false): Promise<LocalSnapshot> {
    const db = await database();
    const tx = db.transaction(ALL_STORES, 'readonly');
    const done = txDone(tx);

    const readPairs = async (name: StoreName) =>
      Promise.all([
        requestToPromise(tx.objectStore(name).getAllKeys()),
        requestToPromise(tx.objectStore(name).getAll()),
      ]);
    const kv = tx.objectStore('kv');
    const [recP, decP, tombP, repP, auxRaw, baseKey, head, baseRaw, metaP] =
      await Promise.all([
        readPairs('records'),
        readPairs('decisions'),
        readPairs('tombstones'),
        readPairs('reports'),
        requestToPromise(kv.get('aux')),
        requestToPromise(kv.getKey('base')),
        requestToPromise(kv.get('base-head')),
        withBase ? requestToPromise(kv.get('base')) : undefined,
        readPairs('meta'),
      ]);
    await done;

    const toRecord = <T>([ks, vs]: [IDBValidKey[], T[]]): Record<string, T> => {
      return Object.fromEntries(ks.map((key, i) => [String(key), vs[i] as T]));
    };
    const toMap = ([ks, vs]: [IDBValidKey[], unknown[]]) => {
      const m = new Map<string, unknown>();
      for (let i = 0; i < ks.length; i++) m.set(String(ks[i]), vs[i]);
      return m;
    };
    const metaMap = toMap(metaP);
    const aux = {
      ...DEFAULT_AUX,
      ...(auxRaw as Partial<typeof DEFAULT_AUX> | undefined),
    };
    if (
      (typeof head === 'string' && baseKey === undefined) ||
      (withBase && baseKey !== undefined && !baseRaw)
    )
      throw Error('Stored sync base is missing');
    const base =
      baseKey !== undefined && !withBase
        ? deferredBase(typeof head === 'string' ? head : '')
        : readBase(baseRaw);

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

  function emit(): void {
    for (const fn of listeners) fn(snapshot);
  }

  // A disjoint prefix in kv keeps checkpoints out of normal opens, journal,
  // snapshots, workspace revisions, notifications and exports.
  const prefix = 'download:';
  const api: LocalStore = {
    downloads: {
      async read(paths) {
        const db = await database();
        const tx = db.transaction('kv', 'readonly');
        const kv = tx.objectStore('kv');
        const rows = new Map<string, DownloadRow>();
        await Promise.all([
          txDone(tx),
          ...paths.map(async (p) => {
            const row = await requestToPromise(kv.get(prefix + p));
            if (row) rows.set(p, row);
          }),
        ]);
        return rows;
      },
      async save(entries) {
        const db = await database();
        const tx = db.transaction('kv', 'readwrite');
        const kv = tx.objectStore('kv');
        for (const [p, row] of entries) kv.put(row, prefix + p);
        await txDone(tx);
      },
      async clear() {
        const db = await database();
        const tx = db.transaction('kv', 'readwrite');
        const kv = tx.objectStore('kv');
        const keys = kv.getAllKeys();
        keys.onsuccess = () => {
          for (const k of keys.result)
            if (typeof k === 'string' && k.startsWith(prefix)) kv.delete(k);
        };
        await txDone(tx);
      },
    },
    async open() {
      if (opened) return;
      snapshot = await loadFromDb();
      opened = true;

      const journal = deps.journal?.read() ?? null;
      const recovery = journalDiffAgainstState(journal, snapshot.state);
      // Never replay an older mirror over a committed edit or explicit restore.
      // Unversioned journals predate the guard. A restore invalidates them too.
      const revision = snapshot.revision;
      const stale =
        journal?.revision !== undefined
          ? journal.revision <= revision
          : revision > 0 && snapshot.meta.restored;
      if (stale) {
        if (snapshot.meta.dirtySince === null || (recovery && snapshot.meta.restored))
          deps.journal?.clear();
      } else if (recovery) {
        await api.transact((tx) => {
          // A different tab may have completed recovery or a restore first.
          if (tx.original.revision !== revision) return;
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

    async ensureBase(checkRevision = false) {
      if (!opened) await api.open();
      const run = storeQueue.then(async () => {
        const cold = snapshot.base.loaded === false;
        if (!cold && !checkRevision) return;
        const db = await database();
        const tx = db.transaction(['meta', 'kv'], 'readonly');
        const [revision, raw] = await Promise.all([
          requestToPromise(tx.objectStore('meta').get('revision')),
          cold ? requestToPromise(tx.objectStore('kv').get('base')) : undefined,
          txDone(tx),
        ]);
        if ((revision ?? 0) !== snapshot.revision) {
          // A different tab advanced both the revision and its matching base.
          snapshot = await loadFromDb(true);
          emit();
        } else if (cold) {
          if (!raw) throw Error('Stored sync base is missing');
          snapshot = { ...snapshot, base: readBase(raw) };
        }
      });
      storeQueue = run.catch(() => {});
      return run;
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
          let savedId = '';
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
            if (session.baseChanged) {
              idbTx.objectStore('kv').put(nextSnapshot.base, 'base');
              idbTx.objectStore('kv').put(nextSnapshot.base.headOid, 'base-head');
            }
            if (session.conflictsChanged)
              idbTx.objectStore('meta').put(nextSnapshot.conflicts, 'conflicts');
            if (session.undoChanged)
              idbTx.objectStore('meta').put(session.undo, 'undo');
            if (session.metaChanged)
              idbTx.objectStore('meta').put(nextSnapshot.meta, 'sync');
            idbTx.objectStore('meta').put(nextSnapshot.revision, 'revision');

            if (opts.forceBackup) {
              const row = historyRow(prev, now(), opts.reason);
              savedId = row.info.id;
              idbTx.objectStore('backups').put(row, savedId);
              idbTx.objectStore('kv').put(row.info, 'history:' + savedId);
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
            if (nextSnapshot.meta.dirtySince === null || opts.reason === 'pre-restore')
              deps.journal.clear();
            else if (session.baseChanged)
              deps.journal.retainUnconfirmed?.(
                nextSnapshot.base.state,
                nextSnapshot.revision,
              );
            else if (!opts.remote) {
              const delta = session.journalDelta();
              if (delta) deps.journal.recordDelta(delta, nextSnapshot.revision);
            }
          }

          if (opts.forceBackup) {
            try {
              const backups = await api.listBackups();
              const expired = expiredBackups(backups, savedId);
              if (expired.length) {
                const bdb = await database();
                const btx = bdb.transaction(['backups', 'kv'], 'readwrite');
                const bdone = txDone(btx);
                for (const id of expired) {
                  btx.objectStore('backups').delete(id);
                  btx.objectStore('kv').delete('history:' + id);
                }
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
      const tx = db.transaction(['backups', 'kv'], 'readonly');
      const done = txDone(tx);
      const rows = tx.objectStore('backups');
      const kv = tx.objectStore('kv');
      const ids = await requestToPromise(rows.getAllKeys());
      // A legacy snapshot has no summary. Fetch its body only for that row.
      const result = await Promise.all(
        ids.map(
          async (id) =>
            ((await requestToPromise(kv.get('history:' + id))) as
              | BackupInfo
              | undefined) ??
            ((await requestToPromise(rows.get(id))) as BackupRow).info,
        ),
      );
      await done;
      return result.sort((a, b) => b.at - a.at);
    },
    async readBackupRow(id) {
      const db = await database();
      const tx = db.transaction('backups', 'readonly');
      const [row] = await Promise.all([
        requestToPromise(tx.objectStore('backups').get(id)),
        txDone(tx),
      ]);
      return (row as BackupRow | undefined) ?? null;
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
