import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
const android = 'apps/mobile/android/app/src/main/java/app/yanjian/mobile';
const harmony = 'apps/mobile/harmonyos/entry/src/main/ets/host';
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'yj-watch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('Android Git Trees reader and counting rules pass the shared watch scenarios', (t) => {
  const dir = folder(t);
  function run(bin, args) {
    const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stderr || r.error?.message);
    return r.stdout;
  }
  run('javac', [
    '-encoding',
    'UTF-8',
    '-d',
    dir,
    android + '/InboxTree.java',
    'tests/helpers/InboxTreeTest.java',
  ]);
  assert.match(run('java', ['-cp', dir, 'app.yanjian.mobile.InboxTreeTest']), /passed/);
});
test('Harmony scans 999 through 1001 files, reports old-day additions, reuses trees and aborts on partial reads', async (t) => {
  const target = join(folder(t), 'InboxTree.ts');
  copyFileSync(harmony + '/InboxTree.ets', target);
  const { InboxTree } = await import(pathToFileURL(target).href);
  const sha = (i) => i.toString(16).padStart(40, '0');
  const row = (path, id, tree = false) => ({ path, sha: sha(id), tree });
  for (const count of [999, 1000, 1001]) {
    const old = Array.from({ length: count }, (_, i) =>
      row('2026-12-28-agent-a' + i + '.json', 2000 + i),
    );
    let listings = 0,
      details = 0,
      broken = -1;
    const tree = new Map([
      [sha(1), [row('inbox', 2, true)]],
      [sha(2), old],
    ]);
    const source = {
      async list(oid) {
        listings++;
        return { truncated: false, entries: tree.get(oid) };
      },
      async titles(path, name) {
        details++;
        if (details === broken) throw Error('offline');
        return ['one', 'two'];
      },
      async equivalent() {
        return false;
      },
    };
    async function scan(root, before, known, reader = source) {
      const s = new InboxTree();
      await s.scan(sha(root), before, known, reader);
      return s;
    }
    const base = await scan(1, [], null);
    assert.equal(base.names.length, count);
    assert.equal(base.found, 0);
    const known = new Set(base.names);
    const warm = await scan(1, base.entries, known);
    assert.equal(listings, 2);
    assert.equal(warm.found, 0);
    tree.set(sha(20), [row('inbox', 21, true)]);
    tree.set(sha(21), [row('2026', 22, true)]);
    tree.set(sha(22), [row('12', 23, true)]);
    tree.set(sha(23), [row('28', 24, true)]);
    tree.set(
      sha(24),
      Array.from({ length: count }, (_, i) => row('agent-a' + i + '.json', 2000 + i)),
    );
    const converted = await scan(20, base.entries, known);
    const restored = await scan(1, converted.entries, new Set(converted.names));
    for (const result of [converted, restored]) {
      assert.equal(result.found, 0);
      assert.deepEqual(new Set(result.names), known);
    }
    assert.equal(details, 0);
    const more = Array.from({ length: 14 }, (_, i) =>
      row('agent-new-' + i + '.json', 7000 + i),
    );
    tree.set(sha(3), [row('inbox', 4, true)]);
    tree.set(sha(4), [...old.slice(1), row('2026', 5, true), row('2025', 8, true)]);
    tree.set(sha(5), [row('12', 6, true)]);
    tree.set(sha(6), [row('28', 7, true)]);
    tree.set(sha(7), [row('agent-a0.json', 2000), row('daily.json', 5000)]);
    tree.set(sha(8), [row('12', 9, true)]);
    tree.set(sha(9), [row('31', 10, true)]);
    tree.set(sha(10), more);
    const partial = new InboxTree();
    broken = 13;
    await assert.rejects(partial.scan(sha(3), base.entries, known, source), /offline/);
    assert.equal(partial.found, 24);
    assert.equal(known.size, count);
    broken = -1;
    details = 0;
    const now = await scan(3, base.entries, known);
    assert.equal(now.names.length, count + 15);
    assert.equal(details, 15);
    assert.equal(now.found, 30);
    assert.equal(now.pending.filter((x) => x.name.startsWith('2025-12-31')).length, 14);
    tree.set(sha(11), [row('inbox', 12, true)]);
    tree.set(sha(12), [...old, row('2026', 5, true), row('2025', 8, true)]);
    listings = 0;
    const moved = await scan(11, now.entries, new Set(now.names));
    assert.equal(listings, 2);
    assert.equal(moved.found, 0);
    assert.equal(moved.names.length, count + 15);
    await assert.rejects(
      scan(11, [], known, {
        ...source,
        list: async () => ({ truncated: true, entries: [] }),
      }),
    );
    await assert.rejects(
      scan(11, [], known, {
        ...source,
        list: async () => ({ truncated: false, entries: [row('../inbox', 1)] }),
      }),
    );
    tree.get(sha(7))[0].sha = sha(8181);
    await assert.rejects(scan(11, [], known), /conflict/);
  }
});
