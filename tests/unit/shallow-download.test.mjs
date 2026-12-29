import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { selectShallowBlobs } from '../../lib/sync/shallow-pack.ts';
import { createShallowReader } from '../../lib/sync/shallow-download.ts';
import { createRateWindow } from '../../lib/sync/http-client.ts';
import { isUploadPack, createNativeFetch } from '../../lib/platform/mobile/http.ts';
import { assertQaWriteAllowed } from '../../lib/platform/mobile/qa-guard.ts';

const sha = (buf) => createHash('sha1').update(buf).digest();
const id = (kind, data) =>
  sha(Buffer.concat([Buffer.from(kind + ' ' + data.length + '\0'), data])).toString(
    'hex',
  );
const path = 'records/note/QA.md',
  origin = 'https://github.com/sample/fixture.git/git-upload-pack';
const base = Buffer.from('alpha!'),
  target = Buffer.from('alpha?');
const commit = Buffer.from('tree ' + '1'.repeat(40) + '\n\nfixture\n');
const head = id('commit', commit);
const entries = new Map([
  [path, id('blob', target)],
  ['copies/alias', id('blob', target)],
]);
const pkt = Buffer.from('0034shallow ' + head + '00000008NAK\n');
const bytes = (b) => Uint8Array.from(b).buffer;
function object(type, data, extra = []) {
  let n = data.length;
  const header = [(type << 4) | (n & 15) | (n > 15 ? 128 : 0)];
  n >>= 4;
  while (n) {
    header.push((n & 127) | (n > 127 ? 128 : 0));
    n >>= 7;
  }
  return Buffer.concat([Buffer.from([...header, ...extra]), deflateSync(data)]);
}
const original = object(3, base);
const delta = Buffer.from([6, 6, 0x90, 5, 1, 63]);
function sample(last = object(6, delta, [original.length]), version = 2) {
  const prefix = Buffer.alloc(12);
  prefix.write('PACK');
  prefix.writeUInt32BE(version, 4);
  prefix.writeUInt32BE(3, 8);
  const pack = Buffer.concat([prefix, object(1, commit), original, last]);
  return Buffer.concat([pkt, pack, sha(pack)]);
}
test('a depth-one pack stages only the exact requested blobs, including aliases of an offset delta', async () => {
  const got = await selectShallowBlobs(bytes(sample()), head, entries);
  assert.deepEqual(
    [...got],
    [
      [path, 'alpha?'],
      ['copies/alias', 'alpha?'],
    ],
  );
  assert.equal((await selectShallowBlobs(bytes(sample()), head, new Map())).size, 0);
  const compressed = object(3, Buffer.alloc(800, 65));
  assert.equal(
    (await selectShallowBlobs(bytes(sample(compressed)), head, entries)).size,
    0,
  );
});
test('invalid framing, digest, object count, base offsets, inflated sizes and delta copies are rejected', async () => {
  const bad = sample();
  bad[bad.length - 1] ^= 1;
  const invalid = [
    Buffer.from('short'),
    bad,
    sample(undefined, 4),
    sample(object(7, delta)),
    sample(object(6, delta, [0])),
    sample(object(6, delta, [0x80, 0])),
    sample(object(6, delta, [255, 255, 255, 255, 255])),
    sample(Buffer.from([0xbf, 255, 255, 255, 255, 255])),
    sample(Buffer.from([0x31, 0, 0])),
    sample(object(1, commit)),
    ...[
      [0, 1, 2],
      [6, 5, 0],
      [6, 1, 0x91, 5, 2],
      [6, 3, 2, 1],
      [6, 1, 0x80],
      [6, 1, 0x90, 2],
      [6, 6, 0x91, 1, 5],
      [128, 128, 128, 128, 128, 1],
      [6, 255, 255, 255, 255, 13],
    ].map((v) => sample(object(6, Buffer.from(v), [original.length]))),
  ];
  for (const data of invalid)
    await assert.rejects(selectShallowBlobs(bytes(data), head, entries));
  await assert.rejects(selectShallowBlobs(bytes(sample()), '2'.repeat(40), entries));
});
function client(respond) {
  let meta,
    calls = 0;
  const rateWindow = createRateWindow();
  const opts = {
    token: 'synthetic',
    ownerRepo: 'sample/fixture',
    rateWindow,
    fetchImpl: async (url, init) => {
      calls++;
      assert.equal(url, origin);
      assert.equal(init.redirect, 'error');
      assert.ok(init.headers.Authorization.startsWith('Basic '));
      assert.ok(!init.body.includes('synthetic'));
      assert.match(init.body, /deepen 1\n00000009done\n$/);
      return respond();
    },
  };
  const reader = createShallowReader(opts, (stat) => (meta = stat));
  return {
    opts,
    reader,
    rateWindow,
    get meta() {
      return meta;
    },
    get calls() {
      return calls;
    },
  };
}
const success = () =>
  new Response(sample(), {
    headers: { 'Content-Type': 'application/x-git-upload-pack-result' },
  });
test('only fresh pinned transfers fetch a pack and storage errors do not become retries', async () => {
  const c = client(success);
  const args = { head, entries, stage: async (files) => files.size };
  await c.reader({ ...args, resuming: true });
  await c.reader({ ...args, head: 'main' });
  await createShallowReader({ ...c.opts, ownerRepo: '../fixture' })(args);
  assert.equal(c.calls, 0);
  await c.reader(args);
  assert.equal(c.meta.staged, 2);
  await assert.rejects(
    c.reader({
      ...args,
      stage: () => {
        throw Error('Quota');
      },
    }),
    /Quota/,
  );
  assert.equal(c.calls, 2);
  for (const respond of [
    () => new Response('unsupported'),
    () => {
      throw Error('Offline');
    },
    () =>
      new Response('bad', {
        headers: { 'content-type': 'application/x-git-upload-pack-result' },
      }),
  ]) {
    const unavailable = client(respond);
    await unavailable.reader(args);
    assert.equal(unavailable.meta.staged, 0);
  }
  const limited = client(
    () => new Response('', { status: 429, headers: { 'retry-after': '600' } }),
  );
  const t = Date.now();
  for (let i = 0; i < 2; i++)
    await assert.rejects(limited.reader(args), (e) => e.retryAt >= t + 600000);
  assert.equal(limited.calls, 1);
});
test('native transport limits authenticated Git to the one read endpoint and QA repository', async () => {
  const init = { method: 'POST', body: 'read' };
  const fetch = createNativeFetch({
    getAllowedOrigins: () => ['https://api.github.com'],
    bridgeCall: async () => ({ status: 200 }),
  });
  assert.equal((await fetch(origin, init)).status, 200);
  assertQaWriteAllowed(origin, init, 'sample/fixture');
  assert.throws(() => assertQaWriteAllowed(origin, init, 'other/repo'));
  for (const url of [
    origin + '?url=x',
    origin + '#x',
    origin.replace('upload', 'receive'),
    origin.replace('github.com', 'github.com.example'),
    origin.replace('https:', 'http:'),
    origin.replace('sample', 'user@sample'),
  ]) {
    assert.equal(isUploadPack(url, 'POST'), false);
    await assert.rejects(fetch(url, init));
  }
  assert.equal(isUploadPack(origin, 'GET'), false);
});
