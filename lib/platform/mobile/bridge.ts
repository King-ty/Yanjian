export const BRIDGE_PROXY_NAME = 'YanjianNative';
export const BRIDGE_RESULT_EVENT = 'yanjian-native-result';

export const MOBILE_BRIDGE_COMMANDS = [
  'appInfo',
  'credentials.readAll',
  'credentials.write',
  'credentials.remove',
  'http.request',
  'oauth.authorize',
  'oauth.exchange',
  'openExternal',
  'share.consume',
  'exportText',
  'notifications.status',
  'notifications.requestPermission',
  'notifications.postLocal',
  'notifications.setDailyReminder',
] as const;

const ALLOWED_COMMANDS = new Set<string>(MOBILE_BRIDGE_COMMANDS);

export type BridgeCallFn = (
  command: string,
  args?: Record<string, unknown>,
  opts?: { timeoutMs?: number },
) => Promise<unknown>;

export interface BridgeClient {
  call: BridgeCallFn;
  close(): void;
  pendingCount(): number;
}

export class MobileBridgeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'MobileBridgeError';
    this.code = code;
  }
}

interface PendingEntry {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  timer: unknown;
}

const plainObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export function createBridgeClient(deps: {
  postMessage: (raw: string) => void;
  subscribe: (fn: (detail: unknown) => void) => () => void;
  randomUUID?: () => string;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
  defaultTimeoutMs?: number;
}): BridgeClient {
  const uuid = deps.randomUUID || (() => crypto.randomUUID());
  const setT =
    deps.setTimer || ((fn: () => void, ms: number) => setTimeout(fn, ms) as unknown);
  const clearT =
    deps.clearTimer ||
    ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const pending = new Map<string, PendingEntry>();
  let closed = false;

  const unsubscribe = deps.subscribe((detail) => {
    if (!plainObj(detail) || typeof detail.id !== 'string') return;
    const entry = pending.get(detail.id);
    if (!entry) return;
    pending.delete(detail.id);
    clearT(entry.timer);
    if (detail.ok === true) {
      entry.resolve(detail.data);
      return;
    }
    const code =
      typeof detail.code === 'string' && detail.code ? detail.code : 'native_error';
    const message =
      typeof detail.message === 'string' && detail.message
        ? detail.message
        : 'Native bridge call failed';
    entry.reject(new MobileBridgeError(code, message));
  });

  return {
    call<T = unknown>(
      command: string,
      args: Record<string, unknown> = {},
      opts: { timeoutMs?: number } = {},
    ): Promise<T> {
      if (!ALLOWED_COMMANDS.has(command)) {
        return Promise.reject(
          new MobileBridgeError('invalid_args', 'Invalid bridge command'),
        );
      }
      if (!plainObj(args)) {
        return Promise.reject(
          new MobileBridgeError('invalid_args', 'Bridge args must be an object'),
        );
      }
      if (closed) {
        return Promise.reject(
          new MobileBridgeError('bridge_closed', 'Bridge client closed'),
        );
      }
      const id = uuid();
      const timeoutMs =
        typeof opts.timeoutMs === 'number' &&
        Number.isFinite(opts.timeoutMs) &&
        opts.timeoutMs > 0
          ? opts.timeoutMs
          : (deps.defaultTimeoutMs ?? 30_000);
      return new Promise<T>((resolve, reject) => {
        const timer = setT(() => {
          if (!pending.delete(id)) return;
          reject(
            new MobileBridgeError('timeout', `Bridge command timed out: ${command}`),
          );
        }, timeoutMs);
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
        try {
          deps.postMessage(JSON.stringify({ v: 1, id, command, args }));
        } catch (err) {
          pending.delete(id);
          clearT(timer);
          reject(
            new MobileBridgeError(
              'bridge_unavailable',
              err instanceof Error ? err.message : 'postMessage failed',
            ),
          );
        }
      });
    },
    close() {
      if (closed) return;
      closed = true;
      unsubscribe();
      for (const entry of pending.values()) {
        clearT(entry.timer);
        entry.reject(new MobileBridgeError('bridge_closed', 'Bridge client closed'));
      }
      pending.clear();
    },
    pendingCount() {
      return pending.size;
    },
  };
}
