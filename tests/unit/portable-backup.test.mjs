import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { emptyWorkspace } from '../../lib/domain/workspace.ts';
import { makeReports } from '../../scripts/benchmark-triage.mjs';
import { workspaceArchive, openBackup, diffBackup } from '../../lib/domain/backup.ts';
import { createArchive, verifyArchive } from '../../lib/domain/backup-archive.ts';

const date = '2026-12-24T12:00:00.000Z';
const record = (id, kind, links = []) => ({
  id,
  title: 'Example ' + id,
  kind,
  topic: 'Topic',
  url: '',
  links,
  updatedAt: date,
  starred: true,
  body: '长文🔭'.repeat(500),
});
const sample = () => ({
  state: {
    ...emptyWorkspace(),
    records: { Q1: record('Q1', 'question'), R1: record('R1', 'paper', ['Q1']) },
    decisions: {
      D1: { status: 'dismissed', reason: 'skip', at: date, deviceId: 'demo' },
    },
    tombstones: {
      GONE: { id: 'GONE', kind: 'note', deletedAt: date, deviceId: 'offline' },
    },
    aliases: { OLD: 'R1' },
    reports: makeReports(9),
    integrations: { version: 1, links: { R1: { zotero: { key: 'SAMPLE01' } } } },
  },
  conflicts: [
    {
      id: 'preferences:interests',
      collection: 'preferences',
      entityId: 'interests',
      base: null,
      local: 'L',
      remote: 'R',
    },
  ],
  source: { ownerRepo: 'example-owner/example', branch: 'demo', expectedRepoId: 33 },
  exportedAt: date,
  pending: 2,
});
function cli(t) {
  const root = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'yj-archive-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const path = (p) => join(root, p);
  const run = (cmd, ...args) =>
    JSON.parse(
      execFileSync(process.execPath, ['scripts/backup.mjs', cmd, ...args.map(path)], {
        encoding: 'utf8',
      }),
    );
  return { path, run };
}
test('app backup -> offline CLI verify, preview, restore, create -> app preserves full content and local status', async (t) => {
  const source = sample();
  const { run, path } = cli(t);
  const archive = await workspaceArchive({
    ...source,
    token: 'do-not-export',
    source: { ...source.source, token: 'do-not-export' },
  });
  assert.equal(archive.format, 'yanjian-data-v1');
  assert.ok(!JSON.stringify(archive).includes('do-not-export'));
  fs.writeFileSync(path('app.json'), JSON.stringify(archive));
  assert.equal(run('verify', 'app.json').sha256, archive.sha256);
  assert.equal(run('preview', 'app.json').records, 2);
  assert.equal(fs.readdirSync(path('')).length, 1);
  run('restore', 'app.json', 'copy');
  assert.ok(
    fs
      .readFileSync(path('copy/records/paper/R1.md'), 'utf8')
      .endsWith(source.state.records.R1.body),
  );
  assert.equal(run('preview', 'app.json', 'copy').changed, 0);
  run('create', 'copy', 'again.json');
  const opened = await openBackup(fs.readFileSync(path('again.json'), 'utf8'));
  for (const k of ['state', 'conflicts', 'pending', 'source', 'exportedAt'])
    assert.deepEqual(opened[k], source[k], k);
  assert.equal(opened.partial, false);
  const diff = diffBackup(
    {
      ...source.state,
      records: {
        Q1: record('Q1', 'question'),
        R1: { ...source.state.records.R1, title: 'other' },
        N1: record('N1', 'note'),
      },
    },
    opened.state,
  );
  assert.deepEqual(diff.records, { added: 0, changed: 1, onlyHere: 1 });
});
test('legacy app and CLI snapshots report missing metadata instead of inferring deletion', async (t) => {
  const { run, path } = cli(t);
  const { state, conflicts } = sample();
  const old = { state, conflicts, exportedAt: date, note: 'legacy' };
  fs.writeFileSync(path('old.json'), JSON.stringify(old));
  const app = await openBackup(JSON.stringify(old));
  assert.equal(app.partial, true);
  assert.equal(app.source, null);
  assert.deepEqual(app.state, state);
  run('restore', 'old.json', 'legacy');
  fs.unlinkSync(path('legacy/.checks/yanjian-local.json'));
  fs.unlinkSync(path('legacy/data/aliases.json'));
  run('create', 'legacy', 'cli.json');
  const local = await openBackup(fs.readFileSync(path('cli.json'), 'utf8'));
  assert.equal(local.partial, true);
  assert.equal(local.pending, null);
  assert.deepEqual(local.state.records, state.records);
  assert.deepEqual(local.state.aliases, {});
  const full = JSON.parse(fs.readFileSync(path('cli.json'), 'utf8'));
  assert.ok((await verifyArchive(full)).has('data/state.json'));
});
test('old or damaged files never import invalid content or credentials', async () => {
  const x = sample();
  const good = await workspaceArchive(x);
  const read = (raw) => openBackup(JSON.stringify(raw));
  for (const invalid of [
    {},
    { ...good, sha256: 'invalid' },
    { ...good, files: good.files.slice(1) },
    { ...good, files: [...good.files, ...good.files] },
    { ...x, state: { ...x.state, records: { bad: record('R1', 'paper') } } },
    { ...x, state: { ...x.state, reports: null } },
    { ...x, conflicts: [{}] },
    {
      ...x,
      state: { ...x.state, integrations: { version: 1, apiKey: 'private-value' } },
    },
  ]) {
    await assert.rejects(read(invalid));
  }
  await assert.rejects(openBackup('{'));
  const bad = await verifyArchive(good);
  for (const [p, txt] of [
    ['data/aliases.json', '!'],
    ['records/note/X.md', 'broken'],
    ['data/integrations.json', '{"oops":true}'],
    ['.checks/yanjian-local.json', 'null'],
    ['inbox/2026-12-25-daily.json', '{"items":[]}'],
  ]) {
    const copy = new Map(bad);
    copy.set(p, txt);
    await assert.rejects(read(await createArchive(copy)));
  }
  const secret = 'private-value';
  await assert.rejects(
    createArchive(
      new Map([...bad, ['config/tasks.json', JSON.stringify({ api_key: secret })]]),
    ),
    (e) => !e.message.includes(secret),
  );
  await assert.rejects(
    workspaceArchive({
      ...x,
      state: { ...x.state, integrations: { version: 1, access_token: secret } },
    }),
  );
  await assert.rejects(
    createArchive(new Map([...bad, ['inbox/../unsafe.json', '{}']])),
  );
});

