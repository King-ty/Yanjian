import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkSubmission,
  reviewFixture,
  validateTarget,
  isolatedBranch,
} from '../../scripts/qa/live-repo.mjs';

const config = { qaRepo: 'sample/fixtures', formalRepo: 'sample/other', qaRepoId: 123 };
const meta = {
  id: 123,
  full_name: 'sample/fixtures',
  owner: { login: 'sample' },
  private: true,
  archived: false,
  default_branch: 'main',
  permissions: { push: true },
};

test('isolated QA checks repo identity, ownership, visibility, permissions and separation before writing', async () => {
  validateTarget(config, meta);
  assert.throws(() =>
    validateTarget({ ...config, formalRepo: 'Sample/Fixtures' }, meta),
  );
  for (const mismatch of [
    { id: 124 },
    { owner: { login: 'other' } },
    { full_name: 'sample/other' },
    { private: false },
    { archived: true },
    { disabled: true },
    { permissions: { push: false } },
  ]) {
    const methods = [];
    await assert.rejects(
      isolatedBranch(() => assert.fail('not reached'), {
        config,
        token: 'synthetic',
        fetchImpl: async (_, init) => {
          methods.push(init.method);
          return Response.json({ ...meta, ...mismatch });
        },
      }),
      /QA/,
    );
    assert.deepEqual(methods, ['GET']);
  }
});

test('only the app mutation targeting the freshly leased branch can advance its known head', () => {
  const branch = 'yjqa-' + 'e'.repeat(20);
  const head = 'd'.repeat(40);
  const body = {
    query:
      'mutation CreateCommitOnBranch($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }',
    variables: {
      input: {
        branch: { repositoryNameWithOwner: config.qaRepo, branchName: branch },
        expectedHeadOid: head,
      },
    },
  };
  assert.equal(checkSubmission(body, config.qaRepo, branch, head), true);
  for (const args of [
    [config.formalRepo, branch, head],
    [config.qaRepo, 'main', head],
    [config.qaRepo, branch, 'a'.repeat(40)],
  ])
    assert.equal(checkSubmission(body, ...args), false);
  assert.equal(
    checkSubmission(
      { ...body, query: body.query + ' mutation Other {}' },
      config.qaRepo,
      branch,
      head,
    ),
    false,
  );
  assert.equal(checkSubmission({}, config.qaRepo, branch, head), false);
});

test('a fixture has 100 distinct candidates and uses only immutable dated inbox paths', () => {
  const files = reviewFixture();
  assert.ok(
    Object.keys(files).every((p) =>
      /^inbox\/2026\/01\/12\/agent-round\d+\.json$/.test(p),
    ),
  );
  const items = Object.values(files).flatMap((s) => JSON.parse(s).items);
  assert.equal(items.length, 100);
  assert.equal(new Set(items.map((i) => i.url)).size, 100);
  assert.throws(() => reviewFixture(-1));
});
