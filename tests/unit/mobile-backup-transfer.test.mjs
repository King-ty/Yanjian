import test from 'node:test';
import assert from 'node:assert/strict';
import { exportMobileBackup } from '../../lib/platform/mobile/backup.ts';
import { MobileBridgeError } from '../../lib/platform/mobile/bridge.ts';

const name = 'snapshot.json';
const type = 'application/json';
const boundary = 256 * 1024;
const large = 'a'.repeat(boundary - 1) + '📑' + '中'.repeat(2 * 1024 * 1024);
const size = Buffer.byteLength(large);

test('backup crosses a surrogate boundary, uses exact UTF-8 offsets and saves only once', async () => {
  const parts = [];
  let bytes = 0,
    saved = 0,
    inflight = false;
  const transfer = crypto.randomUUID();
  await exportMobileBackup(
    async (cmd, args, options) => {
      assert.equal(cmd, 'exportText');
      assert.equal(args.transfer, transfer);
      assert.equal(args.total, size);
      assert.equal('content' in args || 'filename' in args, false);
      assert.equal(inflight, false);
      inflight = true;
      await Promise.resolve();
      inflight = false;
      if (args.phase === 'save') {
        assert.equal(args.exportName, name);
        assert.equal(options.timeoutMs, 300_000);
        assert.equal(bytes, size);
        saved++;
        return { ok: true };
      }
      assert.equal(args.phase, 'append');
      assert.equal(args.offset, bytes);
      assert.ok(Buffer.byteLength(args.piece) <= 1024 * 1024);
      assert.equal(Buffer.from(args.piece).toString(), args.piece);
      parts.push(args.piece);
      bytes += Buffer.byteLength(args.piece);
      return { received: bytes };
    },
    name,
    large,
    type,
    () => transfer,
  );
  assert.ok(parts.length > 1);
  assert.equal(parts.join(''), large);
  assert.equal(saved, 1);
});

for (const mode of ['stale', 'old', 'failed', 'cancelled']) {
  test('large mobile export discards unfinished transfer on ' + mode, async () => {
    const phases = [];
    const ids = new Set();
    const write = exportMobileBackup(
      async (cmd, args) => {
        assert.equal(cmd, 'exportText');
        ids.add(args.transfer);
        phases.push(args.phase);
        if (args.phase === 'abort') throw Error('cleanup error');
        if (mode === 'old')
          throw new MobileBridgeError('invalid_args', 'unsupported transfer');
        if (mode === 'stale' && args.offset > 0) return { received: 0 };
        if (args.phase === 'save') {
          if (mode === 'cancelled')
            throw new MobileBridgeError('cancelled', 'user cancelled');
          return { ok: false };
        }
        return { received: args.offset + Buffer.byteLength(args.piece) };
      },
      name,
      large,
      type,
    );
    if (mode === 'cancelled') await write;
    else
      await assert.rejects(
        write,
        mode === 'old'
          ? /unsupported transfer/
          : mode === 'stale'
            ? /interrupted/
            : /export failed/,
      );
    assert.equal(ids.size, 1);
    assert.equal(phases.at(-1), 'abort');
    assert.equal(phases.includes('save'), mode === 'failed' || mode === 'cancelled');
    if (mode === 'stale') assert.deepEqual(phases, ['append', 'append', 'abort']);
  });
}

test('mobile export rejects byte overflows before opening the native picker', async () => {
  const write = async () => assert.fail('over-limit archive reached the host');
  await assert.rejects(
    exportMobileBackup(
      write,
      name,
      '文'.repeat(Math.ceil((128 * 1024 * 1024) / 3)),
      type,
    ),
    /too large/,
  );
});
