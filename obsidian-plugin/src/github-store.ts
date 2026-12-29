// Obsidian data layer: thin adapter that reuses the shared SyncEngine + createActions
// + memory LocalStore + GitHubTransport (zero duplicated sync/merge/domain logic).
// Pure TypeScript (no `obsidian` imports) so it runs in Node unit tests unchanged.

import {
  assertRepositoryIdentity,
  createGitHubTransport,
  type GitHubTransport,
} from '../../lib/sync/github-transport.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createActions } from '../../lib/usecases.ts';
import { projectFeed, type ProjectedFeed } from '../../lib/domain/projection.ts';
import { sha256Hex } from '../../lib/utils/encoding.ts';
import { buildSubmission } from '../../lib/domain/submissions.ts';
import type { CandidateItem, RecordKind } from '../../lib/domain/types.ts';

export interface RequestFnOptions {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface RequestFnResult {
  status: number;
  text: string;
  headers?: Record<string, string>;
}

export type RequestFn = (opts: RequestFnOptions) => Promise<RequestFnResult>;

export interface ObsidianStoreConfig {
  ownerRepo: string;
  branch: string;
  token: string;
}

export function localDateString(now: Date = new Date()): string {
  const localMs = now.getTime() - now.getTimezoneOffset() * 60000;
  return new Date(localMs).toISOString().slice(0, 10);
}

export function createObsidianStore(
  initial: ObsidianStoreConfig,
  requestFn: RequestFn,
) {
  let cfg = { ...initial };
  let transport: GitHubTransport | null = null;
  let generation = 0;
  const pinned = new Map<string, number>();
  const caches = new Map<string, ReturnType<typeof createMemoryLocalStore>>();
  type Session = ReturnType<typeof createSession>;
  let active: Session | undefined;
  function checkSession(t: GitHubTransport) {
    if (transport !== t) throw new Error('工作区已切换');
  }
  function createSession(t: GitHubTransport, id: number) {
    const branch = cfg.branch || 'main';
    const key = JSON.stringify([id, branch]);
    const store = caches.get(key) ?? createMemoryLocalStore();
    caches.set(key, store);
    const engine = new SyncEngine({
      store,
      branch,
      expectedRepoId: id,
      getTransport: () => {
        checkSession(t);
        return t;
      },
      lock: { run: (work) => work() },
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 200))),
    });
    return {
      t,
      store,
      engine,
      actions: createActions({ store, deviceId: 'obsidian-plugin' }),
      cards: new WeakSet<CandidateItem>(),
    };
  }

  async function verified(t: GitHubTransport, writing = false) {
    const meta = await t.getRepoMeta();
    checkSession(t);
    const name = t.ownerRepo.toLowerCase();
    assertRepositoryIdentity(meta, t.ownerRepo, pinned.get(name), writing);
    pinned.set(name, meta.id);
    return meta;
  }

  async function sessionForRead() {
    if (active) return active;
    const t = getTransport();
    const meta = await verified(t);
    checkSession(t);
    return (active ??= createSession(t, meta.id));
  }

  function getTransport(): GitHubTransport {
    if (!cfg.token.trim() || !cfg.ownerRepo.trim()) {
      throw new Error('请先在插件设置中填写数据仓库 owner/repo 和 GitHub Token');
    }
    if (!transport) {
      const session = generation;
      const fetchImpl = (async (
        input: unknown,
        init?: RequestInit,
      ): Promise<Response> => {
        if (generation !== session) throw new Error('工作区已切换');
        const url = typeof input === 'string' ? input : (input as { url: string }).url;
        const headers: Record<string, string> = {};
        if (init?.headers) {
          new Headers(init.headers).forEach((v, k) => {
            headers[k] = v;
          });
        }
        // requestUrl has no RequestInit.cache option. Without revalidation,
        // Electron can return the old branch tip even after a successful push.
        if ((init?.method || 'GET') === 'GET' && init?.cache === 'no-store') {
          headers['cache-control'] = 'no-cache, no-store';
          headers.pragma = 'no-cache';
        }
        const body =
          typeof init?.body === 'string'
            ? init.body
            : init?.body !== undefined && init.body !== null
              ? String(init.body)
              : undefined;
        const res = await requestFn({
          url,
          method: init?.method || 'GET',
          headers,
          ...(body !== undefined ? { body } : {}),
        });
        if (generation !== session) throw new Error('工作区已切换');
        const status = res.status >= 200 && res.status <= 599 ? res.status : 502;
        const nullBody = status === 204 || status === 304;
        return new Response(nullBody ? null : res.text, {
          status,
          headers: res.headers || {
            'content-type': 'application/json',
          },
        });
      }) as typeof fetch;
      transport = createGitHubTransport({
        ownerRepo: cfg.ownerRepo.trim(),
        token: cfg.token.trim(),
        fetchImpl,
        timeoutMs: 25000,
      });
    }
    return transport;
  }

  return {
    get revision() {
      return generation;
    },

    get config() {
      return { ...cfg };
    },

    updateConfig(next: Partial<ObsidianStoreConfig>) {
      const updated = { ...cfg, ...next };
      if (
        updated.ownerRepo !== cfg.ownerRepo ||
        updated.branch !== cfg.branch ||
        updated.token !== cfg.token
      ) {
        generation++;
        transport = null;
        active = undefined;
      }
      cfg = updated;
    },

    async verifyConnection(): Promise<{ fullName: string }> {
      const t = getTransport();
      const meta = await verified(t);
      checkSession(t);
      await t.getBranchHead(cfg.branch || 'main');
      checkSession(t);
      return { fullName: meta.full_name };
    },

    async refresh(): Promise<ProjectedFeed> {
      const { t, engine, store, cards } = await sessionForRead();
      checkSession(t);
      try {
        await engine.sync();
      } catch (e) {
        checkSession(t);
        const err = e as { kind?: string };
        if (err?.kind !== 'retry' || !store.getSnapshot().base.headOid) throw e;
      }
      checkSession(t);
      const feed = await projectFeed(store.getSnapshot().state);
      checkSession(t);
      for (const item of feed.items) cards.add(item);
      return feed;
    },

    async triage(
      action: 'dismiss' | 'restore' | 'accept',
      item: CandidateItem,
      opts: { kind?: RecordKind; reason?: string } = {},
    ): Promise<{ status: 'committed' | 'unchanged'; commitSha: string }> {
      if (!active?.cards.has(item)) throw new Error('工作区已切换');
      const { actions, t, engine } = active;
      // 1. Apply locally on the memory store (shared usecases rules).
      if (action === 'dismiss') {
        await actions.dismiss(item.id, opts.reason || '');
      } else if (action === 'restore') {
        await actions.restore(item.id);
      } else {
        await actions.accept(item, opts.kind ? { kind: opts.kind } : {});
      }

      // 2. Push via the shared SyncEngine (3-way merge + atomic CAS + retry).
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          checkSession(t);
          const out = await engine.sync();
          checkSession(t);
          return {
            status: out.pushedFiles > 0 ? 'committed' : 'unchanged',
            commitSha: out.commitSha || out.remoteHead,
          };
        } catch (e) {
          checkSession(t);
          lastError = e;
          if ((e as { kind?: string }).kind !== 'retry') throw e;
          await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        }
      }
      throw lastError instanceof Error ? lastError : new Error('同步失败，请稍后重试');
    },

    async submitNote(input: {
      title: string;
      body: string;
      url?: string;
      topic?: string;
      category?: '论文' | '开源' | '研究' | '新闻' | '兴趣' | '博客';
      date?: string;
      batch?: string;
    }): Promise<{ path: string; status: 'created' | 'unchanged' }> {
      const date = input.date || localDateString();
      const title = (input.title || '').trim().slice(0, 240) || 'Untitled note';
      const cleanBody = (input.body || '').trim().slice(0, 3000) || title;
      const t = getTransport();
      const item = {
        title,
        category: input.category || '研究',
        url: input.url || '',
        topic: (input.topic || 'Obsidian').slice(0, 80),
        body: cleanBody,
      };
      // A single day can contain several revisions. Give an exact retry the
      // same path, then let the transport check the full immutable contents.
      const batch =
        input.batch ||
        'b' +
          parseInt((await sha256Hex(JSON.stringify(item))).slice(0, 9), 16)
            .toString(36)
            .padStart(7, '0');
      checkSession(t);
      const built = buildSubmission({
        date,
        task: 'agent-obsidian',
        batch,
        source: 'obsidian',
        items: [item],
      });
      let location = built.path;
      await verified(t, true);
      checkSession(t);
      const status = await t.createImmutableInboxFile({
        onLocation: (path) => {
          location = path;
        },
        branch: cfg.branch || 'main',
        path: built.path,
        text: built.text,
        opId: crypto.randomUUID(),
      });
      checkSession(t);
      return { path: location, status };
    },
  };
}

export type ObsidianStore = ReturnType<typeof createObsidianStore>;
