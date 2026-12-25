export class HttpFail extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpFail';
    this.status = status;
  }
}

const baseHeaders: Record<string, string> = {
  'cache-control': 'no-store',
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

export function makeSend(allowOrigin: string | null) {
  const headers: Record<string, string> = { ...baseHeaders };
  if (allowOrigin) {
    headers['access-control-allow-origin'] = allowOrigin;
    headers['vary'] = 'Origin';
  }
  const send = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers });
  const fail = (status: number, message: string): Response =>
    send(status, { error: message });
  return { send, fail };
}

export function preflightResponse(
  allowOrigin: string | null,
  allowMethods = 'GET, POST, OPTIONS',
): Response {
  if (!allowOrigin) {
    return makeSend(null).fail(403, 'Origin not allowed');
  }
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': allowOrigin,
      'access-control-allow-methods': `${allowMethods}, OPTIONS`,
      'access-control-allow-headers': 'Authorization, Content-Type',
      'access-control-max-age': '86400',
      vary: 'Origin',
      'cache-control': 'no-store',
    },
  });
}

export async function readBodyJson(
  request: Request,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
    'application/json'
  ) {
    throw new HttpFail(415, 'JSON required');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new HttpFail(400, 'Body required');
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new HttpFail(413, 'Body too large');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(merged));
  } catch {
    throw new HttpFail(400, 'Invalid UTF-8 JSON body');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpFail(400, 'Expected JSON object');
  }
  return parsed as Record<string, unknown>;
}
