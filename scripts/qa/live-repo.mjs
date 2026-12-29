// Opt-in only. A fresh orphan branch prevents existing data entering the test.
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadQaCoords } from './qa-coords.mjs';

function requireThat(ok, reason) {
  if (!ok) throw Error(reason);
}

export function validateTarget(config, repo) {
  const name = config.qaRepo.toLowerCase();
  requireThat(
    /^[\w.-]+\/[\w.-]+$/.test(name) && !name.split('/').some((s) => /^\.+$/.test(s)),
    'QA name',
  );
  requireThat(
    config.formalRepo && name !== config.formalRepo.toLowerCase(),
    'QA separation',
  );
  requireThat(
    Number.isSafeInteger(config.qaRepoId) &&
      config.qaRepoId > 0 &&
      repo.id === config.qaRepoId &&
      repo.full_name?.toLowerCase() === name &&
      repo.owner?.login?.toLowerCase() === name.split('/')[0],
    'QA identity',
  );
  requireThat(
    repo.private === true &&
      repo.archived === false &&
      !repo.disabled &&
      repo.permissions?.push === true &&
      /^[\w.-]+$/.test(repo.default_branch),
    'QA permissions',
  );
}

export function reviewFixture(count = 100) {
  requireThat(Number.isInteger(count) && count > 0 && count <= 500, 'fixture size');
  const files = {};
  for (let start = 0; start < count; start += 8) {
    const task = 'agent-round' + start;
    const items = Array.from({ length: Math.min(8, count - start) }, (_, i) => ({
      title: 'Study ' + (i + start + 1),
      topic: 'Methods',
      category: '论文',
      body: 'Synthetic review ' + (i + start + 1),
      url: 'https://example.org/study/' + (i + start + 1),
    }));
    files['inbox/2026/01/12/' + task + '.json'] = JSON.stringify({
      date: '2026-01-12',
      task,
      items,
    });
  }
  return files;
}

const oid = (s) => typeof s === 'string' && /^[\da-f]{40}$/.test(s);
export function checkSubmission(body, target, branch, expected) {
  const input = body?.variables?.input;
  return (
    typeof body?.query === 'string' &&
    /^mutation CreateCommitOnBranch\(\$input: CreateCommitOnBranchInput!\) \{ createCommitOnBranch\(input: \$input\) \{ commit \{ oid \} \} \}$/.test(
      body.query.trim().replace(/\s+/g, ' '),
    ) &&
    input?.branch?.repositoryNameWithOwner === target &&
    input.branch.branchName === branch &&
    /^yjqa-[a-f0-9]{20}$/.test(branch) &&
    oid(expected) &&
    input.expectedHeadOid === expected
  );
}

function dropOwnedBranch(repo, branch, tip) {
  requireThat(/^yjqa-[a-f0-9]{20}$/.test(branch) && oid(tip), 'QA lease');
  const ref = 'refs/heads/' + branch;
  // Refuse deletion if another writer advanced our test branch after inspection.
  execFileSync(
    'git',
    [
      '-c',
      'credential.helper=',
      '-c',
      'credential.helper=!gh auth git-credential',
      'push',
      '--no-verify',
      '--force-with-lease=' + ref + ':' + tip,
      'https://github.com/' + repo + '.git',
      ':' + ref,
    ],
    {
      stdio: 'pipe',
      timeout: 60000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    },
  );
}

export async function isolatedBranch(work, options = {}) {
  const config = options.config ?? loadQaCoords();
  requireThat(
    /^[\w.-]+\/[\w.-]+$/.test(config.qaRepo) &&
      config.formalRepo &&
      config.formalRepo.toLowerCase() !== config.qaRepo.toLowerCase(),
    'QA separation',
  );
  const token =
    options.token ??
    execFileSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  requireThat(!!token, 'QA authentication');
  const fetcher = options.fetchImpl || fetch;
  const root = 'https://api.github.com/repos/' + config.qaRepo;
  const auth = {
    Authorization: 'Bearer ' + token,
    'User-Agent': 'Yanjian-QA',
    Accept: 'application/vnd.github+json',
  };
  async function api(path, body) {
    const res = await fetcher(root + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
    });
    requireThat(res.ok, 'QA API ' + res.status);
    return res.json();
  }
  const guard = async () => {
    const meta = await api('');
    validateTarget(config, meta);
    return meta.default_branch;
  };
  const defaultBranch = await guard();
  const branch = 'yjqa-' + randomBytes(10).toString('hex');
  requireThat(defaultBranch !== branch, 'QA protected branch');
  const head = async (ref = branch) => {
    const response = await api('/git/ref/heads/' + ref);
    requireThat(
      response.ref === 'refs/heads/' + ref && oid(response.object.sha),
      'QA ref',
    );
    return response.object.sha;
  };
  const before = await head(defaultBranch);
  const files = options.files ?? reviewFixture();
  const tree = Object.entries(files).map(([path, content]) => {
    requireThat(
      /^(inbox|records|data)\/[\w./-]+$/.test(path) &&
        !path.includes('..') &&
        typeof content === 'string',
      'QA file',
    );
    return { path, content, mode: '100644', type: 'blob' };
  });
  const rootTree = await api('/git/trees', { tree });
  const identity = { name: 'QA Fixture', email: 'fixture@example.org' };
  const start = await api('/git/commits', {
    message: 'Synthetic QA fixtures',
    tree: rootTree.sha,
    parents: [],
    author: identity,
    committer: identity,
  });
  requireThat(oid(start.sha), 'QA root');
  let tip = start.sha;
  await api('/git/refs', { ref: 'refs/heads/' + branch, sha: tip });
  try {
    requireThat((await head()) === tip, 'QA setup');
    async function forward(url, method, body) {
      const u = new URL(url);
      const prefix = new URL(root).pathname;
      const read =
        method === 'GET' &&
        (u.pathname === prefix || u.pathname.startsWith(prefix + '/'));
      const write =
        method === 'POST' &&
        u.pathname === '/graphql' &&
        checkSubmission(body, config.qaRepo, branch, tip);

      requireThat(
        u.origin === 'https://api.github.com' &&
          !u.username &&
          !u.password &&
          (read || write),
        'QA network scope',
      );
      if (write) await guard();
      const response = await fetcher(u, {
        method,
        headers: {
          ...auth,
          'Content-Type': 'application/json',
          ...(read &&
            u.pathname.startsWith(prefix + '/contents/') && {
              Accept: 'application/vnd.github.raw+json',
            }),
        },
        body: method === 'POST' ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
      });
      if (write && response.ok) {
        const data = await response.clone().json();
        const next = data.data?.createCommitOnBranch?.commit?.oid;
        if (next) {
          requireThat(oid(next), 'QA receipt');
          tip = next;
        }
      }
      return response;
    }
    const read = async (path) => {
      requireThat(/^[\w./-]+$/.test(path) && !path.includes('..'), 'QA path');
      const file = await api('/contents/' + path + '?ref=' + tip);
      requireThat(file.encoding === 'base64', 'QA file response');
      return Buffer.from(file.content, 'base64').toString('utf8');
    };
    return await work({
      repo: config.qaRepo,
      branch,
      head,
      forward,
      read,
      tip: () => tip,
      commit: () => api('/git/commits/' + tip),
    });
  } finally {
    requireThat(
      (await guard()) === defaultBranch && (await head()) === tip,
      'QA cleanup stopped: tip moved',
    );
    dropOwnedBranch(config.qaRepo, branch, tip);
    requireThat((await head(defaultBranch)) === before, 'QA default branch changed');
  }
}
