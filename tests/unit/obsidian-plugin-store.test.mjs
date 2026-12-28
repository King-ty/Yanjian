import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

import { createObsidianStore, localDateString } from '../../obsidian-plugin/src/github-store.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { formatRecord, indexText, viewOf, stateText } from '../../lib/domain/records.ts';
import { validateReport } from '../../lib/domain/reports.ts';

function bridgeRequestFn(fake) {
  return async ({ url, method, headers, body }) => {
    const res = await fake.fetch(url, { method, headers, body });
    const text = await res.text();
    const hdrs = {};
    res.headers.forEach((v, k) => { hdrs[k] = v; });
    return { status: res.status, text, headers: hdrs };
  };
}

function fixtureFiles() {
  const q1 = {
    id: 'Q1', kind: 'question', title: '研究问题', topic: 'Agents', url: 'https://example.com/q',
    starred: false, updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: 'body',
  };
  const daily = {
    date: '2026-12-25', task: 'daily',
    items: [{ title: 'Plugin Candidate', category: '论文', url: 'https://arxiv.org/abs/2601.22222', topic: 'RL', body: '摘要正文' }],
  };
  return {
    'records/question/Q1.md': formatRecord(q1),
    'data/desk.json': indexText(viewOf({ version: 1, entries: [q1], dismissed: [] })),
    'data/state.json': stateText({ version: 1, entries: [q1], dismissed: [] }),
    'data/aliases.json': '{}\n',
    'interests.md': '# Reading interests\n',
    'inbox/2026-12-25-daily.json': JSON.stringify(daily, null, 2) + '\n',
  };
}

