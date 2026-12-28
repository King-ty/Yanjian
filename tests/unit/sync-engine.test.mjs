import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { createIndexedDbStore } from '../../lib/platform/web-store.ts';
import { createGitHubTransport } from '../../lib/sync/github-transport.ts';
import { SyncEngine } from '../../lib/sync/engine.ts';
import { createActions } from '../../lib/usecases.ts';
import { gitBlobSha } from '../../lib/sync/git-sha.ts';
import {
  canonical,
  parseWorkspaceFromFiles,
  emptyWorkspace,
} from '../../lib/domain/workspace.ts';
import { formatRecord, indexText, viewOf, stateText } from '../../lib/domain/records.ts';
import { projectFeed } from '../../lib/domain/projection.ts';

function legacyFixture() {
  const q1 = {
    id: 'Q1', kind: 'question', title: 'Research question one', topic: 'Agents',
    url: 'https://example.com/q1', starred: false, updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: 'Q body',
  };
  const n1 = {
    id: 'N1', kind: 'note', title: 'Existing note', topic: 'LLM',
    url: 'https://example.com/n1', starred: true, updatedAt: '2026-12-24T09:30:00.000Z', links: ['Q1'], body: 'N body',
  };
  const reports = {
    'inbox/2026-12-24-daily.json': {
      date: '2026-12-24', task: 'daily',
      items: [
        { title: 'Paper Alpha', category: '论文', url: 'https://arxiv.org/abs/2501.00001', topic: 'RL', body: 'alpha summary' },
        { title: 'Tool Beta', category: '开源', url: 'https://github.com/org/tool-beta', topic: 'Infra', body: 'beta summary' },
      ],
    },
    'inbox/2026-12-24-agent-radar.json': {
      date: '2026-12-24', task: 'agent-radar',
      items: [
        { title: 'Radar Gamma', category: '研究', url: 'https://example.com/gamma', topic: 'Agents', body: 'gamma summary', about: 'Q1' },
      ],
    },
    'inbox/2026-12-25-daily.json': {
      date: '2026-12-25', task: 'daily',
      items: [
        { title: 'Paper Delta', category: '论文', url: 'https://arxiv.org/abs/2501.00002', topic: 'Reasoning', body: 'delta summary' },
      ],
    },
  };
  const dismissed = [];
  // Compute legacy candidate ids to place in legacy dismissed array for one report item.
  return { q1, n1, reports, dismissed };
}

async function makeLegacyRepoFiles() {
  const { q1, n1, reports } = legacyFixture();
  const { candidateId } = await import('../../lib/domain/reports.ts');
  const daily = reports['inbox/2026-12-24-daily.json'];
  const dismissedId = await candidateId(daily, daily.items[1]); // Tool Beta pre-dismissed in legacy state
  const legacyDesk = { version: 1, entries: [q1, n1], dismissed: [dismissedId] };
  const files = {
    'records/question/Q1.md': formatRecord(q1),
    'records/note/N1.md': formatRecord(n1),
    'data/desk.json': indexText(viewOf(legacyDesk)),
    'data/state.json': stateText(legacyDesk),
    'data/aliases.json': '{}\n',
    'interests.md': '# Reading interests\n',
    ...Object.fromEntries(Object.entries(reports).map(([p, r]) => [p, JSON.stringify(r, null, 2) + '\n'])),
  };
  return { files, legacyIds: { dismissedId, q1, n1, daily } };
}

async function makeDevice(fake, name, initialBase = emptyWorkspace()) {
  void initialBase;
  const factory = new IDBFactory();
  const store = createIndexedDbStore({ factory, dbName: 'sync-test-' + name + '-' + crypto.randomUUID() });
  await store.open();
  const transport = createGitHubTransport({
    ownerRepo: fake.ownerRepo,
    token: 'test-github-token',
    fetchImpl: fake.fetch,
    concurrency: 6,
  });
  const localEdits = { count: 0 };
  const actions = createActions({
    store,
    deviceId: name,
    onLocalEdit: () => { localEdits.count++; },
  });
  const engine = new SyncEngine({
    store,
    getTransport: () => transport,
    lock: { run: (work) => work() },
    deviceId: name,
    sleep: async () => {},
  });
  return { name, store, transport, actions, engine, localEdits };
}

