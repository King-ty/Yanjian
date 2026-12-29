import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppFacade } from '../../lib/app/app-facade.ts';
import { createCredentialStore } from '../../lib/platform/credentials.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { verifyRepository } from '../../lib/app/repository-identity.ts';

function memory() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}
const ownerRepo = 'reader/private-notes';
const token = 'test-only-synthetic';
const options = { ownerRepo, branch: 'main', remembered: false, token };
const ok = (status, body = {}) => new Response(JSON.stringify(body), { status });
function setup(t, config = {}) {
  const repo = createFakeGitHub({
    ownerRepo,
    repoId: 1729,
    initialFiles: config.files || {},
  });
  const storage = memory();
  const calls = [];
  const platform = {
    kind: 'web',
    workspace: createMemoryLocalStore(),
    credentials: createCredentialStore({ local: storage, session: memory() }),
    async fetch(url, init) {
      const req = {
        url,
        method: init?.method || 'GET',
        body: init?.body && JSON.parse(init.body),
      };
      calls.push(req);
      if (config.intercept) {
        const answer = await config.intercept(req, repo);
        if (answer) return answer;
      }
      if (config.empty) {
        if (url.endsWith('/git/ref/heads/main')) return ok(409);
        if (url.endsWith('/branches?per_page=1')) return ok(200, []);
        if (req.method === 'PUT') {
          config.empty = false;
          const res = await repo.fetch(url, init);
          if (config.lost) throw Error('closed after delivery');
          return res;
        }
      }
      return repo.fetch(url, init);
    },
    openExternal() {},
    downloadFile() {},
    syncLock: { run: (fn) => fn() },
    now: () => 1735200000000,
  };
  const facade = createAppFacade({ platform, storage });
  facade.setAutoSyncEnabled(false);
  t.after(() => facade.disconnectGitHub());
  return {
    repo,
    facade,
    platform,
    calls,
    writes: () =>
      calls.filter((c) => c.method !== 'GET' && c.body?.operationName !== 'ReadBlobs'),
  };
}
test('an explicit selection of a verified branchless private repository needs separate confirmation and no create-repository grant', async (t) => {
  const { repo, facade, writes } = setup(t, { empty: true });
  await assert.rejects(
    facade.connectWithPat(options),
    (e) => e.name === 'EmptyRepository' && e.repoId === 1729,
  );
  assert.equal(writes().length, 0);
  assert.equal(facade.getState().githubConnected, false);
  await facade.connectWithPat({
    ...options,
    initializeEmpty: true,
    expectedRepoId: 1729,
  });
  const first = writes()[0];
  assert.equal(first.method, 'PUT');
  assert.equal(
    first.url,
    'https://api.github.com/repos/' + ownerRepo + '/contents/data/aliases.json',
  );
  assert.equal(first.body.branch, 'main');
  assert.equal(first.body.sha, undefined);
  assert.equal(Buffer.from(first.body.content, 'base64').toString('utf8'), '{}\n');
  assert.equal(facade.getState().repositorySetup, 'initialized');
  assert.ok(facade.getState().lastSyncedAt);
  assert.ok(repo.readFileAtHead('data/state.json'));
  assert.ok(repo.readFileAtHead('data/desk.json'));
  assert.ok(writes().every((w) => w.url.endsWith('/graphql') || w === first));
  await facade.syncNow();
  assert.equal(writes().length, 2);
});

test('permissions and first sync differ, retry uses the same saved connection and preserves prior content', async (t) => {
  const files = {
    'README.md': 'original',
    'interests.md': 'existing interests\n',
    'inbox/2026-12-30-daily.json': '{"date":"2026-12-30","task":"daily","items":[]}',
  };
  const config = {
    files,
    intercept: ({ url }) => (url.includes('/git/commits/') ? ok(503) : null),
  };
  const { repo, facade, writes } = setup(t, config);
  await facade.connectWithPat(options);
  assert.equal(facade.getState().githubConnected, true);
  assert.equal(facade.getState().lastSyncedAt, null);
  assert.ok(facade.getState().lastError);
  assert.equal(writes().length, 0);
  config.intercept = null;
  await facade.syncNow();
  assert.ok(facade.getState().lastSyncedAt);
  assert.equal(facade.getState().lastError, null);
  assert.equal(facade.getState().repositorySetup, 'existing');
  for (const [path, raw] of Object.entries(files))
    assert.equal(repo.readFileAtHead(path), raw);
});