function runLibraryVerify(filesObj) {
  const tmp = mkdtempSync(join(tmpdir(), 'yj-plugin-verify-'));
  try {
    for (const [p, text] of Object.entries(filesObj)) {
      const fp = join(tmp, p);
      mkdirSync(dirname(fp), { recursive: true });
      writeFileSync(fp, text);
    }
    execFileSync(process.execPath, ['scripts/library.mjs', 'verify', tmp], { encoding: 'utf8' });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

test('Obsidian plugin store: private repo gate, triage format compatibility, CAS retry and bidirectional note submit', async () => {
  // Public repo refused.
  const pubFake = createFakeGitHub({ ownerRepo: 'o/pub', privateRepo: false, initialFiles: fixtureFiles() });
  const pubStore = createObsidianStore({ ownerRepo: 'o/pub', branch: 'main', token: 'tok' }, bridgeRequestFn(pubFake));
  await assert.rejects(pubStore.verifyConnection(), /Private 私有/);
  const before = pubFake.commitCount();
  await assert.rejects(pubStore.submitNote({ title:'Local',body:'Private synthetic note' }), /Private 私有/);
  assert.equal(pubFake.commitCount(),before);

  const first = createFakeGitHub({ ownerRepo:'o/test',repoId:1 });
  const other = createFakeGitHub({ ownerRepo:'o/test',repoId:2 });
  let bridge = bridgeRequestFn(first);
  const target = createObsidianStore({ ownerRepo:'o/test',branch:'main',token:'tok' }, (request)=>bridge(request));
  await target.verifyConnection();
  bridge = bridgeRequestFn(other);
  const n = other.commitCount();
  await assert.rejects(target.submitNote({ title:'Local',body:'Sample' }),/ID/);
  assert.equal(other.commitCount(),n);

  // Normal private repo flow.
  const fake = createFakeGitHub({ ownerRepo: 'o/data', initialFiles: fixtureFiles() });
  const store = createObsidianStore(
    { ownerRepo: 'o/data', branch: 'main', token: 'github_pat_plugin' },
    bridgeRequestFn(fake),
  );
  assert.deepEqual(await store.verifyConnection(), { fullName: 'o/data' });

  const feed = await store.refresh();
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].status, 'pending');
  const candidate = feed.items[0];
  const inboxBefore = fake.readFileAtHead('inbox/2026-12-25-daily.json');

  // Dismiss -> only small decision/feedback/state files touched in one commit.
  const cBefore = fake.commitCount();
  await store.triage('dismiss', candidate, { reason: '太浅' });
  assert.equal(fake.commitCount(), cBefore + 1);
  assert.equal(fake.readFileAtHead('inbox/2026-12-25-daily.json'), inboxBefore);
  const deskAfterFirst = fake.readFileAtHead('data/desk.json');
  assert.equal('dismissed' in JSON.parse(deskAfterFirst), false, 'legacy dismissed key normalized out of desk.json');

  // Steady-state V2 dismiss (reason change on already-dismissed candidate) must NOT rewrite desk.json.
  await store.triage('dismiss', candidate, { reason: '已看过' });
  assert.equal(fake.readFileAtHead('data/desk.json'), deskAfterFirst, 'steady-state dismiss never rewrites desk.json');
  assert.equal(fake.readFileAtHead('data/feedback.json') !== null, true);
  runLibraryVerify(fake.filesAtHead());

  // Concurrent external cron commit during accept -> CAS retry preserves both.
  fake.hooks.beforeCommitMutation = async () => {
    await fake.externalCommit({
      'inbox/2026-12-25-agent-other.json': JSON.stringify({
        date: '2026-12-25', task: 'agent-other',
        items: [{ title: 'Concurrent', category: '新闻', url: 'https://example.com/conc', topic: 'X', body: 'b' }],
      }),
    }, 'external cron');
  };
  await store.triage('accept', candidate);
  runLibraryVerify(fake.filesAtHead());
  assert.ok(fake.filesAtHead()['inbox/2026-12-25-agent-other.json'], 'external cron file preserved after CAS retry');
  assert.ok(fake.readFileAtHead('records/paper/' + candidate.id + '.md'), 'accepted record Markdown written');

  // Explicit kind override: plugin lets user choose target kind on accept.
  await store.triage('accept', { ...candidate, id: 'CUSTOMKIND1', status: 'pending', recordId: 'CUSTOMKIND1' }, { kind: 'idea' });
  assert.ok(fake.readFileAtHead('records/idea/CUSTOMKIND1.md'), 'explicit kind idea honored by plugin triage');

  // Restore dismissed flow then dismiss again works; submitNote bidirectional.
  await store.triage('restore', candidate);
  const today = localDateString();
  const s1 = await store.submitNote({ title: '我的 Obsidian 笔记', body: '笔记正文 https://example.com/ref', url: 'https://example.com/ref', date: today });
  const s2 = await store.submitNote({ title: '我的第二篇笔记', body: '正文 2', date: today });
  assert.equal(s1.status, 'created');
  assert.equal(s2.status, 'created');
  assert.notEqual(s1.path, s2.path, 'each note gets unique batch path without collision');
  const parsed = JSON.parse(fake.readFileAtHead(s1.path));
  assert.equal(parsed.source, 'obsidian');
  assert.equal(parsed.task.startsWith('agent-obsidian-'), true);
  assert.equal(validateReport(parsed, s1.path), true);

  // Built bundle exists in single output dir, is CJS, depends only on external obsidian/electron.
  execFileSync(process.execPath, ['scripts/build-obsidian-plugin.mjs'], { encoding: 'utf8' });
  assert.equal(existsSync('dist-obsidian/main.js'), true);
  assert.equal(existsSync('dist-obsidian/manifest.json'), true);
  assert.equal(existsSync('obsidian-plugin/main.js'), false, 'no duplicate plugin bundle inside source dir');
  const manifest = JSON.parse(readFileSync('dist-obsidian/manifest.json', 'utf8'));
  assert.equal(manifest.isDesktopOnly, false, 'plugin supports mobile Obsidian');
  const bundle = readFileSync('dist-obsidian/main.js', 'utf8');
  assert.ok(bundle.includes('require('));
});

test('restoring the last decision from an Obsidian vault survives opening a clean plugin instance',async () => {
  const fake = createFakeGitHub({ ownerRepo:'o/data', initialFiles:fixtureFiles() });
  const fresh=()=>createObsidianStore({ownerRepo:'o/data',branch:'main',token:'test'},bridgeRequestFn(fake));
  const a=fresh();
  const [candidate]=(await a.refresh()).items;
  await a.triage('dismiss',candidate,{reason:'已看过'});
  const b=fresh();
  const [item]=(await b.refresh()).items;
  assert.equal(item.status,'dismissed');
  assert.equal(item.reason,'已看过');
  await b.triage('restore',item);
  assert.deepEqual(JSON.parse(fake.readFileAtHead('data/decisions/2026-12.json')).items,{});
  assert.deepEqual(JSON.parse(fake.readFileAtHead('data/feedback.json')).items,[]);
  assert.equal((await fresh().refresh()).items[0].status,'pending');
  runLibraryVerify(fake.filesAtHead());
});
