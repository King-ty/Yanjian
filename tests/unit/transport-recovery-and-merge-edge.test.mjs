import test from 'node:test';
import assert from 'node:assert/strict';

import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import {
  SyncError,
  HeadMovedError,
  AmbiguousCommitError,
} from '../../lib/sync/errors.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const sha40 = 'a'.repeat(40);
const reportText = (title = 'T1') =>
  JSON.stringify({
    date: '2026-12-25',
    task: 'agent-radar',
    items: [{ title, category: '论文', url: 'https://example.com/p1', topic: 'AI', body: 'b' }],
  });

test('getBranchHead / listTrackedPaths / readFilesAt validation and tree traversal branches', async () => {
  const trees = new Map();
  const rootSha = '1'.repeat(40);
  const inboxSha = '2'.repeat(40);
  const dataSha = '3'.repeat(40);
  const decSha = '4'.repeat(40);
  const recSha = '5'.repeat(40);
  const paperSha = '6'.repeat(40);
  trees.set(rootSha, [
    { path: 'interests.md', type: 'blob', mode: '100644', sha: 'b'.repeat(40) },
    { path: 'inbox', type: 'tree', mode: '040000', sha: inboxSha },
    // data entry with wrong mode must be ignored by findTree('data') mode check
    { path: 'data', type: 'tree', mode: '100644', sha: dataSha },
    { path: 'records', type: 'tree', mode: '040000', sha: recSha },
  ]);
  trees.set(inboxSha, [
    { path: '2026-12-25-daily.json', type: 'blob', mode: '100644', sha: 'c'.repeat(40) },
    { path: 'notes.txt', type: 'blob', mode: '100644', sha: 'd'.repeat(40) },
  ]);
  trees.set(dataSha, [
    { path: 'state.json', type: 'blob', mode: '100644', sha: 'e'.repeat(40) },
    // decisions exists as blob (not tree) -> some(...) false branch -> decisions dir not listed
    { path: 'decisions', type: 'blob', mode: '100644', sha: 'f'.repeat(40) },
    { path: 'random.txt', type: 'blob', mode: '100644', sha: '1'.repeat(40) },
  ]);
  trees.set(recSha, [
    { path: 'paper', type: 'tree', mode: '040000', sha: paperSha },
    { path: 'unknownkind', type: 'tree', mode: '040000', sha: '2'.repeat(40) },
    { path: 'stray.md', type: 'blob', mode: '100644', sha: '3'.repeat(40) },
  ]);
  trees.set(paperSha, [
    { path: 'Q1.md', type: 'blob', mode: '100644', sha: '4'.repeat(40) },
    { path: 'README.txt', type: 'blob', mode: '100644', sha: '5'.repeat(40) },
  ]);

  let commitTreeSha = rootSha;
  let refShaValue = sha40;
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname.includes('/git/ref/heads/')) return json(200, { object: { sha: refShaValue } });
    if (u.pathname.includes('/git/commits/')) return json(200, { tree: { sha: commitTreeSha } });
    const m = /\/git\/trees\/([0-9a-f]+)$/.exec(u.pathname);
    if (m) return json(200, { sha: m[1], tree: trees.get(m[1]) || [], truncated: false });
    if (u.pathname.includes('/contents/')) {
      if (u.searchParams.get('big') === '1') return new Response(new Uint8Array(5 * 1024 * 1024 + 1), { status: 200 });
      if (u.pathname.includes('missing')) return new Response('no', { status: 404 });
      if (u.pathname.includes('badutf')) return new Response(new Uint8Array([0xff, 0xfe, 0x7b]), { status: 200 });
      return new Response('file-content', { status: 200, headers: { 'content-type': 'application/octet-stream' } });
    }
    return json(404, {});
  };
  const t = createGitHubTransport({ ownerRepo: 'o/data', token: 'tok', fetchImpl });

  await assert.rejects(t.getBranchHead('feat/slash'), (e) => e instanceof SyncError && e.status === 400);
  await assert.rejects(t.getBranchHead('a..b'), (e) => e.status === 400);
  refShaValue = 'short-sha';
  await assert.rejects(t.getBranchHead('main'), (e) => e.kind === 'retry' && /分支 SHA/.test(e.message));
  refShaValue = sha40;
  assert.equal(await t.getBranchHead('main'), sha40);

  await assert.rejects(t.listTrackedPaths('not-a-sha'), /40-char/);
  commitTreeSha = 'short';
  await assert.rejects(t.listTrackedPaths(sha40), (e) => e.kind === 'retry' && /tree/.test(e.message));
  commitTreeSha = rootSha;
  const tracked = await t.listTrackedPaths(sha40);
  // root sha commit has .git tree? fake getTree is /git/trees/<commitSha> — transport calls /git/commits/<ref> for tree.sha then listTreeDir(getTree, rootSha, '')
  assert.ok(tracked.has('interests.md'));
  assert.ok(tracked.has('inbox/2026-12-25-daily.json'));
  assert.ok(!tracked.has('inbox/notes.txt'));
  assert.ok(!tracked.has('data/state.json'), 'data tree with mode 100644 not traversed as dir');
  assert.ok(tracked.has('records/paper/Q1.md'));
  assert.ok(!tracked.has('records/paper/README.txt'));
  assert.ok(!tracked.has('records/unknownkind/whatever.md'));

  // Proper data dir traversal with decisions dir type=tree to cover decisionsPathRe branch
  trees.set(rootSha, trees.get(rootSha).map((e) => (e.path === 'data' ? { ...e, mode: '040000' } : e)));
  trees.set(decSha, [
    { path: '2026-12.json', type: 'blob', mode: '100644', sha: '6'.repeat(40) },
    { path: 'notes.txt', type: 'blob', mode: '100644', sha: '7'.repeat(40) },
  ]);
  trees.set(dataSha, [
    { path: 'state.json', type: 'blob', mode: '100644', sha: 'e'.repeat(40) },
    { path: 'random.txt', type: 'blob', mode: '100644', sha: '1'.repeat(40) },
    { path: 'decisions', type: 'tree', mode: '040000', sha: decSha },
  ]);
  const tracked2 = await t.listTrackedPaths(sha40);
  assert.ok(tracked2.has('data/state.json'));
  assert.ok(tracked2.has('data/decisions/2026-12.json'));
  assert.ok(!tracked2.has('data/decisions/notes.txt'));
  assert.ok(!tracked2.has('data/random.txt'));

  // readFilesAt: dedup + 404 null + big file + invalid ref + unsafe path + bad utf8
  await assert.rejects(t.readFilesAt('bad-ref', ['a']), /40-char/);
  await assert.rejects(t.readFilesAt(sha40, ['../escape']), (e) => e.kind === 'blocked');
  const bigFetch = async (url) => {
    if (String(url).includes('bigfile')) return new Response(new Uint8Array(5 * 1024 * 1024 + 1), { status: 200 });
    if (String(url).includes('missing')) return new Response('no', { status: 404 });
    if (String(url).includes('badutf')) return new Response(new Uint8Array([0xff, 0xfe]), { status: 200 });
    return new Response('hello world', { status: 200 });
  };
  const t2 = createGitHubTransport({ ownerRepo: 'o/data', token: 'tok', fetchImpl: bigFetch });
  const m = await t2.readFilesAt(sha40, ['ok.md', 'ok.md', 'missing.md']);
  assert.equal(m.get('ok.md'), 'hello world');
  assert.equal(m.get('missing.md'), null);
  assert.equal(m.size, 2);
  await assert.rejects(t2.readFilesAt(sha40, ['bigfile.md']), (e) => e.status === 413 && e.kind === 'blocked');
  await assert.rejects(t2.readFilesAt(sha40, ['badutf.md']), TypeError);
});