test('a failed initial content commit stays distinct, then retries without overwriting the README', async (t) => {
  const config = {
    files: { 'README.md': 'initial' },
    intercept: ({ url }) => (url.endsWith('/graphql') ? ok(403) : null),
  };
  const { repo, facade } = setup(t, config);
  await facade.connectWithPat(options);
  assert.equal(facade.getState().repositorySetup, 'initializing');
  assert.equal(facade.getState().lastSyncedAt, null);
  assert.ok(facade.getState().lastError);
  config.intercept = null;
  await facade.syncNow();
  assert.equal(facade.getState().repositorySetup, 'initialized');
  assert.equal(repo.readFileAtHead('README.md'), 'initial');
});

test('read-only, public, replaced, non-default, cancelled or no-longer-empty repositories never get a bootstrap write', async (t) => {
  for (const override of [
    { private: false },
    { archived: true },
    { id: 18 },
    { default_branch: 'trunk' },
    { permissions: { push: false } },
  ]) {
    const config = {
      empty: true,
      intercept: ({ url }) =>
        url.endsWith(ownerRepo)
          ? ok(200, {
              private: true,
              full_name: ownerRepo,
              id: 1729,
              default_branch: 'main',
              ...override,
            })
          : null,
    };
    const { writes, facade } = setup(t, config);
    await assert.rejects(
      facade.connectWithPat({
        ...options,
        initializeEmpty: true,
        expectedRepoId: 1729,
      }),
    );
    assert.equal(writes().length, 0);
  }
  for (const list of [[{ name: 'another' }], null, { message: 'error' }, []]) {
    const config = {
      empty: true,
      intercept: ({ url }) =>
        url.endsWith('/branches?per_page=1') ? ok(200, list) : null,
    };
    const { platform, writes } = setup(t, config);
    await assert.rejects(
      verifyRepository(
        platform.fetch,
        token,
        { ownerRepo, branch: 'main', expectedRepoId: 1729 },
        {
          verifyBranch: true,
          requirePush: true,
          initializeEmpty: true,
          current: () => false,
        },
      ),
    );
    assert.equal(writes().length, 0);
  }
});

test('lost creation response is reconciled on a new verification without repeating the PUT', async (t) => {
  const { facade, writes } = setup(t, { empty: true, lost: true });
  const input = { ...options, initializeEmpty: true, expectedRepoId: 1729 };
  await assert.rejects(facade.connectWithPat(input));
  assert.equal(facade.getState().githubConnected, false);
  await facade.connectWithPat(input);
  assert.equal(writes().filter((w) => w.method === 'PUT').length, 1);
  assert.ok(facade.getState().lastSyncedAt);
});

test('recheck the numeric id and default branch before creating a file, including a missing ref reported as 404', async (t) => {
  for (const changed of [
    { id: 1730 },
    { default_branch: 'other' },
    { private: false },
    { permissions: { push: false } },
  ]) {
    let checks = 0;
    const { facade, writes } = setup(t, {
      empty: true,
      intercept: ({ url }) => {
        if (url.endsWith('/git/ref/heads/main')) return ok(404);
        if (!url.endsWith(ownerRepo)) return null;
        checks++;
        return ok(200, {
          private: true,
          full_name: ownerRepo,
          id: 1729,
          default_branch: 'main',
          permissions: { push: true },
          ...(checks === 2 ? changed : {}),
        });
      },
    });
    await assert.rejects(
      facade.connectWithPat({
        ...options,
        expectedRepoId: 1729,
        initializeEmpty: true,
      }),
    );
    assert.equal(checks, 2);
    assert.equal(writes().length, 0);
  }
});

test('a concurrent file, unconfirmed create or malformed branches reply cannot replace data or save a false success', async (t) => {
  for (const mode of ['badList', 'occupied', 'badSha', 'badJSON']) {
    const path = 'data/aliases.json';
    const prior = '{"preserve":"existing"}\n';
    const { repo, facade, writes } = setup(t, {
      empty: true,
      files: { [path]: prior },
      intercept: ({ url, method }) => {
        if (mode === 'badList' && url.endsWith('/branches?per_page=1'))
          return new Response('bad');
        if (method !== 'PUT') return null;
        if (mode === 'occupied') return ok(422);
        if (mode === 'badJSON') return new Response('bad', { status: 201 });
        return ok(201, {
          content: { path, sha: '9'.repeat(40) },
          commit: { sha: 'f'.repeat(40) },
        });
      },
    });
    await assert.rejects(
      facade.connectWithPat({
        ...options,
        expectedRepoId: 1729,
        initializeEmpty: true,
      }),
    );
    assert.equal(writes().length, mode === 'badList' ? 0 : 1);
    assert.equal(repo.readFileAtHead(path), prior);
    assert.equal(facade.getState().githubConnected, false);
  }
});
