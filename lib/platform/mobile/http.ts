import { MobileBridgeError, type BridgeCallFn } from './bridge.ts';

const plainObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function headersToRecord(h: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  const obj = h as unknown as {
    forEach?: (cb: (v: string, k: string) => void) => void;
  };
  const push = (k: string, v: unknown) => {
    const lk = k.toLowerCase();
    if (
      lk === 'origin' ||
      lk === 'host' ||
      lk === 'content-length' ||
      typeof v !== 'string'
    )
      return;
    out[lk] = v;
  };
  if (typeof obj.forEach === 'function' && !Array.isArray(h)) {
    obj.forEach((v, k) => push(k, v));
    return out;
  }
  if (Array.isArray(h)) {
    for (const pair of h) {
      if (Array.isArray(pair) && pair.length >= 2)
        push(String(pair[0]), String(pair[1]));
    }
    return out;
  }
  if (plainObj(h)) {
    for (const [k, v] of Object.entries(h)) push(k, v);
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function isUploadPack(url: string, method: string) {
  return (
    method.toUpperCase() === 'POST' &&
    /^https:\/\/github\.com\/[-\w.]+\/[-\w.]+\.git\/git-upload-pack$/.test(url)
  );
}
export function createNativeFetch(deps: {
  bridgeCall: BridgeCallFn;
  getAllowedOrigins: () => string[];
}): typeof fetch {
  return (async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : String((input as { url?: string }).url || '');
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new MobileBridgeError('invalid_args', 'Invalid request URL');
    }
    const allowed = deps
      .getAllowedOrigins()
      .map((o) => {
        try {
          return new URL(o).origin.toLowerCase();
        } catch {
          return '';
        }
      })
      .filter(Boolean);
    const pack = isUploadPack(url, init?.method ?? 'GET');
    if (!pack && !allowed.includes(u.origin.toLowerCase())) {
      throw new MobileBridgeError(
        'blocked_host',
        'Host not allowed on mobile native fetch: ' + u.origin,
      );
    }
    if (u.username || u.password) {
      throw new MobileBridgeError('invalid_args', 'URL credentials are forbidden');
    }
    const method = (init?.method || 'GET').toUpperCase();
    let body: string | undefined;
    if (init?.body !== undefined && init?.body !== null) {
      if (typeof init.body !== 'string')
        throw new MobileBridgeError(
          'invalid_args',
          'Mobile fetch body must be a string',
        );
      body = init.body;
    }
    const headers = headersToRecord(init?.headers);
    const raw = await deps.bridgeCall(
      'http.request',
      {
        url,
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
      },
      { timeoutMs: 45_000 },
    );
    if (
      !plainObj(raw) ||
      typeof raw.status !== 'number' ||
      !Number.isInteger(raw.status)
    ) {
      throw new MobileBridgeError('network_failed', 'Malformed native HTTP response');
    }
    const status = raw.status >= 200 && raw.status <= 599 ? raw.status : 502;
    const b64 = typeof raw.bodyBase64 === 'string' ? raw.bodyBase64 : '';
    const bytes = b64 ? base64ToBytes(b64) : new Uint8Array(0);
    const respHeaders: Record<string, string> = {};
    if (plainObj(raw.headers)) {
      for (const [k, v] of Object.entries(raw.headers)) {
        const lk = k.toLowerCase();
        if (
          lk === 'set-cookie' ||
          lk === 'content-encoding' ||
          lk === 'content-length' ||
          typeof v !== 'string'
        )
          continue;
        respHeaders[lk] = v;
      }
    }
    const nullBody = status === 204 || status === 205 || status === 304;
    return new Response(nullBody ? null : (bytes.buffer as ArrayBuffer), {
      status,
      headers: respHeaders,
    });
  }) as typeof fetch;
}