function mkTransportWithGraphql(graphqlHandler, baseFake) {
  const baseFetch = baseFake ? baseFake.fetch : null;
  const fetchImpl = async (url, init = {}) => {
    if (String(url).includes('/graphql')) return graphqlHandler(url, init);
    return baseFetch(url, init);
  };
  return createGitHubTransport({ ownerRepo: 'owner/research-desk', token: 'tok', fetchImpl, sleep: async () => {} });
}

test('commitFiles validation, >50 chunking, GraphQL error variants and AmbiguousCommitError wrapping', async (t) => {
  const baseFake = createFakeGitHub({ ownerRepo: 'owner/research-desk' });
  let headOid = baseFake.head();

  // Simple transport validation errors (no network needed)
  const tVal = createGitHubTransport({ ownerRepo: 'owner/research-desk', token: 'tok', fetchImpl: baseFake.fetch });
  await assert.rejects(tVal.commitFiles({ branch: 'main', expectedHeadOid: 'bad', headline: 'h', opId: 'o', changes: [{ path: 'records/note/a.md', content: 'x' }] }), /Invalid expectedHeadOid/);
  await assert.rejects(tVal.commitFiles({ branch: 'main', expectedHeadOid: baseFake.head(), headline: 'h', opId: 'o', changes: [] }), /Refusing empty commit/);
  await assert.rejects(tVal.commitFiles({ branch: 'main', expectedHeadOid: baseFake.head(), headline: 'h', opId: 'o', changes: [{ path: 'a.md', content: '1' }, { path: 'a.md', content: '2' }] }), (e) => e instanceof SyncError && /Duplicate path/.test(e.message));

  // 105 file changes -> 3 GraphQL chunks (50, 50, 5) with sequential expectedHeadOid chaining
  const gqlInputs = [];
  const chunkFetch = async (url, init = {}) => {
    if (String(url).includes('/graphql')) {
      const body = JSON.parse(String(init.body));
      gqlInputs.push(body.variables.input);
      // Delegate to fake github GraphQL handler
      return baseFake.fetch(url, init);
    }
    return baseFake.fetch(url, init);
  };
  const tChunk = createGitHubTransport({ ownerRepo: 'owner/research-desk', token: 'tok', fetchImpl: chunkFetch });
  const changes = Array.from({ length: 105 }, (_, i) => ({ path: `records/note/c${i}.md`, content: 'body ' + i }));
  const outChunk = await tChunk.commitFiles({ branch: 'main', expectedHeadOid: headOid, headline: 'bulk commit', opId: 'bulk-op', changes });
  assert.equal(gqlInputs.length, 3);
  assert.deepEqual(gqlInputs.map((g) => g.fileChanges.additions.length), [50, 50, 5]);
  assert.deepEqual(gqlInputs.map((g) => g.clientMutationId), ['bulk-op-1', 'bulk-op-2', 'bulk-op-3']);
  assert.equal(gqlInputs[0].expectedHeadOid, headOid);
  assert.notEqual(gqlInputs[1].expectedHeadOid, headOid, 'chunk 2 expectedHeadOid advances to chunk 1 commit');
  assert.notEqual(gqlInputs[2].expectedHeadOid, gqlInputs[1].expectedHeadOid, 'chunk 3 expectedHeadOid advances to chunk 2 commit');
  // Sequential chaining check: each subsequent expectedHeadOid matches previous commit oid from fake response not directly available -> verify branch head advanced 3 times and final sha matches last commit
  assert.equal(outChunk.commitSha, baseFake.head());
  for (let i = 0; i < 105; i++) assert.ok(baseFake.readFileAtHead(`records/note/c${i}.md`) !== null);
  assert.ok(gqlInputs[0].clientMutationId.endsWith('-1'));

  // Single chunk clientMutationId has NO suffix
  gqlInputs.length = 0;
  await tChunk.commitFiles({ branch: 'main', expectedHeadOid: baseFake.head(), headline: 'one', opId: 'single-op', changes: [{ path: 'records/note/single.md', content: 's' }] });
  assert.equal(gqlInputs[0].clientMutationId, 'single-op');

  // Error mapping variants via direct graphql stub
  const gqlCases = [
    [json(200, { data: { createCommitOnBranch: null }, errors: [{ message: 'other', type: '', extensions: { code: 'STALE_OBJECT' } }] }), (e) => e instanceof HeadMovedError],
    [json(200, { data: null, errors: [{ message: 'expectedHeadOid mismatch details' }] }), (e) => e instanceof HeadMovedError],
    [json(200, { data: null, errors: [{ message: 'Z'.repeat(300), extensions: { type: 'FORBIDDEN' } }] }), (e) => e instanceof SyncError && e.status === 422 && e.message.length <= 15 + 240 && e.kind === 'blocked'],
    [new Response('<html>bad</html>', { status: 200 }), (e) => e instanceof AmbiguousCommitError && /Unreadable GraphQL response/.test(e.message)],
    [json(200, { data: {} }), (e) => e instanceof AmbiguousCommitError && /Missing commit oid/.test(e.message)],
    [json(401, { message: 'Bad credentials' }), (e) => e instanceof SyncError && e.kind === 'unauthorized' && !(e instanceof AmbiguousCommitError)],
  ];
  for (const [resp, check] of gqlCases) {
    const tr = mkTransportWithGraphql(async () => resp, baseFake);
    await assert.rejects(tr.commitFiles({ branch: 'main', expectedHeadOid: baseFake.head(), headline: 'h', opId: 'op-x', changes: [{ path: 'records/note/x.md', content: 'x' }] }), check);
  }
  // Network drop during POST -> AmbiguousCommitError; HTTP 500 -> SyncError retry caught & wrapped into AmbiguousCommitError
  for (const impl of [
    async () => { throw new TypeError('socket hang up'); },
    async () => json(500, { message: 'Internal' }),
  ]) {
    const tr = mkTransportWithGraphql(impl, baseFake);
    await assert.rejects(tr.commitFiles({ branch: 'main', expectedHeadOid: baseFake.head(), headline: 'h', opId: 'op-net', changes: [{ path: 'records/note/x.md', content: 'x' }] }), (e) => e instanceof AmbiguousCommitError);
  }

  // findCommitByOpId branches
  const trFind = createGitHubTransport({
    ownerRepo: 'owner/research-desk',
    token: 'tok',
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('empty-list')) return json(200, {});
      if (u.includes('per_page=')) {
        if (u.includes('per_page=1&')) return json(200, {});
      }
      return json(200, [
        { sha: 'short', commit: { message: 'Yanjian-Op-ID: target-op' } },
        { sha: 'b'.repeat(40), commit: {} },
        { commit: { message: 'Yanjian-Op-ID: target-op' } },
        { sha: 'c'.repeat(40), commit: { message: 'Yanjian-Op-ID: target-op' } },
      ]);
    },
  });
  assert.equal(await trFind.findCommitByOpId('main', 'target-op'), 'c'.repeat(40));
  const trFindEmpty = createGitHubTransport({
    ownerRepo: 'owner/research-desk',
    token: 'tok',
    fetchImpl: async (url) => {
      assert.ok(String(url).includes('per_page=1'), 'limit=0 clamped to 1');
      return json(200, { not: 'array' });
    },
  });
  assert.equal(await trFindEmpty.findCommitByOpId('main', 'x', 0), null);
});

