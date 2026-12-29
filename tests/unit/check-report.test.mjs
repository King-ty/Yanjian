import assert from 'node:assert/strict';
import test from 'node:test';
import {
  makeCheckReport,
  parseCheckReport,
  reportPath,
} from '../../lib/domain/check-report.ts';
import { prepareCheckReport } from '../../lib/app/check-report.ts';
import { isTrackedSyncPath } from '../../lib/sync/github-transport.ts';

const at = Date.UTC(2026, 0, 15);
const privateValues = [
  'ghp_synthetic_only',
  '/home/example',
  'device-999',
  'sample/qa',
  'Sample paper',
  'user@example.invalid',
  'raw trace',
];
const row = { at, ms: 53, found: 3, result: 'incomplete', status: 200 };
const input = {
  at,
  platform: 'android',
  version: '0.8.1',
  lastSuccessAt: at - 10000,
  checks: [Object.assign({}, row, privateValues), { ...row, result: privateValues[0] }],
  extra: privateValues,
};
function harness() {
  const files = new Map(),
    calls = [];
  let active = true,
    meta = {
      id: 7,
      full_name: 'sample/qa',
      private: true,
      archived: false,
      permissions: { push: true },
    };
  const transport = {
    async getRepoMeta() {
      calls.push('meta');
      return meta;
    },
    async getBranchHead() {
      calls.push('head');
      return 'a'.repeat(40);
    },
    async readFilesAt(sha, [key]) {
      calls.push('read');
      return new Map([[key, files.get(key) ?? null]]);
    },
    async commitFiles(args) {
      calls.push('commit');
      assert.equal(args.changes.length, 1);
      assert.equal(args.expectedHeadOid, 'a'.repeat(40));
      const f = args.changes[0];
      files.set(f.path, f.content);
      return { commitSha: 'b'.repeat(40) };
    },
  };
  const options = {
    ...input,
    target: { branch: 'main', ownerRepo: 'sample/qa', expectedRepoId: 7 },
    lock: { run: (f) => f() },
    transport: () => (active ? transport : null),
    canSubmit: true,
    copy: async (s) => calls.push(s),
    save: async (name, s) => calls.push(s),
  };
  return {
    calls,
    meta,
    files,
    options,
    retire: () => {
      active = false;
    },
  };
}
test('only canonical whitelisted fields can leave the device and all three actions use one preview', async () => {
  const h = harness(),
    view = prepareCheckReport(h.options);
  for (const value of privateValues) assert.ok(!view.text.includes(value));
  const decoded = JSON.parse(view.text);
  assert.deepEqual(parseCheckReport(view.text), decoded);
  assert.deepEqual(decoded.checks, [row]);
  assert.equal(isTrackedSyncPath(reportPath(decoded)), false);
  assert.equal(h.calls.length, 0);
  await view.copy();
  await view.save();
  assert.deepEqual(h.calls, [view.text, view.text]);
  await view.submit();
  assert.equal(h.files.get(reportPath(decoded)), view.text);
  await view.submit();
  assert.equal(h.calls.filter((k) => k === 'commit').length, 1);
  h.files.set(reportPath(decoded), 'different');
  await assert.rejects(view.submit);
  h.meta.private = false;
  await assert.rejects(view.submit);
  h.meta.private = true;
  h.meta.id++;
  await assert.rejects(view.submit);
  h.retire();
  await assert.rejects(view.submit);
  await view.save();
  assert.equal(h.calls.at(-1), view.text);
  const offline = prepareCheckReport({ ...h.options, canSubmit: false });
  assert.equal(offline.submit, undefined);
  await offline.copy();
});
test('readers refuse overlong, malformed, spoofed or augmented reports', () => {
  const v = makeCheckReport(input);
  assert.deepEqual(v.checks, [row]);
  for (const patch of [
    { platform: 'root' },
    { version: 'x@y' },
    { at: -1 },
    { lastSuccessAt: -1 },
    { checks: [{}] },
    { checks: [{ ...row, path: 'hidden' }] },
    { checks: Array(21).fill(row) },
    { checks: null },
    { schema: 9 },
    { extra: 'secret' },
  ]) {
    assert.equal(parseCheckReport(JSON.stringify({ ...v, ...patch })), null);
  }
  for (const invalid of ['{}', 'null', 'invalid', ' '.repeat(32769)])
    assert.equal(parseCheckReport(invalid), null);
  assert.throws(() => makeCheckReport({ ...input, platform: 'other' }));
  assert.throws(() => makeCheckReport({ ...input, version: 'not an app version' }));
});

test('workspace binds a preview to its branch, client and authorization, with offline export after a rate limit', async (t) => {
  const { createWorkspaceSession } = await import('../../lib/app/workspace-session.ts');
  const { createMemoryLocalStore } = await import('../../lib/platform/memory-store.ts');
  const store = createMemoryLocalStore();
  await store.open();
  const data = new Map(),
    exports = [];
  let requests = 0;
  const storage = {
    getItem: (k) => data.get(k) || null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
  const session = createWorkspaceSession({
    storage,
    store,
    platform: {
      kind: 'mobile',
      now: () => at,
      syncLock: { run: (fn) => fn() },
      credentials: { read: () => ({ token: 'test', generation: 1 }) },
      clientInfo: {
        platform: 'ios',
        version: '0.8.1',
        copy: async (s) => exports.push(s),
      },
      downloadFile: (name, content, type) => {
        assert.match(name, /^yanjian-checks-\d+\.json$/);
        assert.equal(type, 'application/json');
        exports.push(content);
      },
      fetch: async () => {
        requests++;
        return Response.json(
          { message: 'error' },
          { status: 429, headers: { 'retry-after': '900' } },
        );
      },
    },
    connection: { branch: 'topic', ownerRepo: 'sample/qa', expectedRepoId: 44 },
    allowed: () => false,
    held: () => false,
    current: () => true,
    onChange() {},
    onData() {},
    onNotice() {},
  });
  t.after(() => session.stop());
  const preview = await session.previewChecks(input);
  assert.equal(requests, 0);
  assert.equal(JSON.parse(preview.text).platform, 'ios');
  await assert.rejects(preview.submit);
  await assert.rejects(preview.submit);
  assert.equal(requests, 1);
  await preview.copy();
  await preview.save();
  assert.deepEqual(exports, [preview.text, preview.text]);
  session.stop();
  await assert.rejects(preview.submit);
  await assert.rejects(session.previewChecks(input));
  assert.equal(requests, 1);
});
