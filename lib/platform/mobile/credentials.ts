import type { Credential, CredentialPort, CredentialSlot } from '../credentials.ts';
import { MobileBridgeError } from './bridge.ts';

const SLOTS: readonly CredentialSlot[] = ['github', 'zotero', 'obsidianVault'];

const plainObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

interface MemEntry {
  token: string;
  remembered: boolean;
  generation: string;
  expiresAt?: number;
}

export interface MobileCredentialStore extends CredentialPort {
  flush(): Promise<void>;
}

export async function createMobileCredentialStore(deps: {
  bridgeCall: (command: string, args: Record<string, unknown>) => Promise<unknown>;
  randomUUID?: () => string;
}): Promise<MobileCredentialStore> {
  const uuid = deps.randomUUID || (() => crypto.randomUUID());
  const raw = await deps.bridgeCall('credentials.readAll', {});
  if (!plainObj(raw) || !plainObj(raw.slots)) {
    throw new MobileBridgeError(
      'storage_unavailable',
      'Invalid credentials.readAll response',
    );
  }
  const slotsRaw = raw.slots;
  const mem = new Map<CredentialSlot, MemEntry>();
  const rev = new Map<CredentialSlot, string>();
  for (const slot of SLOTS) {
    const s = slotsRaw[slot];
    if (plainObj(s) && typeof s.token === 'string' && s.token) {
      const generation =
        typeof s.generation === 'string' && s.generation ? s.generation : uuid();
      const expiresAt =
        typeof s.expiresAt === 'number' && Number.isFinite(s.expiresAt)
          ? s.expiresAt
          : undefined;
      mem.set(slot, {
        token: s.token,
        remembered: s.remembered !== false,
        generation,
        ...(expiresAt !== undefined ? { expiresAt } : {}),
      });
      rev.set(slot, generation);
    } else {
      const generation = uuid();
      mem.set(slot, { token: '', remembered: false, generation });
      rev.set(slot, '');
    }
  }

  const listeners = new Set<(slot?: CredentialSlot) => void>();
  const queues = new Map<CredentialSlot, Promise<void>>();
  let lastError: unknown = null;
  const flushQueues = async () => {
    await Promise.all(SLOTS.map((s) => queues.get(s) ?? Promise.resolve()));
  };
  const enqueue = (slot: CredentialSlot, task: () => Promise<unknown>) => {
    const prev = queues.get(slot) ?? Promise.resolve();
    const next = prev.then(task).then(
      () => {
        lastError = null;
      },
      (e) => {
        lastError = e;
      },
    );
    queues.set(
      slot,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
  };

  const read = (slot: CredentialSlot): Credential => {
    const m = mem.get(slot)!;
    const generation = rev.get(slot)!;
    return {
      token: m.token,
      remembered: m.remembered,
      generation,
      ...(m.expiresAt !== undefined ? { expiresAt: m.expiresAt } : {}),
    };
  };
  const notify = (slot: CredentialSlot) => {
    for (const fn of listeners) fn(slot);
  };

  return {
    read,
    revision(slot) {
      return rev.get(slot) ?? '';
    },
    isCurrent(slot, generation) {
      return (rev.get(slot) ?? '') === generation && !!read(slot).token;
    },
    save(slot, value) {
      const generation = uuid();
      const expiresAt =
        typeof value.expiresAt === 'number' && Number.isFinite(value.expiresAt)
          ? value.expiresAt
          : undefined;
      const remembered = value.remembered !== false && value.token !== '';
      mem.set(slot, {
        token: value.token,
        remembered,
        generation,
        ...(expiresAt !== undefined ? { expiresAt } : {}),
      });
      rev.set(slot, generation);
      notify(slot);
      if (remembered) {
        const stored = {
          token: value.token,
          remembered: true,
          generation,
          ...(expiresAt !== undefined ? { expiresAt } : {}),
        };
        enqueue(slot, () =>
          deps.bridgeCall('credentials.write', { slot, value: stored }),
        );
      } else {
        enqueue(slot, () => deps.bridgeCall('credentials.remove', { slot }));
      }
      return read(slot);
    },
    clear(slot) {
      const generation = uuid();
      mem.set(slot, { token: '', remembered: false, generation });
      rev.set(slot, generation);
      notify(slot);
      enqueue(slot, () => deps.bridgeCall('credentials.remove', { slot }));
    },
    observe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async flush() {
      await flushQueues();
      if (lastError) throw lastError;
    },
  };
}
