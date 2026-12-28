export type CredentialSlot = 'github' | 'zotero' | 'obsidianVault';

export interface Credential {
  token: string;
  remembered: boolean;
  generation: string;
  expiresAt?: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CredentialPort {
  read(slot: CredentialSlot): Credential;
  save(slot: CredentialSlot, value: Omit<Credential, 'generation'>): Credential;
  clear(slot: CredentialSlot): void;
  revision(slot: CredentialSlot): string;
  isCurrent(slot: CredentialSlot, generation: string): boolean;
  observe(listener: (slot?: CredentialSlot) => void): () => void;
}

const PREFIX = 'yanjian.cred.v1.';

export function normalizePastedToken(raw: string): string {
  let s = String(raw || '').trim();
  s = s
    .replace(/^Authorization:\s*Bearer\s+/i, '')
    .replace(/^token=/i, '')
    .trim();
  if (/^bearer\s+/i.test(s)) s = s.replace(/^bearer\s+/i, '').trim();
  if (/[\s\x00-\x1f\x7f]/.test(s)) {
    throw new Error('令牌包含空格或换行符，请只粘贴令牌本身。');
  }
  if (s.length > 512) throw new Error('令牌长度异常（超过 512 字符）。');
  return s;
}

export function createCredentialStore(deps: {
  local: StorageLike;
  session: StorageLike;
  randomUUID?: () => string;
  addStorageListener?: (cb: (key: string | null) => void) => () => void;
}): CredentialPort {
  const uuid = deps.randomUUID || (() => crypto.randomUUID());
  const memory = new Map<
    CredentialSlot,
    { token: string; generation: string; expiresAt?: number }
  >();
  const valueKey = (slot: CredentialSlot) => PREFIX + slot;
  const revKey = (slot: CredentialSlot) => PREFIX + 'rev.' + slot;

  function readRev(slot: CredentialSlot): string {
    try {
      return deps.local.getItem(revKey(slot)) || '';
    } catch {
      return '';
    }
  }

  function read(slot: CredentialSlot): Credential {
    const rev = readRev(slot);
    try {
      const raw = deps.local.getItem(valueKey(slot));
      if (raw) {
        const parsed = JSON.parse(raw) as {
          token?: unknown;
          generation?: unknown;
          sessionOnly?: unknown;
          expiresAt?: unknown;
        };
        const generation =
          typeof parsed.generation === 'string' ? parsed.generation : rev;
        const expiresAt =
          typeof parsed.expiresAt === 'number' ? parsed.expiresAt : undefined;
        if (parsed.sessionOnly === true) {
          const sess = deps.session.getItem(valueKey(slot));
          if (sess) {
            const st = JSON.parse(sess) as { token?: unknown; generation?: unknown };
            if (
              st.generation === generation &&
              typeof st.token === 'string' &&
              st.token
            )
              return {
                token: st.token,
                remembered: false,
                generation,
                ...(expiresAt !== undefined ? { expiresAt } : {}),
              };
          }
          const mem = memory.get(slot);
          if (mem && mem.generation === generation && mem.token)
            return {
              token: mem.token,
              remembered: false,
              generation,
              ...(mem.expiresAt !== undefined ? { expiresAt: mem.expiresAt } : {}),
            };
          return { token: '', remembered: false, generation };
        }
        if (typeof parsed.token === 'string' && parsed.token)
          return {
            token: parsed.token,
            remembered: true,
            generation,
            ...(expiresAt !== undefined ? { expiresAt } : {}),
          };
      }
    } catch {
      // Storage unavailable or malformed: return empty credential without throwing.
    }
    return { token: '', remembered: false, generation: rev };
  }

  function save(
    slot: CredentialSlot,
    value: Omit<Credential, 'generation'>,
  ): Credential {
    const generation = uuid();
    const expiresAt = value.expiresAt;
    if (value.remembered) {
      const record = {
        token: value.token,
        generation,
        ...(expiresAt !== undefined ? { expiresAt } : {}),
      };
      deps.local.setItem(valueKey(slot), JSON.stringify(record));
      deps.session.removeItem(valueKey(slot));
      memory.delete(slot);
    } else {
      // Token never enters localStorage. Store it only in sessionStorage + memory.
      deps.session.setItem(
        valueKey(slot),
        JSON.stringify({ token: value.token, generation }),
      );
      memory.set(slot, {
        token: value.token,
        generation,
        ...(expiresAt !== undefined ? { expiresAt } : {}),
      });
      deps.local.setItem(
        valueKey(slot),
        JSON.stringify({
          token: '',
          generation,
          sessionOnly: true,
          ...(expiresAt !== undefined ? { expiresAt } : {}),
        }),
      );
    }
    deps.local.setItem(revKey(slot), generation);
    return read(slot);
  }

  function clear(slot: CredentialSlot): void {
    const generation = uuid();
    try {
      deps.local.removeItem(valueKey(slot));
      deps.session.removeItem(valueKey(slot));
      deps.local.setItem(revKey(slot), generation);
    } catch {
      // Still clear in-memory token even when persistent storage fails.
    }
    memory.delete(slot);
  }

  return {
    read,
    save,
    clear,
    revision: readRev,
    isCurrent: (slot, generation) => readRev(slot) === generation && !!read(slot).token,
    observe(listener) {
      if (!deps.addStorageListener) return () => {};
      return deps.addStorageListener((key) => {
        if (!key) {
          listener(undefined);
          return;
        }
        for (const slot of ['github', 'zotero', 'obsidianVault'] as const) {
          if (key === valueKey(slot) || key === revKey(slot)) listener(slot);
        }
      });
    },
  };
}
