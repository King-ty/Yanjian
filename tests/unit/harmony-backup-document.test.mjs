import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Run the actual ArkTS document writer with just the three device imports replaced.
async function writer(
  t,
  { input = Buffer.alloc(0), uris = ['chosen'], shortWrite = false } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'yj-document-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = readFileSync(
    'apps/mobile/harmonyos/entry/src/main/ets/host/BackupDocument.ets',
    'utf8',
  );
  const target = join(dir, 'document.ts');
  const imports = 'export const fs = {}, util = {}, picker = {};\n';
  writeFileSync(target, imports + source.replace(/^import .+;$/gm, ''));
  const { saveBackup, fs, util, picker } = await import(pathToFileURL(target).href);
  const calls = [];
  const output = [];
  let offset = input.length;
  util.TextEncoder = class {
    encodeInto(value) {
      calls.push('encode');
      // On Harmony an empty string can yield no byte array.
      return value ? new TextEncoder().encode(value) : undefined;
    }
  };
  picker.DocumentSaveOptions = class {};
  picker.DocumentViewPicker = class {
    async save(options) {
      assert.deepEqual(options.newFileNames, ['backup.json']);
      calls.push('picker');
      return uris;
    }
  };
  Object.assign(fs, {
    OpenMode: { WRITE_ONLY: 1, TRUNC: 2 },
    async open(uri, mode) {
      assert.equal(uri, 'chosen');
      assert.equal(mode, 3);
      calls.push('open');
      return { fd: 2 };
    },
    lseek(fd, pos) {
      assert.equal(fd, 1);
      offset = pos;
    },
    async read(fd, buffer) {
      assert.equal(fd, 1);
      const read = input.copy(new Uint8Array(buffer), 0, offset);
      offset += read;
      return read;
    },
    async write(fd, buffer, options) {
      assert.equal(fd, 2);
      const size = options?.length ?? buffer.byteLength;
      output.push(Buffer.from(new Uint8Array(buffer, 0, size)));
      return shortWrite ? size - 1 : size;
    },
    async fsync(fd) {
      assert.equal(fd, 2);
      calls.push('sync');
    },
    async close(file) {
      assert.equal(file.fd, 2);
      calls.push('close');
    },
  });
  const save = (text, file, total) =>
    saveBackup({}, 'backup.json', text, () => true, file, total);
  return {
    calls,
    output,
    staged: (total = input.length) => save('', { fd: 1 }, total),
    direct: (text) => save(text),
  };
}

test('Harmony saves staged bytes without encoding a placeholder, including a short last block', async (t) => {
  const input = Buffer.from('文'.repeat(90000) + '📑');
  const host = await writer(t, { input });
  await host.staged();
  assert.deepEqual(host.calls, ['picker', 'open', 'sync', 'close']);
  assert.equal(host.output.length, 2);
  assert.deepEqual(Buffer.concat(host.output), input);
});

test('Harmony cancels before opening the file and closes incomplete copies without reporting success', async (t) => {
  const input = Buffer.from('文');
  const cancel = await writer(t, { input, uris: [] });
  await assert.rejects(cancel.staged(), /cancelled/);
  assert.deepEqual(cancel.calls, ['picker']);
  for (const shortWrite of [true, false]) {
    const host = await writer(t, { input, shortWrite });
    await assert.rejects(
      host.staged(input.length + (shortWrite ? 0 : 1)),
      /storage_unavailable/,
    );
    assert.deepEqual(host.calls, ['picker', 'open', 'close']);
  }
});

test('Harmony enforces the UTF-8 size limit before offering a direct save', async (t) => {
  const host = await writer(t);
  await assert.rejects(host.direct(''), /invalid_args/);
  await assert.rejects(host.direct('文'.repeat(2 * 1024 * 1024)), /invalid_args/);
  assert.deepEqual(host.calls, ['encode']);
  await host.direct('研笺');
  assert.deepEqual(host.calls.slice(1), ['encode', 'picker', 'open', 'sync', 'close']);
  assert.equal(Buffer.concat(host.output).toString(), '研笺');
});
