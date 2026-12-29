import type { Decision, RecordEntry, Tombstone } from '../domain/types.ts';
import { canonical } from '../domain/workspace.ts';
import type { StorageLike } from './credentials.ts';

// Idempotent last-write-per-entity journal of changes not yet confirmed synced to GitHub.
// Guards against Safari ITP wiping IndexedDB before offline/unsynced edits reach GitHub.
export interface UnsyncedJournalData {
  version: 1;
  // IndexedDB commits first. A delayed WebView flush can leave this mirror behind.
  revision?: number;
  decisions: Record<string, Decision | null>;
  records: Record<string, RecordEntry | null>;
  tombstones: Record<string, Tombstone | null>;
  interests?: string;
}

export interface JournalDelta {
  decisions?: Record<string, Decision | null>;
  records?: Record<string, RecordEntry | null>;
  tombstones?: Record<string, Tombstone | null>;
  interests?: string;
}

export interface UnsyncedJournal {
  read(): UnsyncedJournalData | null;
  recordDelta(delta: JournalDelta, revision?: number): void;
  retainUnconfirmed?(
    state: Parameters<typeof journalDiffAgainstState>[1],
    revision?: number,
  ): void;
  clear(): void;
}

const DEFAULT_DATA = (): UnsyncedJournalData => ({
  version: 1,
  decisions: {},
  records: {},
  tombstones: {},
});

export function createLocalStorageJournal(
  storage: StorageLike,
  key = 'yanjian.unsynced.journal.v1',
): UnsyncedJournal {
  function read(): UnsyncedJournalData | null {
    try {
      const raw = storage.getItem(key);
      if (!raw || raw.length > 4 * 1024 * 1024) return null;
      const p = JSON.parse(raw) as UnsyncedJournalData;
      if (!p || p.version !== 1) return null;
      return {
        version: 1,
        ...(typeof p.revision === 'number' &&
        Number.isSafeInteger(p.revision) &&
        p.revision > 0
          ? { revision: p.revision }
          : {}),
        decisions: p.decisions && typeof p.decisions === 'object' ? p.decisions : {},
        records: p.records && typeof p.records === 'object' ? p.records : {},
        tombstones:
          p.tombstones && typeof p.tombstones === 'object' ? p.tombstones : {},
        ...(typeof p.interests === 'string' ? { interests: p.interests } : {}),
      };
    } catch {
      return null;
    }
  }

  function write(data: UnsyncedJournalData): void {
    const isEmpty =
      !Object.keys(data.decisions).length &&
      !Object.keys(data.records).length &&
      !Object.keys(data.tombstones).length &&
      data.interests === undefined;
    if (isEmpty) {
      storage.removeItem(key);
      return;
    }
    const serialized = JSON.stringify(data);
    // Never let journal write fail a committed IndexedDB transaction.
    if (serialized.length > 1_500_000) return;
    try {
      storage.setItem(key, serialized);
    } catch {
      // Quota exceeded or storage disabled: keep IndexedDB state intact.
    }
  }

  return {
    read,
    recordDelta(delta, revision) {
      try {
        const cur = read() || DEFAULT_DATA();
        cur.revision = revision;
        if (delta.decisions) Object.assign(cur.decisions, delta.decisions);
        if (delta.records) Object.assign(cur.records, delta.records);
        if (delta.tombstones) Object.assign(cur.tombstones, delta.tombstones);
        if (delta.interests !== undefined) cur.interests = delta.interests;
        write(cur);
      } catch {
        // Best-effort redundancy only.
      }
    },
    retainUnconfirmed(state, revision) {
      try {
        const remaining = journalDiffAgainstState(read(), state);
        write({ ...DEFAULT_DATA(), ...remaining, revision });
      } catch {
        // The durable database remains authoritative.
      }
    },
    clear() {
      try {
        storage.removeItem(key);
      } catch {
        // ignore
      }
    },
  };
}

// Returns a delta containing ONLY entries that differ from current local state
// (so applying on normal reload with intact IndexedDB performs zero writes).
export function journalDiffAgainstState(
  journalData: UnsyncedJournalData | null,
  state: {
    decisions: Record<string, Decision>;
    records: Record<string, RecordEntry>;
    tombstones: Record<string, Tombstone>;
    interests: string;
  },
): JournalDelta | null {
  if (!journalData) return null;
  const delta: JournalDelta = {};
  let count = 0;

  const cmpMap = <T>(
    src: Record<string, T | null>,
    dst: Record<string, T>,
    out: Record<string, T | null>,
  ) => {
    for (const [k, v] of Object.entries(src)) {
      const same =
        v === null ? !Object.hasOwn(dst, k) : canonical(v) === canonical(dst[k]);
      if (!same) {
        out[k] = v;
        count++;
      }
    }
  };

  const d: Record<string, Decision | null> = {};
  const r: Record<string, RecordEntry | null> = {};
  const t: Record<string, Tombstone | null> = {};
  cmpMap(journalData.decisions, state.decisions, d);
  cmpMap(journalData.records, state.records, r);
  cmpMap(journalData.tombstones, state.tombstones, t);
  if (Object.keys(d).length) delta.decisions = d;
  if (Object.keys(r).length) delta.records = r;
  if (Object.keys(t).length) delta.tombstones = t;
  if (
    journalData.interests !== undefined &&
    canonical(journalData.interests) !== canonical(state.interests)
  ) {
    delta.interests = journalData.interests;
    count++;
  }
  return count > 0 ? delta : null;
}
