import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Execute the actual request and response logic. Only the SDK and the thread
// boundary are replaced here. Exercise real TaskPool scheduling on a device.
async function network(t, request) {
  const dir = mkdtempSync(join(tmpdir(), 'yj-network-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'NetworkTask.ts');
  const src = readFileSync(
    'apps/mobile/harmonyos/entry/src/main/ets/host/NetworkTask.ets',
    'utf8',
  );
  writeFileSync(
    target,
    'export const taskpool = {}, http = {}, util = {};\n' +
      src.replace(/^import .+;$/gm, '').replace(/^@Concurrent$/m, ''),
  );
  const { requestInBackground, taskpool, http, util } = await import(
    pathToFileURL(target).href
  );
  let closed = 0;
  const encoded = [];
  taskpool.execute = (fn, ...args) => fn(...args);
  http.createHttp = () => ({
    request,
    destroy() {
      closed++;
    },
  });
  util.TextEncoder = class {
    encodeInto(text) {
      encoded.push(text);
      return text ? new TextEncoder().encode(text) : undefined;
    }
  };
  util.Base64Helper = class {
    encodeToStringSync(bytes) {
      return Buffer.from(bytes).toString('base64');
    }
  };
  return {
    read: (base64 = true) => requestInBackground('https://example.org', {}, base64),
    closed: () => closed,
    encoded,
  };
}

test('Harmony keeps the status and headers of an empty file, an empty error or a no-content response', async (t) => {
  const replies = [
    { responseCode: 200, result: '' },
    { responseCode: 404, result: '' },
    { responseCode: 204 },
  ];
  const worker = await network(t, async () => ({
    ...replies.shift(),
    header: { 'Content-Length': 0 },
  }));
  for (const status of [200, 404, 204]) {
    assert.deepEqual(await worker.read(), {
      status,
      headers: { 'content-length': '0' },
      body: '',
    });
  }
  assert.deepEqual(worker.encoded, []);
  assert.equal(worker.closed(), 3);
});

test('Harmony encodes a nonempty body only for the native fetch bridge and closes on failure', async (t) => {
  const text = '研笺 📑\n';
  const worker = await network(t, async () => {
    if (worker.closed() === 2) throw Error('offline');
    return { responseCode: 200, result: text };
  });
  assert.equal((await worker.read()).body, Buffer.from(text).toString('base64'));
  assert.equal((await worker.read(false)).body, text);
  await assert.rejects(worker.read(), /network_failed/);
  assert.deepEqual(worker.encoded, [text]);
  assert.equal(worker.closed(), 3);
});
