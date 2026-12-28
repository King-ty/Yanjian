import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { emptyWorkspace, serializeWorkspaceFiles } from '../../lib/domain/workspace.ts';
import { candidateId, reportLocation } from '../../lib/domain/reports.ts';
import { projectFeed } from '../../lib/domain/projection.ts';
import { computeReviewStats } from '../../lib/domain/stats.ts';
import { openBackup } from '../../lib/domain/backup.ts';
import { runMigration } from '../../scripts/inbox-migration.mjs';

const date = '2026-12-24';
const sample = (task, about) => ({
  date,
  task,
  source: 'synthetic',
  items: [
    {
      title: 'Private test content',
      url: 'https://example.com/' + task,
      category: '研究',
      topic: 'Demo',
      body: 'Synthetic note',
      ...(about ? { about } : {}),
    },
  ],
});
const old = (r) => 'inbox/' + r.date + '-' + r.task + '.json';
const next = (r) => reportLocation(old(r)).dated;
function write(p, text) {
  fs.mkdirSync(dirname(p), { recursive: true });
  fs.writeFileSync(p, text, { mode: 0o600 });
}
const read = (p) => fs.readFileSync(p, 'utf8');
async function fixture(t, count = 4) {
  const parent = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'yj-migration-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, 'checkout'),
    recovery = join(parent, 'history');
  const at = (p) => join(root, p);
  const state = emptyWorkspace();
  state.records.Q1 = {
    id: 'Q1',
    kind: 'question',
    body: 'Question',
    title: 'Question',
    links: [],
    topic: 'Topic',
    url: '',
    starred: true,
    updatedAt: date + 'T12:00:00Z',
  };
  let prev = 'Q1';
  const list = [];
  for (let i = 0; i < count; i++) {
    const r = sample('agent-r' + String(i).padStart(3, '0'), i < 3 ? prev : null);
    const id = await candidateId(r, r.items[0]);
    prev = id;
    if (!i)
      state.decisions[id] = {
        status: 'dismissed',
        at: date + 'T13:00:00Z',
        deviceId: 'test',
        reason: '稍后看',
      };
    state.reports[old(r)] = r;
    list.push(r);
  }
  const files = await serializeWorkspaceFiles(state);
  for (const r of list) files.set(old(r), JSON.stringify(r, null, 2) + '\n');
  for (const [p, text] of files) write(at(p), text);
  const run = (action, hook) => runMigration({ action, root, recovery, hook });
  const cli = (...args) =>
    spawnSync(process.execPath, ['scripts/migrate-inbox.mjs', ...args], {
      encoding: 'utf8',
    });
  return { parent, root, recovery, at, state, list, files, run, cli };
}
test('read-only plan lists a mixed checkout and coalesces equivalent JSON without changing either original during preview', async (t) => {
  const f = await fixture(t);
  const first = f.list[0],
    latest = sample('agent-latest');
  write(f.at(next(first)), JSON.stringify(first));
  write(f.at(next(latest)), JSON.stringify(latest));
  const before = fs.readdirSync(f.root, { recursive: true });
  const plan = f.cli('preview', f.root, '--paths');
  assert.equal(plan.status, 0, plan.stderr);
  const out = JSON.parse(plan.stdout);
  assert.equal(out.moves, 3);
  assert.equal(out.duplicates, 1);
  assert.equal(out.paths.length, 4);
  assert.deepEqual(fs.readdirSync(f.root, { recursive: true }), before);
  assert.ok(!plan.stdout.includes('Private test content'));
  assert.ok(!plan.stdout.includes(f.root));
  assert.ok(!fs.existsSync(f.recovery));
  const apply = f.cli('apply', f.root, f.recovery);
  assert.equal(apply.status, 0, apply.stderr);
  const answer = JSON.parse(apply.stdout);
  assert.equal(answer.changed, 4);
  assert.equal(answer.notificationDelta, 0);
  assert.equal(answer.before, answer.after);
  assert.equal(read(f.at(next(first))), JSON.stringify(first));
  assert.equal(read(f.at(next(latest))), JSON.stringify(latest));
  const archive = join(f.recovery, 'backup.json');
  const restored = join(f.parent, 'restore');
  const restore = spawnSync(
    process.execPath,
    ['scripts/backup.mjs', 'restore', archive, restored],
    { encoding: 'utf8' },
  );
  assert.equal(restore.status, 0, restore.stderr);
  for (const [path, text] of f.files) assert.equal(read(join(restored, path)), text);
  assert.equal(read(join(restored, next(first))), JSON.stringify(first));
  const original = await openBackup(read(archive));
  const stats = await computeReviewStats(original.state, null);
  assert.equal(stats.overview.aboutTotal, 3);
  assert.equal(
    (await projectFeed(original.state)).items.find((i) => i.status === 'dismissed')
      .reason,
    '稍后看',
  );
  const manifest = JSON.parse(read(join(f.recovery, 'manifest.json')));
  assert.equal(manifest.paths.length, 4);
  assert.equal(fs.statSync(join(f.recovery, 'backup.json')).mode & 0o077, 0);
  assert.equal((await f.run('verify')).changed, 0);
  assert.equal((await f.run('resume')).changed, 0);
  assert.equal((await f.run('apply')).changed, 0);
  assert.equal((await f.run('rollback')).changed, 4);
  for (const [p, s] of f.files) assert.equal(read(f.at(p)), s);
  assert.equal(read(f.at(next(first))), JSON.stringify(first));
  assert.equal((await f.run('rollback')).changed, 0);
  assert.equal((await f.run('resume')).changed, 4);
});