async function settleAll(devices) {
  for (let round = 0; round < 15; round++) {
    let anyPushed = false;
    for (const d of devices) {
      try {
        const out = await d.engine.sync();
        if (out.pushedFiles > 0) anyPushed = true;
      } catch (err) {
        if (err?.kind !== 'retry') throw err;
        anyPushed = true; // retry occurred -> run another round
      }
    }
    if (!anyPushed && round >= 1) return;
  }
  throw new Error('Devices did not converge within round budget');
}

function assertBaseMatchesFullRemote(devices, fake) {
  const full = parseWorkspaceFromFiles(fake.filesAtHead()).state;
  const expected = canonical(full);
  for (const d of devices) {
    assert.equal(
      canonical(d.store.getSnapshot().base.state),
      expected,
      `${d.name} base.state must equal canonical full remote parse`,
    );
  }
}

test('gitBlobSha matches real `git hash-object` CLI', () => {
  for (const text of ['', 'hello\n', '中文正文 🎉\n'.repeat(50)]) {
    const expected = execFileSync('git', ['hash-object', '--stdin'], { input: text, encoding: 'utf8' }).trim();
    return gitBlobSha(text).then((actual) => assert.equal(actual, expected));
  }
});

test('initial pull bridges legacy dismissed, pushes zero commits, never downloads desk.json', async () => {
  const { files, legacyIds } = await makeLegacyRepoFiles();
  const fake = createFakeGitHub({ initialFiles: files });
  const d1 = await makeDevice(fake, 'd1');
  await d1.store.open();
  d1.store.close();
  const dev = await makeDevice(fake, 'd1-main');

  const beforeCommits = fake.commitCount();
  fake.requestLog.length = 0;
  const out = await dev.engine.sync();
  // First sync may materialize canonical V2 files (decisions/, feedback.json, tombstones.json)
  // in at most one commit, but must NEVER touch desk.json or inbox files.
  assert.ok(out.conflictCount === 0, 'clean first import must not produce conflicts');
  assert.ok(out.pushedFiles <= 8, 'at most one small canonical materialization commit');
  assert.ok(fake.commitCount() - beforeCommits <= 1);
  assert.ok(
    !fake.requestLog.some((r) => r.url.includes('data/desk.json')),
    'pull must never fetch derived desk.json',
  );

  // Immediate second sync must be a pure no-op (fixed point, exact base cache).
  const commitsAfterFirst = fake.commitCount();
  const out2 = await dev.engine.sync();
  assert.equal(out2.pushedFiles, 0);
  assert.equal(out2.status, 'noop');
  assert.equal(fake.commitCount(), commitsAfterFirst);
  assertBaseMatchesFullRemote([dev], fake);

  // Regression: a brand-new browser/device (empty local base.headOid) connecting to an
  // already-normalized V2 repo must also push ZERO commits and never fetch desk.json.
  const fresh = await makeDevice(fake, 'fresh-browser-empty-base');
  fake.requestLog.length = 0;
  const commitsBeforeFresh = fake.commitCount();
  const freshOut = await fresh.engine.sync();
  assert.equal(freshOut.pushedFiles, 0, 'fresh browser on clean V2 repo must push 0 files');
  assert.equal(freshOut.status, 'noop', 'fresh browser on clean V2 repo must be noop');
  assert.equal(fake.commitCount(), commitsBeforeFresh, 'fresh browser on clean V2 repo must create 0 commits');
  assert.ok(!fake.requestLog.some((r) => r.url.includes('data/desk.json')), 'fresh browser must still never fetch desk.json');
  fresh.store.close();

  assert.equal(Object.keys(dev.store.getSnapshot().state.records).length, 2);
  assert.equal(dev.store.getSnapshot().state.decisions[legacyIds.dismissedId]?.status, 'dismissed');

  const feed = await projectFeed(dev.store.getSnapshot().state);
  assert.equal(feed.counts.dismissed, 1);
  assert.ok(feed.items.some((it) => it.id === legacyIds.dismissedId && it.status === 'dismissed'));

  // Legacy bridge state round-trips through scripts/library.mjs verify untouched.
  const tmp = mkdtempSync(join(tmpdir(), 'yanjian-verify-'));
  try {
    for (const [p, text] of Object.entries(fake.filesAtHead())) {
      const fp = join(tmp, p);
      mkdirSync(dirname(fp), { recursive: true });
      writeFileSync(fp, text);
    }
    execFileSync(process.execPath, ['scripts/library.mjs', 'verify', tmp], { encoding: 'utf8' });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  d1.store.close();
});

test('local dismiss is instant with zero network, batches into one small commit, leaves desk.json and inbox untouched', async () => {
  const { files, legacyIds } = await makeLegacyRepoFiles();
  const fake = createFakeGitHub({ initialFiles: files });
  const dev = await makeDevice(fake, 'd1');
  await dev.engine.sync();

  const beforeRequests = fake.requestLog.length;
  const beforeCommits = fake.commitCount();
  const deskBefore = fake.readFileAtHead('data/desk.json');
  const inboxBefore = fake.filesAtHead()['inbox/2026-12-25-daily.json'];

  const pendingItem = (await projectFeed(dev.store.getSnapshot().state)).items.find((it) => it.status === 'pending');
  await dev.actions.dismiss(pendingItem.id, '不相关、太浅');
  assert.equal(fake.requestLog.length, beforeRequests, 'local click must make ZERO network requests');
  assert.equal((await projectFeed(dev.store.getSnapshot().state)).items.find((it) => it.id === pendingItem.id).status, 'dismissed');

  const out = await dev.engine.sync();
  assert.equal(out.status, 'synced');
  assert.equal(fake.commitCount(), beforeCommits + 1, 'batch of clicks produces exactly one commit');
  assert.ok(out.pushedFiles <= 4);
  assert.equal(fake.readFileAtHead('data/desk.json'), deskBefore, 'desk.json must not be rewritten on dismiss');
  assert.equal(fake.filesAtHead()['inbox/2026-12-25-daily.json'], inboxBefore, 'inbox report untouched');
  assert.equal(dev.store.getSnapshot().meta.dirtySince, null);

  // Verify legacy parser/CLI still accepts repository layout.
  const tmp = mkdtempSync(join(tmpdir(), 'yanjian-verify2-'));
  try {
    for (const [p, text] of Object.entries(fake.filesAtHead())) {
      const fp = join(tmp, p);
      mkdirSync(dirname(fp), { recursive: true });
      writeFileSync(fp, text);
    }
    execFileSync(process.execPath, ['scripts/library.mjs', 'verify', tmp], { encoding: 'utf8' });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('two devices merge concurrent independent changes and converge without losing data', async () => {
  const { files } = await makeLegacyRepoFiles();
  const fake = createFakeGitHub({ initialFiles: files });
  const d1 = await makeDevice(fake, 'dev-A');
  const d2 = await makeDevice(fake, 'dev-B');
  await d1.engine.sync();
  await d2.engine.sync();

  const feed1 = await projectFeed(d1.store.getSnapshot().state);
  const pending = feed1.items.filter((it) => it.status === 'pending');
  assert.ok(pending.length >= 2);

  await d1.actions.dismiss(pending[0].id, '太浅');
  await d1.actions.accept(pending[1]);
  await d2.actions.dismiss(pending[pending.length - 1].id, '已看过');
  await d2.actions.saveRecord({
    ...d2.store.getSnapshot().state.records.N1,
    body: 'updated body from device B',
  });

  await settleAll([d1, d2]);
  assertBaseMatchesFullRemote([d1, d2], fake);

  const f1 = await projectFeed(d1.store.getSnapshot().state);
  const f2 = await projectFeed(d2.store.getSnapshot().state);
  assert.equal(canonical(f1.items), canonical(f2.items));
  assert.equal(f1.items.find((x) => x.id === pending[0].id).status, 'dismissed');
  assert.equal(f1.items.find((x) => x.id === pending[1].id).status, 'accepted');
  assert.equal(f1.items.find((x) => x.id === pending[pending.length - 1].id).status, 'dismissed');
  assert.equal(d1.store.getSnapshot().state.records.N1.body, 'updated body from device B');
  assert.equal(d1.store.getSnapshot().state.tombstones.N1, undefined);
});

test('concurrent cron inbox commit during our push triggers CAS merge and retries cleanly', async () => {
  const { files } = await makeLegacyRepoFiles();
  const fake = createFakeGitHub({ initialFiles: files });
  const d1 = await makeDevice(fake, 'd1');
  await d1.engine.sync();

  const pending = (await projectFeed(d1.store.getSnapshot().state)).items.filter((x) => x.status === 'pending');
  await d1.actions.dismiss(pending[0].id, '重复');

  fake.hooks.beforeCommitMutation = async () => {
    await fake.externalCommit(
      {
        'inbox/2026-12-25-agent-cron2.json': JSON.stringify({
          date: '2026-12-25',
          task: 'agent-cron2',
          items: [{ title: 'Cron Extra', category: '新闻', url: 'https://example.com/cron-extra', topic: 'AI', body: 'new external report' }],
        }, null, 2) + '\n',
      },
      'External cron delivery',
    );
  };

  const out = await d1.engine.sync();
  assert.equal(out.status, 'synced');
  assert.ok(out.pushedFiles >= 1);
  const feed = await projectFeed(d1.store.getSnapshot().state);
  assert.ok(feed.items.some((x) => x.title === 'Cron Extra'), 'cron report pulled and merged after CAS conflict');
  assert.equal(feed.items.find((x) => x.id === pending[0].id).status, 'dismissed');
  assertBaseMatchesFullRemote([d1], fake);
});

test('network drop AFTER server commit does not create duplicate commit on retry', async () => {
  const { files } = await makeLegacyRepoFiles();
  const fake = createFakeGitHub({ initialFiles: files });
  const d1 = await makeDevice(fake, 'd1');
  await d1.engine.sync();

  const pending = (await projectFeed(d1.store.getSnapshot().state)).items.find((x) => x.status === 'pending');
  await d1.actions.dismiss(pending.id, '太旧');
  const commitsBefore = fake.commitCount();

  fake.hooks.dropResponseAfterCommit = true;
  await assert.rejects(d1.engine.sync(), (e) => e?.kind === 'retry');
  assert.equal(fake.commitCount(), commitsBefore + 1, 'commit actually landed remotely despite dropped response');
  assert.ok(d1.store.getSnapshot().meta.unverifiedOps.length >= 1);

  // Retry sync: content diff detects remote already matches desired state -> no extra commit.
  const out = await d1.engine.sync();
  assert.equal(out.pushedFiles, 0);
  assert.equal(fake.commitCount(), commitsBefore + 1, 'no duplicate commit on retry after ambiguous network error');
  assert.equal(d1.store.getSnapshot().meta.dirtySince, null);
  assertBaseMatchesFullRemote([d1], fake);
});

test('tombstones prevent resurrection from stale device cache; delete-vs-edit conflict masks push until resolved', async () => {
  const { files } = await makeLegacyRepoFiles();
  const fake = createFakeGitHub({ initialFiles: files });
  const d1 = await makeDevice(fake, 'd1');
  const d2 = await makeDevice(fake, 'd2');
  await d1.engine.sync();
  await d2.engine.sync();

  // Scenario 1: d1 deletes N1 while d2 edits an unrelated record; d2 syncs with stale cache of N1.
  await d1.actions.deleteRecord('N1');
  await d1.engine.sync();
  await d2.actions.saveRecord({ ...d2.store.getSnapshot().state.records.Q1, title: 'Q1 renamed' });
  await settleAll([d1, d2]);
  assert.equal(fake.filesAtHead()['records/note/N1.md'], undefined, 'deleted record must not resurrect from stale cache');
  assert.equal(d2.store.getSnapshot().state.records.N1, undefined);

  // Scenario 2: both offline from current base, d2 edits Q1 and d1 deletes Q1 -> conflict, neither loses data.
  await d2.engine.sync();
  await d1.engine.sync();
  await d1.actions.deleteRecord('Q1');
  await d2.actions.saveRecord({ ...d2.store.getSnapshot().state.records.Q1, title: 'Concurrent Q1 edit' });
  await d2.engine.sync(); // d2 edit lands first
  await d1.engine.sync(); // d1 pull merges delete-vs-edit -> conflict, masked push

  const conflicts = d1.store.getSnapshot().conflicts;
  assert.ok(conflicts.some((c) => c.collection === 'records' && c.entityId === 'Q1'));
  assert.ok(fake.filesAtHead()['records/question/Q1.md'], 'conflicted delete must not overwrite remote until user resolves');

  // Reopen page (simulate reload): conflict survives in IndexedDB and still blocks unpushed choice.
  await settleAll([d1]);
  assert.ok(d1.store.getSnapshot().conflicts.some((c) => c.entityId === 'Q1'), 'conflict persists across sync cycles');

  const cId = 'records:Q1';
  await d1.actions.resolveConflict(cId, 'local'); // user explicitly confirms delete
  await settleAll([d1, d2]);
  assert.equal(d1.store.getSnapshot().conflicts.length, 0);
  assert.equal(fake.filesAtHead()['records/question/Q1.md'], undefined, 'resolved deletion now pushed');
  assertBaseMatchesFullRemote([d1, d2], fake);
});

test('immutable inbox writes are idempotent and never overwrite different content', async () => {
  const fake = createFakeGitHub({ initialFiles: {} });
  const transport = createGitHubTransport({
    ownerRepo: fake.ownerRepo,
    token: 'tok',
    fetchImpl: fake.fetch,
  });
  const text = JSON.stringify({
    date: '2026-12-25', task: 'agent-abc',
    items: [{ title: 'T', category: '论文', url: 'https://example.com/t', topic: 'X', body: 'B' }],
  }, null, 2) + '\n';
  const path = 'inbox/2026-12-25-agent-abc.json';

  fake.hooks.beforeCommitMutation = async () => {
    // Simulate ref moving because of an unrelated commit (old code misread ref 409 as "file exists").
    await fake.externalCommit({ 'README.txt': 'other change' }, 'unrelated');
  };
  assert.equal(await transport.createImmutableInboxFile({ branch: 'main', path, text, opId: 'op1' }), 'created');
  assert.equal(await transport.createImmutableInboxFile({ branch: 'main', path, text, opId: 'op1' }), 'unchanged');

  const different = text.replace('"T"', '"T2"');
  await assert.rejects(
    transport.createImmutableInboxFile({ branch: 'main', path, text: different, opId: 'op2' }),
    /禁止覆盖|不同/,
  );
});

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('randomized 3-device fuzz: concurrent edits, external cron drops, CAS races and retries always converge safely', async (t) => {
  for (const seed of [11, 42, 99]) {
    await t.test('seed ' + seed, async () => {
      const rand = mulberry32(seed);
      const pick = (arr) => arr[Math.floor(rand() * arr.length)];
      const { files } = await makeLegacyRepoFiles();
      const fake = createFakeGitHub({ initialFiles: files });
      const devices = [await makeDevice(fake, 'A'), await makeDevice(fake, 'B'), await makeDevice(fake, 'C')];
      for (const d of devices) await d.engine.sync();

      const knownInbox = new Map();
      for (const p of Object.keys(fake.filesAtHead())) {
        if (p.startsWith('inbox/')) knownInbox.set(p, fake.filesAtHead()[p]);
      }
      let cronCounter = 0;

      for (let step = 0; step < 36; step++) {
        const d = pick(devices);
        const st = d.store.getSnapshot().state;
        const feed = await projectFeed(st);
        const candidates = feed.items;
        const records = Object.values(st.records);
        const op = Math.floor(rand() * 7);

        try {
          if (op === 0 && candidates.length) {
            await d.actions.dismiss(pick(candidates).id, pick(['', '不相关', '太浅', '重复']));
          } else if (op === 1 && candidates.length) {
            await d.actions.restore(pick(candidates).id);
          } else if (op === 2 && candidates.length) {
            const item = pick(candidates.filter((x) => x.status !== 'accepted') || candidates);
            if (item) await d.actions.accept(item);
          } else if (op === 3 && records.length) {
            await d.actions.toggleStar(pick(records).id);
          } else if (op === 4 && records.length) {
            // Edit only title on non-linked records to avoid constant conflicts.
            const r = pick(records);
            if (r.kind !== 'question') await d.actions.saveRecord({ ...r, body: r.body + ' [edit ' + step + ']' });
          } else if (op === 5) {
            // External cron report arrives concurrently (sometimes mid-push).
            cronCounter++;
            const path = 'inbox/2026-12-26-agent-bot' + (cronCounter % 3) + '.json';
            const newItem = {
              title: 'Bot paper ' + seed + '-' + step,
              category: '论文',
              url: 'https://example.com/fuzz/' + seed + '/' + cronCounter + '-' + Math.floor(rand() * 3),
              topic: 'Fuzz',
              body: 'external ' + step,
            };
            const existingText = fake.readFileAtHead(path);
            if (!existingText) {
              const report = { date: '2026-12-26', task: 'agent-bot' + (cronCounter % 3), items: [newItem] };
              const content = JSON.stringify(report, null, 2) + '\n';
              if (rand() < 0.5) {
                // Half the time inject right before device's commit attempt to force CAS race.
                fake.hooks.beforeCommitMutation = async () => {
                  const cur = JSON.parse(existingText || 'null');
                  void cur;
                  if (!fake.readFileAtHead(path)) {
                    await fake.externalCommit({ [path]: content }, 'External bot report');
                  }
                };
              } else {
                await fake.externalCommit({ [path]: content }, 'External bot report');
              }
            }
          } else if (op === 6) {
            try {
              await d.engine.sync();
            } catch (e) {
              if (e?.kind !== 'retry') throw e;
            }
          }
        } catch (e) {
          // Action-level validation errors (e.g. accept invalid field) must not corrupt state.
          assert.ok(e instanceof Error);
        }

        // Inbox immutability invariant: no file ever disappears or changes content on remote.
        const headFiles = fake.filesAtHead();
        for (const [p, content] of knownInbox) {
          assert.equal(headFiles[p], content, 'immutable inbox file changed: ' + p);
        }
        for (const [p, content] of Object.entries(headFiles)) {
          if (p.startsWith('inbox/') && !knownInbox.has(p)) knownInbox.set(p, content);
        }
      }

      await settleAll(devices);

      // After explicit user conflict resolution passes, conflicts either resolved or intentionally retained;
      // assert non-conflicted state converged and base snapshot is exact for all devices.
      assertBaseMatchesFullRemote(devices, fake);

      const remoteParsed = parseWorkspaceFromFiles(fake.filesAtHead()).state;
      for (const d of devices) {
        // Compare entity projections on non-conflicted items.
        assert.equal(
          Object.keys(remoteParsed.records).length,
          Object.keys(d.store.getSnapshot().base.state.records).length,
        );
      }
    });
  }
});
