import { taskpool, util } from '@kit.ArkTS';
import { http } from '@kit.NetworkKit';

interface NetworkReply {
  status: number;
  headers: Record<string, string>;
  body: string;
}

// Even the async request API can block while looking up the system proxy.
// Create and dispose the HTTP client on the worker that owns the request.
@Concurrent
async function runRequest(url: string, options: http.HttpRequestOptions, base64: boolean): Promise<NetworkReply> {
  const client = http.createHttp();
  try {
    const response = await client.request(url, options);
    const headers: Record<string, string> = {};
    const raw = response.header as Record<string, Object>;
    if (raw) {
      for (const key of Object.keys(raw)) headers[key.toLowerCase()] = String(raw[key]);
    }
    let body = typeof response.result === 'string' ? response.result as string : '';
    // Empty bytes already have the correct base64 representation. Harmony's
    // encoder can return no array for '', which would hide a valid HTTP status.
    if (base64 && response.result instanceof ArrayBuffer) {
      const data = response.result as ArrayBuffer;
      if (data.byteLength > 16 * 1024 * 1024) throw new Error('invalid_response');
      if (data.byteLength > 0) body = new util.Base64Helper().encodeToStringSync(new Uint8Array(data));
    } else if (base64 && body.length > 0) {
      const bytes = new util.TextEncoder().encodeInto(body);
      body = new util.Base64Helper().encodeToStringSync(bytes);
    }
    return { status: Number(response.responseCode), headers, body } as NetworkReply;
  } finally {
    try { client.destroy(); } catch (_) {}
  }
}

export async function requestInBackground(url: string, options: http.HttpRequestOptions, base64: boolean): Promise<NetworkReply> {
  try {
    return await taskpool.execute(runRequest, url, options, base64) as NetworkReply;
  } catch (_) {
    throw new Error('network_failed');
  }
}
