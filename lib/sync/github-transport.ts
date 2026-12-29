import type { InitialReader } from './initial-download.ts';
import {
  EMPTY_TREE_SHA,
  listTreeDir,
  treeShaOK,
  TreeReadError,
} from '../domain/git-trees.ts';
import {
  reportPath,
  isDiscussionPath,
  inboxDirectory,
  reportLocation,
  validIsoDate,
} from '../domain/reports.ts';
import {
  recordFileRe,
  decisionsPathRe,
  jsonEquivalent,
  type FileChange,
} from '../domain/workspace.ts';
import { SyncError, HeadMovedError, AmbiguousCommitError } from './errors.ts';
import { needsTree, publishTree } from './atomic-tree.ts';
import { textToBase64 } from '../utils/encoding.ts';
import {
  createHttpClient,
  encPath,
  assertSafeRelativePath,
  SHA40,
} from './http-client.ts';

export interface RepoMeta {
  id: number;
  private: boolean;
  full_name: string;
  default_branch?: string;
  archived?: boolean;
  permissions?: { push?: boolean };
}

export function assertRepositoryIdentity(
  meta: RepoMeta,
  ownerRepo: string,
  expectedRepoId?: number,
  requirePush = false,
) {
  if (meta.archived)
    throw new SyncError('blocked', '数据仓库必须是 Private 私有且未归档的仓库');
  if (meta.private !== true)
    throw new SyncError('blocked', '为保护研究隐私，数据仓库必须是 Private 私有仓库');
  if (
    !Number.isSafeInteger(meta.id) ||
    meta.id < 1 ||
    meta.full_name?.toLowerCase() !== ownerRepo.toLowerCase() ||
    (expectedRepoId !== undefined && meta.id !== expectedRepoId)
  )
    throw new SyncError('blocked', '仓库数字 ID 与预期不符');
  const perms = meta.permissions;
  if (requirePush && perms?.push === false)
    throw new SyncError(
      'blocked',
      '该 Token 对此仓库只有读取权限，请使用具备 Contents 读写权限的 Fine-grained Token',
    );
}

export type TreeOptions = {
  reviewOnly?: boolean;
  date?: string;
  directories?: Record<string, string>;
  previous?: { directories: Record<string, string>; files: Record<string, string> };
};

export interface GitHubTransport {
  readInitial?: InitialReader;
  readonly ownerRepo: string;
  getRepoMeta(): Promise<RepoMeta>;
  getBranchHead(branch: string): Promise<string>;
  listTrackedPaths(ref: string, opts?: TreeOptions): Promise<Map<string, string>>;
  listIndexParts(
    ref: string,
    dataTree?: string,
  ): Promise<{ parts: Map<string, string>; headerBytes?: number }>;
  readFilesAt(ref: string, paths: string[]): Promise<Map<string, string | null>>;
  commitFiles(opts: {
    branch: string;
    expectedHeadOid: string;
    headline: string;
    opId: string;
    changes: FileChange[];
  }): Promise<{ commitSha: string }>;
  findCommitByOpId(
    branch: string,
    opId: string,
    limit?: number,
  ): Promise<string | null>;
  createImmutableInboxFile(opts: {
    branch: string;
    path: string;
    text: string;
    sourceSlug?: string;
    onLocation?: (path: string) => void;
    opId: string;
  }): Promise<'created' | 'unchanged'>;
}

export const TRACKED_DATA_FILES = new Set([
  'data/state.json',
  'data/feedback.json',
  'data/tombstones.json',
  'data/aliases.json',
  'data/integrations.json',
]);

export function isTrackedSyncPath(p: string): boolean {
  if (p === 'data/desk.json' || isDiscussionPath(p)) return true; // tracked by sha so we know when to emit, never fetched for parse
  if (TRACKED_DATA_FILES.has(p)) return true;
  if (decisionsPathRe.test(p)) return true;
  if (recordFileRe.test(p)) return true;
  if (p === 'interests.md') return true;
  return reportPath.test(p);
}

