import { isUploadPack } from './http.ts';
// Hard write guard used by mobile QA builds: every non-GET request must target the
// dedicated QA repository (path for REST, repositoryNameWithOwner for GraphQL).

const getMethod = (input: unknown, init?: { method?: string }): string => {
  if (init?.method) return init.method.toUpperCase();
  if (input && typeof input === 'object' && 'method' in input) {
    const m = (input as { method?: unknown }).method;
    if (typeof m === 'string' && m) return m.toUpperCase();
  }
  return 'GET';
};

const getUrl = (input: unknown): string => {
  if (typeof input === 'string') return input;
  if (input && typeof input === 'object' && 'url' in input) {
    const u = (input as { url?: unknown }).url;
    if (typeof u === 'string') return u;
  }
  return '';
};

export function assertQaWriteAllowed(
  input: unknown,
  init: { method?: string; body?: unknown } | undefined,
  allowedFullName: string,
): void {
  const allowed = allowedFullName.trim().toLowerCase();
  if (!/^[\w.-]+\/[\w.-]+$/.test(allowed))
    throw new Error('QA 写保护未配置有效测试仓库');
  const method = getMethod(input, init);
  if (method === 'GET' || method === 'HEAD') return;
  let u: URL;
  try {
    u = new URL(getUrl(input));
  } catch {
    throw new Error('QA 写保护：非法请求 URL');
  }
  if (
    isUploadPack(u.href, method) &&
    u.pathname.toLowerCase() === '/' + allowed + '.git/git-upload-pack'
  )
    return;
  if (u.origin !== 'https://api.github.com')
    throw new Error('QA 写保护：禁止向非 GitHub 主机发送写请求（' + u.origin + '）');
  if (u.pathname === '/graphql') {
    let body: unknown;
    try {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    } catch {
      body = null;
    }
    const target =
      body && typeof body === 'object'
        ? (
            body as {
              variables?: {
                input?: { branch?: { repositoryNameWithOwner?: unknown } };
              };
            }
          ).variables?.input?.branch?.repositoryNameWithOwner
        : undefined;
    if (typeof target !== 'string' || target.toLowerCase() !== allowed) {
      throw new Error('QA 写保护：GraphQL 写目标不是测试仓库');
    }
    return;
  }
  if (u.pathname.startsWith('/repos/')) {
    const seg = u.pathname.slice('/repos/'.length).split('/');
    const full = (seg[0] ?? '') + '/' + (seg[1] ?? '');
    if (full.toLowerCase() === allowed) return;
  }
  throw new Error('QA 写保护：禁止写非测试仓库路径 ' + u.pathname);
}

export function createQaGuardedFetch(
  innerFetch: typeof fetch,
  getAllowedFullName: () => string,
): typeof fetch {
  return (async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    assertQaWriteAllowed(
      input,
      init as { method?: string; body?: unknown } | undefined,
      getAllowedFullName(),
    );
    return innerFetch(input, init);
  }) as typeof fetch;
}
