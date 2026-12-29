import { SyncError } from './errors.ts';
import type { HttpRequestInit } from '../utils/http.ts';

export class AsyncLimiter {
  private active = 0;
  private queue: Array<() => void> = [];
  private readonly max: number;
  constructor(max = 6) {
    this.max = max;
  }
  run<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.active++;
        fn()
          .then(resolve, reject)
          .finally(() => {
            this.active--;
            const next = this.queue.shift();
            if (next) next();
          });
      };
      if (this.active < this.max) start();
      else this.queue.push(start);
    });
  }
}

export const SHA40 = /^[0-9a-f]{40}$/;

export function encPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

export function assertSafeRelativePath(path: string): void {
  if (
    !path ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.split('/').some((seg) => !seg || seg === '.' || seg === '..') ||
    path.length > 500
  ) {
    throw new SyncError('blocked', 'Unsafe file path rejected');
  }
}

export interface RateWindow {
  until(): number;
  defer(at: number): void;
}

export function createRateWindow(
  storage?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  },
  scope = '',
): RateWindow {
  let at = 0;
  const key = 'yanjian.rate-window.v1.' + scope;
  return {
    until() {
      try {
        const saved = Number(storage?.getItem(key));
        if (Number.isSafeInteger(saved)) at = Math.max(at, saved);
      } catch {
        /* Memory remains available if storage is disabled. */
      }
      return at;
    },
    defer(next) {
      at = Math.max(next, this.until());
      try {
        storage?.setItem(key, String(at));
      } catch {
        /* Keep the in-memory deadline. */
      }
    },
  };
}

export function computeRetryAt(res: Response): number {
  const now = Date.now();
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter) {
    const sec = Number(retryAfter);
    if (
      Number.isFinite(sec) &&
      sec >= 0 &&
      Number.isSafeInteger(Math.ceil(sec * 1000) + now)
    )
      return now + Math.max(1000, Math.ceil(sec * 1000));
    const parsed = Date.parse(retryAfter);
    if (Number.isFinite(parsed) && parsed > now) return parsed;
  }
  const resetSec = Number(res.headers.get('x-ratelimit-reset') || 0);
  if (Number.isSafeInteger(resetSec * 1000) && resetSec > now / 1000)
    return resetSec * 1000;
  return now + 60000;
}

export function createHttpClient(opts: {
  token: string | (() => string);
  fetchImpl: typeof fetch;
  timeoutMs: number;
  concurrency: number;
  rateWindow?: RateWindow | undefined;
}) {
  const limiter = new AsyncLimiter(opts.concurrency);
  const fetchImpl = opts.fetchImpl;
  const tokenValue = (): string => {
    const t = typeof opts.token === 'function' ? opts.token() : opts.token;
    if (!t || !t.trim())
      throw new SyncError('unauthorized', '尚未配置 GitHub 令牌', { status: 401 });
    return t.trim();
  };

  return async function request(
    url: string,
    init: HttpRequestInit & { raw?: boolean } = {},
    allow404 = false,
  ): Promise<Response> {
    return limiter.run(async () => {
      const deadline = opts.rateWindow?.until();
      if (deadline && deadline > Date.now())
        throw new SyncError('retry', 'GitHub API 限流，请稍后重试', {
          status: 429,
          retryAt: deadline,
        });
      const headers = new Headers(init.headers || {});
      headers.set('Authorization', 'Bearer ' + tokenValue());
      headers.set(
        'Accept',
        init.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      );
      headers.set('X-GitHub-Api-Version', '2022-11-28');
      // Cloudflare Workers fetch does not attach a default User-Agent, and GitHub 403s without one.
      // Browsers ignore/safely handle this forbidden header; Node and Workers require it explicitly.
      headers.set('User-Agent', 'Yanjian-App');
      if (init.body && !headers.has('Content-Type'))
        headers.set('Content-Type', 'application/json');

      const signals: AbortSignal[] = [AbortSignal.timeout(opts.timeoutMs)];
      if (init.signal) signals.push(init.signal);
      const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

      let res: Response;
      try {
        const reqInit: HttpRequestInit = {
          ...init,
          signal,
          headers,
          redirect: 'manual',
          cache:
            init.method && init.method !== 'GET'
              ? 'no-store'
              : (init.cache ?? 'no-store'),
        };
        res = await fetchImpl(url, reqInit);
      } catch (error) {
        if (error instanceof SyncError) throw error;
        throw new SyncError('retry', '网络连接中断或超时', {
          status: 0,
          retryAt: Date.now() + 10000,
        });
      }

      if (allow404 && res.status === 404) return res;

      if (res.status === 429 || res.status === 403) {
        const remaining = res.headers.get('x-ratelimit-remaining');
        let limited =
          res.status === 429 || remaining === '0' || !!res.headers.get('retry-after');
        if (!limited && res.status === 403) {
          try {
            const j = (await res.clone().json()) as { message?: unknown };
            if (
              typeof j.message === 'string' &&
              /secondary rate limit|rate limit/i.test(j.message)
            ) {
              limited = true;
            }
          } catch {
            // Ignore JSON parse failure on error body.
          }
        }
        if (limited) {
          const retryAt = computeRetryAt(res);
          opts.rateWindow?.defer(retryAt);
          throw new SyncError('retry', 'GitHub API 限流，请稍后重试', {
            status: res.status,
            retryAt,
          });
        }
      }

      if (!res.ok) {
        if (res.status === 401) {
          throw new SyncError('unauthorized', 'GitHub 令牌无效或已过期', {
            status: 401,
          });
        }
        if (res.status >= 500) {
          throw new SyncError('retry', `GitHub 服务暂时不可用 (${res.status})`, {
            status: res.status,
            retryAt: Date.now() + 15000,
          });
        }
        if (res.status === 403 || res.status === 404) {
          throw new SyncError(
            'blocked',
            res.status === 403
              ? 'GitHub 令牌权限不足（需要数据仓库 Contents 读写权限）'
              : '仓库或分支不存在，或令牌未授权访问该仓库',
            { status: res.status },
          );
        }
        throw new SyncError('blocked', `GitHub 拒绝了请求 (${res.status})`, {
          status: res.status,
        });
      }
      return res;
    });
  };
}