test('conflicts, malformed input, links and unsafe output locations block before any source changes', async (t) => {
  const f = await fixture(t);
  const row = f.list.at(-1),
    target = f.at(next(row));
  write(target, JSON.stringify({ ...row, source: 'different' }));
  const bad = f.cli('preview', f.root, '--paths');
  assert.notEqual(bad.status, 0);
  assert.equal(JSON.parse(bad.stdout).conflicts, 1);
  await assert.rejects(f.run('apply'));
  assert.ok(!fs.existsSync(f.recovery));
  for (const [p, s] of f.files) assert.equal(read(f.at(p)), s);
  write(target, '{private-synthetic');
  const invalid = f.cli('apply', f.root, f.recovery);
  assert.notEqual(invalid.status, 0);
  assert.ok(!(invalid.stderr + invalid.stdout).includes('private-synthetic'));
  fs.unlinkSync(target);
  fs.symlinkSync(f.at(old(row)), target);
  await assert.rejects(f.run('apply'));
  fs.unlinkSync(target);
  fs.linkSync(f.at(old(row)), target);
  await assert.rejects(f.run('apply'));
  fs.unlinkSync(target);
  await assert.rejects(
    runMigration({ action: 'apply', root: f.root, recovery: f.at('history') }),
  );
  write(f.at('inbox/unsupported.json'), '{}');
  await assert.rejects(f.run('apply'));
  assert.ok(!fs.existsSync(f.recovery));
});
for (const count of [49, 50, 51])
  test(
    'resume and rollback after interruption with concurrent arrivals, ' +
      count +
      ' paths',
    async (t) => {
      const f = await fixture(t, count);
      const extra = sample('agent-extra');
      await assert.rejects(
        f.run('apply', ({ phase, index }) => {
          if (phase === 'published' && index === count - 2) {
            write(f.at(next(extra)), JSON.stringify(extra));
            throw Error('interrupt');
          }
        }),
        /interrupt/,
      );
      const resumed = await f.run('resume');
      assert.equal(resumed.changed, 2);
      assert.equal(resumed.before, resumed.after);
      assert.equal(resumed.notificationDelta, 0);
      assert.equal((await f.run('resume')).changed, 0);
      assert.ok(
        f.list.every(
          (r) =>
            !fs.existsSync(f.at(old(r))) && read(f.at(next(r))) === f.files.get(old(r)),
        ),
      );
      const late = sample('agent-late');
      write(f.at(old(late)), JSON.stringify(late));
      write(f.at('interests.md'), 'Later change\n');
      await assert.rejects(
        f.run('rollback', ({ phase, index }) => {
          if (phase === 'copied' && index === 0) throw Error('restart');
        }),
        /restart/,
      );
      assert.equal((await f.run('rollback')).changed, count);
      for (const [p, s] of f.files)
        if (p !== 'interests.md') assert.equal(read(f.at(p)), s);
      assert.equal(read(f.at('interests.md')), 'Later change\n');
      assert.equal(read(f.at(old(late))), JSON.stringify(late));
      assert.equal(read(f.at(next(extra))), JSON.stringify(extra));
      assert.equal((await f.run('rollback')).changed, 0);
    },
  );
