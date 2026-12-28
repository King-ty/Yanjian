import type { ConnectionConfig } from './types.ts';
import { verifyRepository } from './repository-identity.ts';
import { createGitHubTransport } from '../sync/github-transport.ts';
import { validURL } from '../domain/reports.ts';
import { buildSubmission } from '../domain/submissions.ts';

const URL_RE = /https:\/\/[A-Za-z0-9\-._~:/?#@[\]!$&'*+,;=%]+/g;

export function extractSharedUrls(raw: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (u: unknown) => {
    if (typeof u !== 'string') return;
    for (const m of u.match(URL_RE) || []) {
      const clean = m.replace(/[.,;]+$/g, '');
      if (validURL(clean) && clean.length <= 2048 && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
  };
  if (raw && typeof raw === 'object') {
    const o = raw as { urls?: unknown; texts?: unknown };
    if (Array.isArray(o.urls)) for (const u of o.urls) push(u);
    if (Array.isArray(o.texts)) for (const t of o.texts) push(t);
  }
  return out.slice(0, 8);
}

export function makeShareBatch(): string {
  return 's' + crypto.randomUUID().replace(/-/g, '').slice(0, 6).toLowerCase();
}

export function buildShareCandidate(
  urlRaw: string,
  note = '',
  opts: { now?: Date; batch?: string } = {},
) {
  const url = urlRaw.trim().replace(/[.,;]+$/g, '');
  if (!url || !validURL(url) || url.length > 2048)
    throw new Error('请提供有效的 https:// 链接');
  const cleanNote = note.trim().slice(0, 8000);
  const title = (cleanNote ? cleanNote.split('\n')[0] : url).slice(0, 240) || url;
  const dateObj = opts.now || new Date();
  const date = dateObj.toISOString().slice(0, 10);
  const batch = opts.batch || makeShareBatch();
  return buildSubmission(
    {
      date,
      task: 'agent-share',
      batch,
      items: [
        {
          title,
          category: '兴趣',
          topic: '链接投递',
          url,
          body: cleanNote || '用户从手机分享/手动投递的链接，待审阅。',
        },
      ],
    },
    { forcedSource: 'share' },
  );
}

export function createShareSubmitRunner(deps: {
  connection: () => ConnectionConfig;
  token: () => string | undefined;
  fetchImpl: typeof fetch;
}) {
  return async (urlRaw: string, note = ''): Promise<void> => {
    const token = deps.token();
    if (!token) throw new Error('请先登录 GitHub 后再投递链接');
    const conn = deps.connection();
    if (!conn.ownerRepo || !conn.expectedRepoId) throw new Error('尚未配置数据仓库');
    const { fetchImpl: send } = deps;
    const fetchImpl: typeof fetch = async (input, init) => {
      const current = deps.connection();
      if (
        deps.token() !== token ||
        current.ownerRepo !== conn.ownerRepo ||
        current.branch !== conn.branch ||
        current.expectedRepoId !== conn.expectedRepoId
      )
        throw new Error('工作区已切换');
      return send(input, init);
    };
    await verifyRepository(fetchImpl, token, conn, { requirePush: true });
    const transport = createGitHubTransport({
      ownerRepo: conn.ownerRepo,
      token,
      fetchImpl,
    });
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const built = buildShareCandidate(urlRaw, note);
      try {
        await transport.createImmutableInboxFile({
          branch: conn.branch || 'main',
          path: built.path,
          text: built.text,
          opId: crypto.randomUUID(),
        });
        return;
      } catch (err) {
        lastErr = err;
        if (
          !err ||
          typeof err !== 'object' ||
          (err as { status?: number }).status !== 409
        )
          throw err;
      }
    }
    throw lastErr;
  };
}
