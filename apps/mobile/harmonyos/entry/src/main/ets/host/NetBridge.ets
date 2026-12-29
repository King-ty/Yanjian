import { http } from '@kit.NetworkKit';
import { requestInBackground } from './NetworkTask';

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

export async function doHttpRequest(url: string, method: string, headers: Record<string, string>, body: string, hasBody: boolean): Promise<NativeHttpResult> {
  const host = parseHost(url);
  const uploadPack = method.toUpperCase() === 'POST' &&
    /^https:\/\/github[.]com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+[.]git\/git-upload-pack$/.test(url);
  const h: Record<string, string> = {};
  const hKeys: string[] = headers ? Object.keys(headers) : [];
  for (const k of hKeys) {
    const lk = k.toLowerCase();
    if (lk === 'origin' || lk === 'host' || lk === 'content-length') continue;
    const v = headers[k];
    if (typeof v !== 'string') continue;
    if (lk === 'authorization' && host !== 'api.github.com' && host !== 'api.zotero.org' && !uploadPack) throw new Error('invalid_args');
    h[lk] = v;
  }
  const options: http.HttpRequestOptions = {
    method: mapMethod(method),
    header: h,
    expectDataType: uploadPack ? http.HttpDataType.ARRAY_BUFFER : http.HttpDataType.STRING,
    maxLimit: 16 * 1024 * 1024,
    maxRedirects: 0,
    connectTimeout: 30000,
    readTimeout: 30000,
    usingCache: false
  };
  if (hasBody && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD' && body) {
    options.extraData = body;
  }
  const response = await requestInBackground(url, options, true);
  return { status: response.status, headers: response.headers, bodyBase64: response.body };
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
  const response = await requestInBackground(base + '/auth/oauth/exchange', options, false);
  let parsed: Object = JSON.parse('{}') as Object;
  try {
    parsed = JSON.parse(response.body) as Object;
  } catch (_) {
    parsed = JSON.parse('{"error":"Non-JSON response from gateway"}') as Object;
  }
  const out: Record<string, Object> = {};
  out['status'] = response.status as Object;
  out['body'] = parsed;
  return out;
}