test('recover only from the verified pair, preflight the complete plan, protect modified bytes', async (t) => {
  const f = await fixture(t);
  await f.run('apply');
  const backup = join(f.recovery, 'backup.json'),
    manifest = join(f.recovery, 'manifest.json');
  for (const path of [backup, manifest]) {
    const data = read(path);
    write(path, data.slice(0, -10));
    await assert.rejects(f.run('rollback'));
    assert.ok(f.list.every((r) => !fs.existsSync(f.at(old(r)))));
    write(path, data);
  }
  const other = await fixture(t);
  await assert.rejects(
    runMigration({ action: 'rollback', root: other.root, recovery: f.recovery }),
  );
  const target = f.at(next(f.list.at(-1)));
  const text = read(target);
  write(target, text + ' ');
  await assert.rejects(f.run('rollback'));
  assert.ok(f.list.every((r) => !fs.existsSync(f.at(old(r)))));
  write(target, text);
  await f.run('rollback');
  await assert.rejects(
    f.run('resume', ({ phase, index }) => {
      if (phase === 'published' && index === 0)
        write(f.at(old(f.list[0])), 'changed after copy');
    }),
  );
  assert.equal(read(f.at(old(f.list[0]))), 'changed after copy');
});

test('arrivals during migration are counted separately, already migrated data needs no new backup', async (t) => {
  const f = await fixture(t, 12);
  const later = sample('agent-new');
  const res = await f.run('apply', ({ phase, index }) => {
    if (phase === 'published' && index === 1)
      write(f.at(next(later)), JSON.stringify(later));
  });
  assert.equal(res.arrivals, 1);
  assert.equal(res.newReports, 1);
  assert.equal(res.notificationDelta, 0);
  assert.equal(res.before, res.after);
  assert.equal(JSON.parse(f.cli('preview', f.root).stdout).moves, 0);
  const second = join(f.parent, 'new-recovery');
  assert.equal(
    (await runMigration({ action: 'apply', root: f.root, recovery: second })).changed,
    0,
  );
  assert.ok(!fs.existsSync(second));
  assert.equal(f.cli('verify', f.root, f.recovery).status, 0);
  assert.equal(f.cli('apply', f.root).status, 2);
  assert.equal(f.cli('preview', f.root, '--apply').status, 2);
  assert.equal(f.cli('apply', f.root, f.recovery, '--paths').status, 2);
});

test('a blocked target or unrelated staging data is never overwritten or deleted', async (t) => {
  const f = await fixture(t);
  write(f.at('inbox/2026'), 'user-file');
  await assert.rejects(f.run('apply'));
  assert.equal(read(f.at('inbox/2026')), 'user-file');
  assert.ok(!fs.existsSync(f.recovery));
  fs.unlinkSync(f.at('inbox/2026'));
  await f.run('apply');
  const extra = join(f.recovery, '.pending');
  write(extra, 'other');
  await assert.rejects(f.run('rollback'));
  assert.equal(read(extra), 'other');
});