test('createImmutableInboxFile path guards, canonical unchanged, AmbiguousCommit landed/different/missing and non-retry rethrow', async (t) => {
  // Path guards
  const baseFake = createFakeGitHub({ ownerRepo: 'owner/research-desk' });
  const tPath = createGitHubTransport({ ownerRepo: 'owner/research-desk', token: 'tok', fetchImpl: baseFake.fetch });
  await assert.rejects(tPath.createImmutableInboxFile({ branch: 'main', path: 'data/state.json', text: '{}', opId: 'o' }), (e) => e.kind === 'blocked' && /Inbox file path/.test(e.message));
  await assert.rejects(tPath.createImmutableInboxFile({ branch: 'main', path: 'inbox/bad-name.json', text: '{}', opId: 'o' }), /Inbox file path/);

  // Pre-existing canonical-equivalent JSON (different whitespace & key order) -> unchanged, no GraphQL calls
  const pathA = 'inbox/2026-12-25-agent-radar.json';
  const pretty = JSON.stringify(JSON.parse(reportText('Same')), null, 4) + '\n\n';
  const fPre = createFakeGitHub({ ownerRepo: 'owner/research-desk', initialFiles: { [pathA]: pretty } });
  let gqlCalls = 0;
  const tPre = mkTransportWithGraphql(async () => { gqlCalls++; return json(500, {}); }, fPre);
  assert.equal(await tPre.createImmutableInboxFile({ branch: 'main', path: pathA, text: reportText('Same'), opId: 'op1' }), 'unchanged');
  assert.equal(gqlCalls, 0);

  // Pre-existing different -> 409 conflict
  const fConflict = createFakeGitHub({ ownerRepo: 'owner/research-desk', initialFiles: { [pathA]: reportText('Original') } });
  const tConflict = mkTransportWithGraphql(async () => json(500, {}), fConflict);
  await assert.rejects(tConflict.createImmutableInboxFile({ branch: 'main', path: pathA, text: reportText('Different!'), opId: 'op2' }), (e) => e.status === 409 && /禁止覆盖/.test(e.message));

  // AmbiguousCommitError and server DID land same content -> returns 'created' without extra commit
  {
    const f = createFakeGitHub({ ownerRepo: 'owner/research-desk' });
    let dropped = false;
    const tr = mkTransportWithGraphql(async (url, init) => {
      if (!dropped) {
        dropped = true;
        await f.externalCommit({ [pathA]: reportText('Ambiguous') }, 'landed despite drop');
        throw new TypeError('response lost after commit');
      }
      return f.fetch(url, init);
    }, f);
    assert.equal(await tr.createImmutableInboxFile({ branch: 'main', path: pathA, text: reportText('Ambiguous'), opId: 'op-amb1' }), 'created');
    assert.equal(f.commitCount(), 2, 'initial + exactly one landed commit, no duplicate retry commit');
  }

  // AmbiguousCommitError and server landed DIFFERENT content -> rethrows AmbiguousCommitError
  {
    const f = createFakeGitHub({ ownerRepo: 'owner/research-desk' });
    let dropped = false;
    const tr = mkTransportWithGraphql(async () => {
      if (!dropped) {
        dropped = true;
        await f.externalCommit({ [pathA]: reportText('Other content') }, 'other commit at path');
        throw new TypeError('response lost');
      }
      return f.fetch();
    }, f);
    await assert.rejects(
      tr.createImmutableInboxFile({ branch: 'main', path: pathA, text: reportText('Mine'), opId: 'op-amb2' }),
      (e) => e instanceof AmbiguousCommitError,
    );
  }

  // AmbiguousCommitError and nothing landed -> rethrows AmbiguousCommitError
  {
    const f = createFakeGitHub({ ownerRepo: 'owner/research-desk' });
    const tr = mkTransportWithGraphql(async () => { throw new TypeError('offline before write'); }, f);
    await assert.rejects(
      tr.createImmutableInboxFile({ branch: 'main', path: pathA, text: reportText('NeverLanded'), opId: 'op-amb3' }),
      (e) => e instanceof AmbiguousCommitError,
    );
  }

  // Non-retry SyncError (401 unauthorized) from commitFiles -> rethrown as-is (not Ambiguous, not retry)
  {
    const f = createFakeGitHub({ ownerRepo: 'owner/research-desk' });
    const tr = mkTransportWithGraphql(async () => json(401, { message: 'Bad credentials' }), f);
    await assert.rejects(
      tr.createImmutableInboxFile({ branch: 'main', path: pathA, text: reportText('AuthFail'), opId: 'op-auth' }),
      (e) => e instanceof SyncError && e.kind === 'unauthorized' && !(e instanceof AmbiguousCommitError),
    );
  }

  // Persistent HeadMovedError on all 5 attempts -> final '分支持续被并发更新' SyncError retry
  {
    const f = createFakeGitHub({ ownerRepo: 'owner/research-desk' });
    const tr = mkTransportWithGraphql(async () =>
      json(200, { data: { createCommitOnBranch: null }, errors: [{ message: 'stale', type: 'STALE_OBJECT' }] }), f);
    await assert.rejects(
      tr.createImmutableInboxFile({ branch: 'main', path: pathA, text: reportText('Racing'), opId: 'op-race' }),
      (e) => e instanceof SyncError && e.kind === 'retry' && /并发更新/.test(e.message),
    );
  }
});

