import { fileIo as fs } from '@kit.CoreFileKit';
import { http } from '@kit.NetworkKit';
import { util } from '@kit.ArkTS';

export interface NativeHttpResult {
  status: number;
  headers: Record<string, string>;
  bodyBase64: string;
}

function parseHost(url: string): string {
  if (!url.startsWith('https://')) throw new Error('invalid_args');
  const rest = url.slice(8);
  const slash = rest.indexOf('/');
  const hostPort = slash < 0 ? rest : rest.slice(0, slash);
  if (!hostPort || hostPort.indexOf('@') >= 0 || hostPort.indexOf(' ') >= 0) throw new Error('invalid_args');
  return hostPort.split(':')[0].toLowerCase();
}

function mapMethod(m: string): http.RequestMethod {
  switch (m.toUpperCase()) {
    case 'POST': return http.RequestMethod.POST;
    case 'PUT': return http.RequestMethod.PUT;
    case 'PATCH': return http.RequestMethod.PATCH;
    case 'DELETE': return http.RequestMethod.DELETE;
    case 'HEAD': return http.RequestMethod.HEAD;
    default: return http.RequestMethod.GET;
  }
}

function toResult(resp: http.HttpResponse): NativeHttpResult {
  const text = typeof resp.result === 'string' ? resp.result as string : '';
  const bytes = new util.TextEncoder().encodeInto(text);
  const b64 = new util.Base64Helper().encodeToStringSync(bytes);
  const outH: Record<string, string> = {};
  const rawH = resp.header as Record<string, Object>;
  if (rawH) {
    for (const k of Object.keys(rawH)) {
      outH[k.toLowerCase()] = String(rawH[k]);
    }
  }
  return { status: Number(resp.responseCode), headers: outH, bodyBase64: b64 };
}

export async function doHttpRequest(url: string, method: string, headers: Record<string, string>, body: string, hasBody: boolean): Promise<NativeHttpResult> {
  const host = parseHost(url);
  const h: Record<string, string> = {};
  const hKeys: string[] = headers ? Object.keys(headers) : [];
  for (const k of hKeys) {
    const lk = k.toLowerCase();
    if (lk === 'origin' || lk === 'host' || lk === 'content-length') continue;
    const v = headers[k];
    if (typeof v !== 'string') continue;
    if (lk === 'authorization' && host !== 'api.github.com' && host !== 'api.zotero.org') throw new Error('invalid_args');
    h[lk] = v;
  }
  const options: http.HttpRequestOptions = {
    method: mapMethod(method),
    header: h,
    expectDataType: http.HttpDataType.STRING,
    maxRedirects: 0,
    connectTimeout: 30000,
    readTimeout: 30000,
    usingCache: false
  };
  if (hasBody && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD' && body) {
    options.extraData = body;
  }
  const client = http.createHttp();
  try {
    const resp = await client.request(url, options);
    return toResult(resp);
  } catch (_) {
    throw new Error('network_failed');
  } finally {
    client.destroy();
  }
}

export async function doOAuthExchange(gatewayUrl: string, code: string, codeVerifier: string, redirectUri: string): Promise<Record<string, Object>> {
  parseHost(gatewayUrl);
  if (!/^[-_a-zA-Z0-9.]{1,512}$/.test(code)) throw new Error('invalid_args');
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) throw new Error('invalid_args');
  if (!redirectUri.startsWith('https://')) throw new Error('invalid_args');
  const base = gatewayUrl.replace(/\/+$/, '');
  const payload = JSON.stringify({ code, code_verifier: codeVerifier, redirect_uri: redirectUri });
  const hdr: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Origin': 'https://king-ty.github.io',
    'User-Agent': 'Yanjian-Mobile/1'
  };
  const options: http.HttpRequestOptions = {
    method: http.RequestMethod.POST,
    header: hdr,
    extraData: payload,
    expectDataType: http.HttpDataType.STRING,
    maxRedirects: 0,
    connectTimeout: 20000,
    readTimeout: 20000,
    usingCache: false
  };
  const client = http.createHttp();
  try {
    const resp = await client.request(base + '/auth/oauth/exchange', options);
    const text = typeof resp.result === 'string' ? resp.result as string : '{}';
    let parsed: Object = JSON.parse('{}') as Object;
    try {
      parsed = JSON.parse(text) as Object;
    } catch (_) {
      parsed = JSON.parse('{"error":"Non-JSON response from gateway"}') as Object;
    }
    const out: Record<string, Object> = {};
    out['status'] = Number(resp.responseCode) as Object;
    out['body'] = parsed;
    return out;
  } catch (_) {
    throw new Error('network_failed');
  } finally {
    client.destroy();
  }
}


export function saveExportFile(filesDir: string, filename: string, content: string): string {
  const clean = filename.replace(/[^A-Za-z0-9._-]/g, '_');
  const base = clean.length > 0 ? clean : 'export.json';
  const path = filesDir + '/' + base;
  const file = fs.openSync(path, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
  try {
    fs.writeSync(file.fd, content);
    fs.fsyncSync(file.fd);
  } finally {
    fs.closeSync(file);
  }
  return path;
}
