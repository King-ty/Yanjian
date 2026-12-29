import {
  Z_FINISH,
  Z_STREAM_END,
  Z_OK,
  ZStream,
  zlibInflate,
  zlibInflateInit,
  zlibInflateEnd,
} from 'pako';

const MAX_COMPRESSED = 16 * 1024 * 1024;
const MAX_EXPANDED = 64 * 1024 * 1024;
const MAX_OBJECT = 12 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const enc = new TextEncoder();

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid or unsupported shallow pack');
}
async function digest(data: Uint8Array<ArrayBuffer>) {
  const out = new Uint8Array(await crypto.subtle.digest('SHA-1', data));
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}
async function gitId(type: string, data: Uint8Array) {
  const prefix = enc.encode(type + ' ' + data.length + '\0');
  const obj = new Uint8Array(prefix.length + data.length);
  obj.set(prefix);
  obj.set(data, prefix.length);
  return digest(obj);
}

class Reader {
  bytes: Uint8Array;
  at = 0;
  constructor(data: Uint8Array) {
    this.bytes = data;
  }
  byte() {
    check(this.at < this.bytes.length);
    return this.bytes[this.at++]!;
  }
  size() {
    let n = 0,
      b;
    for (let step = 1; step < 2 ** 32; step *= 128) {
      b = this.byte();
      n += (b & 127) * step;
      if (!(b & 128)) return n;
    }
    throw Error('Invalid delta length');
  }
  distance() {
    let b = this.byte(),
      n = b & 127;
    while (b & 128) {
      b = this.byte();
      n = (n + 1) * 128 + (b & 127);
      check(n <= MAX_COMPRESSED);
    }
    return n;
  }
  inflate(size: number) {
    check(size <= MAX_OBJECT);
    const stream = new ZStream();
    check(zlibInflateInit(stream) === Z_OK);
    try {
      stream.input = this.bytes;
      stream.next_in = this.at;
      stream.avail_in = this.bytes.length - this.at;
      stream.output = new Uint8Array(size + 1);
      stream.avail_out = size + 1;
      check(
        zlibInflate(stream, Z_FINISH) === Z_STREAM_END && stream.total_out === size,
      );
      this.at = stream.next_in;
      return stream.output.subarray(0, size);
    } finally {
      zlibInflateEnd(stream);
    }
  }
}

function applyDelta(base: Uint8Array, data: Uint8Array, reserve: (n: number) => void) {
  const r = new Reader(data);
  check(r.size() === base.length);
  const length = r.size();
  reserve(length);
  const out = new Uint8Array(length);
  let at = 0;
  while (r.at < data.length) {
    const code = r.byte();
    check(code !== 0);
    if (code & 128) {
      let offset = 0,
        count = 0;
      for (let bit = 0; bit < 4; bit++)
        if (code & (1 << bit)) offset += r.byte() * 256 ** bit;
      for (let bit = 0; bit < 3; bit++)
        if (code & (16 << bit)) count += r.byte() * 256 ** bit;
      if (!count) count = 65536;
      check(offset + count <= base.length && at + count <= length);
      out.set(base.subarray(offset, offset + count), at);
      at += count;
    } else {
      check(r.at + code <= data.length && at + code <= length);
      out.set(data.subarray(r.at, r.at + code), at);
      r.at += code;
      at += code;
    }
  }
  check(at === length);
  return out;
}

type Entry = { type: number; data: Uint8Array };
function unpack(pack: Uint8Array) {
  const header = new DataView(pack.buffer, pack.byteOffset, pack.byteLength);
  check(header.getUint32(0) === 0x5041434b && header.getUint32(4) === 2);
  const count = header.getUint32(8);
  check(count > 0 && count <= 40000);
  const seen = new Map<number, Entry>();
  const r = new Reader(pack);
  r.at = 12;
  let used = 0;
  const reserve = (n: number) => {
    used += n;
    check(n <= MAX_OBJECT && used <= MAX_EXPANDED);
  };
  for (let i = 0; i < count; i++) {
    const offset = r.at;
    let b = r.byte(),
      type = (b >> 4) & 7,
      size = b & 15;
    for (let step = 16; b & 128; step *= 128) {
      check(step < 2 ** 32);
      b = r.byte();
      size += (b & 127) * step;
    }
    reserve(size);
    // Request OFS_DELTA and no thin packs. REF_DELTA, omitted bases and
    // unsupported object kinds use the checked individual download path.
    check(type === 1 || type === 2 || type === 3 || type === 6);
    const base = type === 6 ? seen.get(offset - r.distance()) : null;
    let data: Uint8Array = r.inflate(size);
    if (type === 6) {
      check(base);
      data = applyDelta(base.data, data, reserve);
      type = base.type;
    }
    seen.set(offset, { type, data });
  }
  check(r.at === pack.length);
  return [...seen.values()];
}

export async function selectShallowBlobs(
  raw: ArrayBuffer,
  head: string,
  requested: ReadonlyMap<string, string>,
) {
  const packet = new Uint8Array(raw);
  const prefix = '0034shallow ' + head + '00000008NAK\n';
  check(
    packet.length >= prefix.length + 32 &&
      packet.length <= MAX_COMPRESSED &&
      decoder.decode(packet.subarray(0, prefix.length)) === prefix,
  );
  const pack = packet.subarray(prefix.length, -20);
  const trailer = Array.from(packet.subarray(-20), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  check((await digest(pack)) === trailer);
  const objects = unpack(pack);
  const commits = objects.filter((o) => o.type === 1);
  check(commits.length === 1 && (await gitId('commit', commits[0]!.data)) === head);
  const paths = new Map<string, string[]>();
  for (const [p, oid] of requested) {
    const group = paths.get(oid) ?? [];
    group.push(p);
    paths.set(oid, group);
  }
  const files = new Map<string, string>();
  for (let i = 0; i < objects.length; i += 64) {
    await Promise.all(
      objects.slice(i, i + 64).map(async (obj) => {
        if (obj.type !== 3) return;
        const names = paths.get(await gitId('blob', obj.data));
        if (!names) return;
        const text = decoder.decode(obj.data);
        for (const p of names) files.set(p, text);
      }),
    );
  }
  return files;
}