test('mergeWorkspaces and pinConflictsForPush remaining branch combinations', async () => {
  const { mergeWorkspaces, pinConflictsForPush } = await import('../../lib/sync/merge.ts');
  const { emptyWorkspace } = await import('../../lib/domain/workspace.ts');
  const mkRec = (id, kind = 'note', over = {}) => ({
    id, kind, title: 'T-' + id, topic: 't', url: 'https://example.com/' + id, starred: false,
    updatedAt: '2026-12-20T00:00:00.000Z', links: [], body: 'body-' + id, ...over,
  });
  const mkDec = (reason, at, dev = 'd') => ({ status: 'dismissed', reason, at, deviceId: dev });

  // b present, one side missing WITHOUT tombstone -> mergeRecord !l || !r line 48-49; both present kind changed differently -> line 52
  const b = emptyWorkspace(), l = emptyWorkspace(), r = emptyWorkspace();
  b.records.MISS_L = mkRec('MISS_L');
  r.records.MISS_L = { ...b.records.MISS_L };
  b.records.MISS_R = mkRec('MISS_R');
  l.records.MISS_R = { ...b.records.MISS_R };
  b.records.KIND_BOTH = mkRec('KIND_BOTH', 'note');
  l.records.KIND_BOTH = mkRec('KIND_BOTH', 'paper');
  r.records.KIND_BOTH = mkRec('KIND_BOTH', 'paper');
  b.records.KIND_DIFF = mkRec('KIND_DIFF', 'note');
  l.records.KIND_DIFF = mkRec('KIND_DIFF', 'paper');
  r.records.KIND_DIFF = mkRec('KIND_DIFF', 'idea');
  // links set merge
  b.records.LINKSET = mkRec('LINKSET', 'note', { links: ['A', 'B'] });
  l.records.LINKSET = mkRec('LINKSET', 'note', { links: ['A', 'C'] });
  r.records.LINKSET = mkRec('LINKSET', 'note', { links: ['B', 'D'] });

  // Decisions: b undefined one side only; chosen r branch; non-ok conflict both non-null
  r.decisions.ADD_R_ONLY = mkDec('r-only', '2026-12-21T00:00:00.000Z');
  b.decisions.DEC_CONFLICT = mkDec('keep-me', '2026-12-20T00:00:00.000Z', 'base-dev');
  delete l.decisions.DEC_CONFLICT; // local removed decision, remote changed reason -> conflict
  r.decisions.DEC_CONFLICT = mkDec('remote-edited-reason', '2026-12-21T00:00:00.000Z', 'r-dev');
  b.decisions.LATER_R = mkDec('base', '2026-12-20T00:00:00.000Z', 'base-dev');
  l.decisions.LATER_R = mkDec('local-changed', '2026-12-21T00:00:00.000Z', 'local-dev');
  r.decisions.LATER_R = mkDec('remote-changed', '2026-12-23T00:00:00.000Z', 'remote-dev');

  // Aliases: b undefined one side missing (mergeSimple b===undefined && (l===undefined||r===undefined)); conflict l undefined & conflict both defined
  l.aliases.ALIAS_ADD_L = 'from-l'; // b undefined, r undefined -> mergeSimple line 19
  b.aliases.ALIAS_CON_L_UNDEF = 'base-a';
  r.aliases.ALIAS_CON_L_UNDEF = 'remote-changed-a'; // l undefined, b defined, r changed -> conflict value r
  b.aliases.ALIAS_CON_BOTH = 'base-b';
  l.aliases.ALIAS_CON_BOTH = 'local-b';
  r.aliases.ALIAS_CON_BOTH = 'remote-b';

  // Interests: conflict with empty base -> null fields in conflict; also non-empty base branch tested via second merge below
  b.interests = '';
  l.interests = 'local-interests';
  r.interests = 'remote-interests';

  // Integrations: obsidian removed on both sides -> obsM.value undefined; zotero conflicting settings; links conflict on one + non-empty links
  b.integrations = { version: 1, obsidian: { repo: 'o/v', repoId: '1', branch: 'main', dir: 'D', vault: 'V' }, zotero: { userId: '1', collectionKey: 'A1' }, links: { L1: { zotero: { key: 'K1111111' } } } };
  l.integrations = { version: 1, zotero: { userId: '1', collectionKey: 'B2' }, links: { L1: { zotero: { key: 'K2222222' } } } };
  r.integrations = { version: 1, zotero: { userId: '1', collectionKey: 'C3' }, links: { L1: { zotero: { key: 'K3333333' } } } };

  const res = mergeWorkspaces(b, l, r);
  assert.equal(res.state.records.MISS_L.title, 'T-MISS_L', 'missing L without tombstone keeps remote value');
  assert.equal(res.state.records.MISS_R.title, 'T-MISS_R', 'missing R without tombstone keeps local value');
  assert.ok(res.conflicts.some((c) => c.entityId === 'KIND_BOTH'), 'kind changed from base conflicts');
  assert.ok(res.conflicts.some((c) => c.entityId === 'KIND_DIFF'), 'divergent kinds conflict');
  assert.deepEqual(res.state.records.LINKSET.links, ['C', 'D'], 'three-way set merge keeps only non-removed additions');
  assert.ok(res.state.decisions.ADD_R_ONLY, 'remote-only decision added from mergeSimple/decision');
  assert.equal(res.state.decisions.LATER_R.deviceId, 'remote-dev', 'splitTags branch picks latest chosen timestamp branch (r later)');
  assert.equal(res.state.decisions.DEC_CONFLICT, undefined, 'dismiss-vs-edit conflict value undefined not placed in out.decisions');
  assert.ok(res.conflicts.some((c) => c.collection === 'decisions' && c.entityId === 'DEC_CONFLICT'));
  assert.equal(res.state.aliases.ALIAS_ADD_L, 'from-l');
  assert.equal(res.state.aliases.ALIAS_CON_L_UNDEF, 'remote-changed-a', 'mergeSimple l undefined uses r as value even on conflict');
  assert.ok(res.conflicts.some((c) => c.collection === 'aliases' && c.entityId === 'ALIAS_CON_L_UNDEF'));
  assert.ok(res.conflicts.some((c) => c.collection === 'aliases' && c.entityId === 'ALIAS_CON_BOTH'));
  const prefC = res.conflicts.find((c) => c.collection === 'preferences');
  assert.ok(prefC && prefC.base === null && prefC.local === 'local-interests');
  assert.ok(!('obsidian' in res.state.integrations), 'obsidian omitted when removed on both sides (obsM.value undefined branch)');
  assert.ok(res.conflicts.some((c) => c.id === 'integrations:settings'));
  assert.ok(res.conflicts.some((c) => c.collection === 'integrations' && c.entityId === 'L1'));

  // Non-empty base preferences conflict & non-empty links retained
  const b2 = emptyWorkspace(), l2 = emptyWorkspace(), r2 = emptyWorkspace();
  b2.interests = 'base-int'; l2.interests = 'l-int'; r2.interests = 'r-int';
  b2.integrations = { version: 1, links: { L2: { zotero: { key: 'KAAAAAAA' } } } };
  l2.integrations = { version: 1, links: { L2: { zotero: { key: 'KBBBBBBB' } } } };
  r2.integrations = { version: 1, links: {} };
  const res2 = mergeWorkspaces(b2, l2, r2);
  const pref2 = res2.conflicts.find((c) => c.collection === 'preferences');
  assert.ok(pref2 && pref2.base === 'base-int' && pref2.remote === 'r-int');
  assert.ok('links' in res2.state.integrations, 'non-empty linksM spread branch');

  // empty linksM -> links key omitted in merged integrations
  const emptyInteg = mergeWorkspaces(emptyWorkspace(), emptyWorkspace(), emptyWorkspace());
  assert.equal('links' in emptyInteg.state.integrations, false);

  // pinConflictsForPush all branches
  const mergedBase = emptyWorkspace();
  mergedBase.records.RM1 = mkRec('RM1', 'note', { title: 'local leak' });
  mergedBase.tombstones.RM1 = { id: 'RM1', kind: 'note', deletedAt: '2026-12-25', deviceId: 'l' };
  mergedBase.records.RM2 = mkRec('RM2');
  mergedBase.tombstones.RM2 = { id: 'RM2', kind: 'note', deletedAt: '2026-12-25', deviceId: 'l' };
  mergedBase.decisions.CD1 = mkDec('local', 't');
  mergedBase.aliases.A1 = 'local-alias';
  mergedBase.interests = 'local-interests';
  mergedBase.integrations = { version: 1, links: { L_P1: { zotero: { key: 'KP000001' } } } };

  const remote = emptyWorkspace();
  remote.records.RM1 = mkRec('RM1', 'note', { title: 'remote title' });
  remote.tombstones.RM1 = { id: 'RM1', kind: 'note', deletedAt: '2026-12-26', deviceId: 'r' };
  remote.tombstones.RM2 = { id: 'RM2', kind: 'note', deletedAt: '2026-12-26', deviceId: 'r' }; // remote.records.RM2 absent -> delete branch; remote.tombstones.RM2 present
  remote.decisions.CD2_REMOTE = mkDec('remote-dec', 't'); // for entity CD3 absent test below
  remote.aliases.A_REMOTE = 'ra';
  remote.interests = 'remote-interests';
  remote.integrations = { version: 1, obsidian: { repo: 'o/rv', repoId: '2', branch: 'main', dir: 'D', vault: 'RV' }, links: { LP: { zotero: { key: 'KP999999' } } } };

  // Empty conflicts returns same object reference
  assert.equal(pinConflictsForPush(mergedBase, remote, []), mergedBase);

  const confs = [
    { id: 'records:RM1', collection: 'records', entityId: 'RM1', base: null, local: null, remote: null },
    { id: 'records:RM2', collection: 'records', entityId: 'RM2', base: null, local: null, remote: null },
    { id: 'records:RM3', collection: 'records', entityId: 'RM3', base: null, local: null, remote: null }, // neither in remote -> deletes both branches
    { id: 'decisions:CD1', collection: 'decisions', entityId: 'CD1', base: null, local: null, remote: null }, // absent in remote -> delete local decision
    { id: 'decisions:CD_REMOTE', collection: 'decisions', entityId: 'CD2_REMOTE', base: null, local: null, remote: null },
    { id: 'aliases:A1', collection: 'aliases', entityId: 'A1', base: null, local: null, remote: null }, // absent in remote aliases -> delete
    { id: 'aliases:A_REMOTE', collection: 'aliases', entityId: 'A_REMOTE', base: null, local: null, remote: null },
    { id: 'preferences:interests', collection: 'preferences', entityId: 'interests', base: null, local: null, remote: null },
    { id: 'integrations:settings', collection: 'integrations', entityId: 'settings', base: null, local: null, remote: null },
    { id: 'integrations:LP', collection: 'integrations', entityId: 'LP', base: null, local: null, remote: null }, // remote has link LP -> kept
    { id: 'integrations:L_MISSING', collection: 'integrations', entityId: 'L_MISSING', base: null, local: null, remote: null }, // absent in remote links -> deleted
  ];
  const pinned = pinConflictsForPush(mergedBase, remote, confs);
  assert.equal(pinned.records.RM1.title, 'remote title');
  assert.equal(pinned.tombstones.RM1.deviceId, 'r');
  assert.equal(pinned.records.RM2, undefined);
  assert.equal(pinned.tombstones.RM2.deviceId, 'r');
  assert.equal(pinned.tombstones.RM3, undefined);
  assert.equal(pinned.decisions.CD1, undefined);
  assert.equal(pinned.decisions.CD2_REMOTE.reason, 'remote-dec');
  assert.equal(pinned.aliases.A1, undefined);
  assert.equal(pinned.aliases.A_REMOTE, 'ra');
  assert.equal(pinned.interests, 'remote-interests');
  // settings conflict replaces settings from remote: obsidian present on remote (truthy), zotero absent on remote (falsy)
  assert.deepEqual(pinned.integrations.obsidian.repo, 'o/rv');
  assert.equal(pinned.integrations.zotero, undefined);
  assert.equal(pinned.integrations.links.LP.zotero.key, 'KP999999');
  assert.equal(pinned.integrations.links.L_MISSING, undefined);

  // settings conflict with remote integrations completely empty -> omits obsidian & zotero; per-link conflict leaving empty links -> links key omitted
  const remEmpty = emptyWorkspace();
  const mOnlyLink = emptyWorkspace();
  mOnlyLink.integrations = { version: 1, links: { LONE: { zotero: { key: 'K1111111' } } } };
  const pinned2 = pinConflictsForPush(mOnlyLink, remEmpty, [
    { id: 'integrations:settings', collection: 'integrations', entityId: 'settings', base: null, local: null, remote: null },
    { id: 'integrations:LONE', collection: 'integrations', entityId: 'LONE', base: null, local: null, remote: null },
  ]);
  assert.equal('obsidian' in pinned2.integrations, false);
  assert.equal('zotero' in pinned2.integrations, false);
  assert.equal('links' in pinned2.integrations, false, 'empty links object omitted by Object.keys(links).length check');
});