export function createGitHubTransport(opts: {
  ownerRepo: string;
  token: string | (() => string);
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  concurrency?: number;
  apiBase?: string;
  graphqlUrl?: string;
  batchInitial?: boolean;
  rateWindow?: import('./http-client.ts').RateWindow;
}): GitHubTransport {
  if (!/^[\w.-]+\/[\w.-]+$/.test(opts.ownerRepo)) {
    throw new Error('Invalid owner/repo');
  }
  const ownerRepo = opts.ownerRepo;
  const apiBase = opts.apiBase || 'https://api.github.com/repos/' + ownerRepo;
  const graphqlUrl = opts.graphqlUrl || 'https://api.github.com/graphql';
  const fetchImpl = opts.fetchImpl || ((input, init) => fetch(input, init));
  const request = createHttpClient({
    token: opts.token,
    fetchImpl,
    timeoutMs: opts.timeoutMs ?? 25000,
    concurrency: opts.concurrency ?? 6,
    rateWindow: opts.rateWindow,
  });

  async function getJson<T>(path: string): Promise<T> {
    const res = await request(apiBase + path);
    return (await res.json()) as T;
  }

  const getTree = async (refOrSha: string) =>
    getJson<unknown>('/git/trees/' + encodeURIComponent(refOrSha));

  const CREATE_COMMIT_MUTATION = `
mutation CreateCommitOnBranch($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) {
    commit { oid }
  }
}`;

  return {
    ownerRepo,
    ...(opts.batchInitial
      ? {
          async readInitial(args: Parameters<InitialReader>[0]) {
            const { graphReader } = await import('./graphql-download.ts');
            return graphReader(
              ownerRepo,
              (body) => request(graphqlUrl, { method: 'POST', body }),
              opts.rateWindow,
            )(args);
          },
        }
      : {}),

    async getRepoMeta() {
      return getJson<RepoMeta>('');
    },

    async getBranchHead(branch: string) {
      if (!/^[\w.-]{1,200}$/.test(branch) || branch.includes('..')) {
        throw new SyncError('blocked', 'Invalid branch name', { status: 400 });
      }
      const ref = await getJson<{ object?: { sha?: string } }>(
        '/git/ref/heads/' + encodeURIComponent(branch),
      );
      const sha = ref?.object?.sha || '';
      if (!SHA40.test(sha)) throw new SyncError('retry', 'GitHub 分支 SHA 返回异常');
      return sha;
    },

    async listTrackedPaths(ref: string, opts: TreeOptions = {}) {
      if (!SHA40.test(ref)) throw new Error('Expected 40-char commit SHA');
      const commit = await getJson<{ tree?: { sha?: string } }>(
        '/git/commits/' + encodeURIComponent(ref),
      );
      const rootSha = commit?.tree?.sha || '';
      if (!SHA40.test(rootSha))
        throw new SyncError('retry', 'GitHub commit tree 返回异常');

      const out = new Map<string, string>();
      const dirs = opts.directories ?? {};
      if (opts.date && !validIsoDate(opts.date)) throw new Error('Invalid inbox date');
      const previous = opts.date ? undefined : opts.previous;
      const isTrackedDir = (dir: string) =>
        inboxDirectory(dir, opts.date) ||
        dir === 'data' ||
        dir === 'data/decisions' ||
        (!opts.reviewOnly && dir === 'data/discussions') ||
        (!opts.reviewOnly &&
          /^(?:records|records\/(?:paper|note|idea|question))$/.test(dir));
      // Follow the child's tree SHA directly. Reusing a directory also
      // accounts for deletions because only children of the new root survive.
      async function visit(sha: string, dir: string): Promise<void> {
        if (!treeShaOK(sha)) throw new TreeReadError();
        const prefix = dir ? dir + '/' : '';
        dirs[dir] = sha;
        // GitHub may return 404 for the empty tree even on a readable branch.
        // Do not infer emptiness from HTTP errors or reuse stale cached files.
        if (sha === EMPTY_TREE_SHA) return;
        if (previous && previous.directories[dir] === sha) {
          for (const [path, oid] of Object.entries(previous.directories))
            if (path.startsWith(prefix)) dirs[path] = oid;
          for (const [path, oid] of Object.entries(previous.files))
            if (path.startsWith(prefix) && isTrackedSyncPath(path)) out.set(path, oid);
          return;
        }
        const rows = await listTreeDir(getTree, sha);
        for (const row of rows) {
          if (!row.path || row.path.includes('/') || row.path.includes('\\'))
            throw new TreeReadError();
          const p = prefix + row.path;
          if (
            p === 'data/index' &&
            row.type === 'tree' &&
            row.mode === '040000' &&
            treeShaOK(row.sha)
          ) {
            // Cache its ID without traversing derived data during pull.
            dirs[p] = row.sha;
          } else if (row.type === 'tree' && row.mode === '040000' && isTrackedDir(p)) {
            await visit(row.sha, p);
          } else if (row.type === 'blob' && isTrackedSyncPath(p)) {
            if (
              opts.date &&
              p.startsWith('inbox/') &&
              reportLocation(p)?.date !== opts.date
            )
              continue;
            if (!treeShaOK(row.sha)) throw new TreeReadError();
            out.set(p, row.sha);
          }
        }
      }
      await visit(rootSha, '');
      return out;
    },

    async listIndexParts(ref, dataTree) {
      if (!SHA40.test(ref) || (dataTree !== undefined && !SHA40.test(dataTree)))
        throw new TreeReadError();
      const data = await listTreeDir(getTree, dataTree ?? ref, dataTree ? '' : 'data');
      const dir = data.find((row) => row.path === 'index');
      const headerBytes = data.find((row) => row.path === 'desk.json')?.size;
      const parts = new Map<string, string>();
      if (dir) {
        if (dir.type !== 'tree' || dir.mode !== '040000' || !treeShaOK(dir.sha))
          throw new TreeReadError();
        for (const row of await listTreeDir(getTree, dir.sha)) {
          if (!/^[a-f0-9]{64}\.json$/.test(row.path)) continue;
          if (row.type !== 'blob' || row.mode !== '100644' || !treeShaOK(row.sha))
            throw new TreeReadError();
          parts.set('data/index/' + row.path, row.sha);
        }
      }
      return { parts, headerBytes };
    },

    async readFilesAt(ref: string, paths: string[]) {
      if (!SHA40.test(ref)) throw new Error('Expected 40-char commit SHA');
      const unique = [...new Set(paths)].sort();
      const result = new Map<string, string | null>();
      await Promise.all(
        unique.map(async (p) => {
          assertSafeRelativePath(p);
          // request() itself acquires the shared limiter; never nest limiter.run here.
          const res = await request(
            apiBase + '/contents/' + encPath(p) + '?ref=' + encodeURIComponent(ref),
            { method: 'GET', raw: true },
            true,
          );
          if (res.status === 404) {
            result.set(p, null);
            return;
          }
          const buf = await res.arrayBuffer();
          if (buf.byteLength > 5 * 1024 * 1024) {
            throw new SyncError('blocked', '仓库文件过大，已停止读取', { status: 413 });
          }
          const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
          result.set(p, text);
        }),
      );
      return result;
    },

    async commitFiles({ branch, expectedHeadOid, headline, opId, changes }) {
      if (!SHA40.test(expectedHeadOid)) throw new Error('Invalid expectedHeadOid');
      if (!changes.length) throw new Error('Refusing empty commit');
      const seen = new Set<string>();
      for (const c of changes) {
        assertSafeRelativePath(c.path);
        if (seen.has(c.path))
          throw new SyncError('blocked', 'Duplicate path in batch commit');
        seen.add(c.path);
      }

      if (needsTree(changes)) {
        return publishTree({
          branch,
          expectedHeadOid,
          headline,
          opId,
          changes,
          request,
          apiBase,
          head: () => this.getBranchHead(branch),
        });
      }
      const additions = changes
        .filter((c) => c.content !== null)
        .map((c) => ({ path: c.path, contents: textToBase64(c.content as string) }));
      const deletions = changes
        .filter((c) => c.content === null)
        .map((c) => ({ path: c.path }));
      const input = {
        branch: { repositoryNameWithOwner: ownerRepo, branchName: branch },
        expectedHeadOid,
        message: {
          headline: headline.slice(0, 200),
          body: 'Yanjian-Op-ID: ' + opId,
        },
        fileChanges: { additions, deletions },
        clientMutationId: opId,
      };

      let res: Response;
      try {
        res = await request(graphqlUrl, {
          method: 'POST',
          body: JSON.stringify({
            operationName: 'CreateCommitOnBranch',
            query: CREATE_COMMIT_MUTATION,
            variables: { input },
          }),
        });
      } catch (err) {
        if (err instanceof SyncError && err.kind !== 'retry') throw err;
        // Network failure or 5xx during write: result is uncertain; verify before retrying.
        throw new AmbiguousCommitError(opId, expectedHeadOid, (err as Error)?.message);
      }

      let payload: {
        data?: { createCommitOnBranch?: { commit?: { oid?: string } | null } | null };
        errors?: Array<{
          message?: string;
          type?: string;
          extensions?: { type?: string; code?: string };
        }>;
      };
      try {
        payload = (await res.json()) as typeof payload;
      } catch {
        throw new AmbiguousCommitError(
          opId,
          expectedHeadOid,
          'Unreadable GraphQL response',
        );
      }

      if (payload.errors && payload.errors.length) {
        const first = payload.errors[0];
        const msg = String(first.message || '').slice(0, 240);
        const type =
          first.type || first.extensions?.type || first.extensions?.code || '';
        if (
          type === 'STALE_OBJECT' ||
          /expected branch to point|expectedHeadOid|expected.*oid.*mismatch|does not match the expected/i.test(
            msg,
          )
        ) {
          throw new HeadMovedError('分支在提交期间被更新（CAS 冲突），将合并后重试');
        }
        throw new SyncError('blocked', 'GitHub 拒绝了提交：' + msg, { status: 422 });
      }

      const oid = payload.data?.createCommitOnBranch?.commit?.oid || '';
      if (!SHA40.test(oid)) {
        throw new AmbiguousCommitError(
          opId,
          expectedHeadOid,
          'Missing commit oid in response',
        );
      }
      return { commitSha: oid };
    },

    async findCommitByOpId(branch: string, opId: string, limit = 30) {
      const commits = await getJson<
        Array<{ sha?: string; commit?: { message?: string } }>
      >(
        '/commits?sha=' +
          encodeURIComponent(branch) +
          '&per_page=' +
          Math.min(100, Math.max(1, limit)),
      );
      if (!Array.isArray(commits)) return null;
      const needle = 'Yanjian-Op-ID: ' + opId;
      for (const c of commits) {
        const msg = c?.commit?.message || '';
        if (msg.includes(needle) && c.sha && SHA40.test(c.sha)) return c.sha;
      }
      return null;
    },

    async createImmutableInboxFile({ branch, path, text, opId, onLocation }) {
      assertSafeRelativePath(path);
      const loc = reportLocation(path);
      if (!loc) {
        throw new SyncError(
          'blocked',
          'Inbox file path must be a valid immutable inbox report',
        );
      }
      const op = opId || crypto.randomUUID();
      for (let attempt = 0; attempt < 5; attempt++) {
        const head = await this.getBranchHead(branch);
        const twins = await this.readFilesAt(head, [loc.dated, loc.legacy]);
        const existing = [loc.dated, loc.legacy].filter((p) => twins.get(p) != null);
        if (existing.length) {
          if (existing.every((p) => jsonEquivalent(twins.get(p)!, text))) {
            onLocation?.(existing[0]);
            return 'unchanged';
          }
          throw new SyncError(
            'blocked',
            '同名候选文件已存在但内容不同，禁止覆盖不可变文件',
            { status: 409 },
          );
        }
        try {
          await this.commitFiles({
            branch,
            expectedHeadOid: head,
            headline: 'yanjian: submit ' + path.slice('inbox/'.length),
            opId: op + '-r' + attempt,
            changes: [{ path, content: text }],
          });
          return 'created';
        } catch (err) {
          if (err instanceof HeadMovedError) continue;
          if (err instanceof AmbiguousCommitError) {
            // Check whether commit already landed before retrying.
            const latest = await this.getBranchHead(branch);
            const landed = await this.readFilesAt(latest, [loc.dated, loc.legacy]);
            const paths = [loc.dated, loc.legacy].filter((p) => landed.get(p) != null);
            if (
              paths.length &&
              paths.every((p) => jsonEquivalent(landed.get(p)!, text))
            ) {
              onLocation?.(paths[0]);
              return paths.includes(path) ? 'created' : 'unchanged';
            }
            throw err;
          }
          throw err;
        }
      }
      throw new SyncError('retry', '分支持续被并发更新，投递稍后重试');
    },
  };
}