test('all supported conflict types round-trip without carrying connection secrets', async () => {
  const x = sample();
  for (const [collection, entityId, local] of [
    ['records', 'R1', x.state.records.R1],
    ['decisions', 'D1', x.state.decisions.D1],
    ['tombstones', 'GONE', x.state.tombstones.GONE],
    ['aliases', 'OLD', 'R1'],
    ['integrations', 'settings', x.state.integrations],
    ['integrations', 'R1', x.state.integrations.links.R1],
  ])
    x.conflicts.push({
      id: collection + ':' + entityId,
      collection,
      entityId,
      base: null,
      local,
      remote: null,
    });
  const a = await workspaceArchive(x);
  const restored = await openBackup(JSON.stringify(a));
  assert.deepEqual(restored.conflicts, x.conflicts);
  const files = await verifyArchive(a);
  files.delete('records/paper/R1.md');
  await assert.rejects(
    openBackup(JSON.stringify(await createArchive(files))),
    /Missing full/,
  );
  const d = JSON.parse(files.get('data/desk.json'));
  d.partial = [];
  d.entries = d.entries.map((r) => x.state.records[r.id]);
  files.set('data/desk.json', JSON.stringify(d));
  const migrated = await openBackup(JSON.stringify(await createArchive(files)));
  assert.deepEqual(migrated.state.records.R1, x.state.records.R1);
  assert.equal(diffBackup(emptyWorkspace(), x.state).records.added, 2);
});
