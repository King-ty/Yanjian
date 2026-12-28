import { bytesToBase64, base64UrlToBytes } from '../utils/encoding.ts';
import { indexFields } from './records.ts';
import type { RecordEntry } from './types.ts';

// Group by record so building a large index uses one bounded bitmap at a time.
// Each of the 8192 buckets is an inverted posting list for adjacent UTF-16 code
// units. Collisions add candidates only. Always check the exact text afterwards.
export const ROWS = 4096;
export const BUCKETS = 8192;
export const BUCKETS_PER_FILE = 1024;
export const STRIPES = BUCKETS / BUCKETS_PER_FILE;
function bucket(s: string, i: number) {
  const pair = s.charCodeAt(i) * 65536 + s.charCodeAt(i + 1);
  return Math.imul(pair, 0x9e3779b1) >>> 19;
}

export function* postings(rows: RecordEntry[], frequencies: number[]) {
  for (let start = 0; start < rows.length; start += ROWS) {
    const count = Math.min(ROWS, rows.length - start);
    const width = Math.ceil(count / 8);
    const bits = new Uint8Array(BUCKETS * width);
    const totals = new Uint16Array(BUCKETS);
    for (let row = 0; row < count; row++) {
      const flag = 1 << (row % 8);
      for (const field of indexFields(rows[start + row])) {
        const text = field.toLowerCase();
        for (let i = 0; i < text.length - 1; i++) {
          const k = bucket(text, i);
          const byte = k * width + (row >> 3);
          if (!(bits[byte] & flag)) {
            frequencies[k]++;
            totals[k]++;
            bits[byte] |= flag;
          }
        }
      }
    }
    for (let k = 0; k < BUCKETS; k += BUCKETS_PER_FILE) {
      const parts: (string | number[])[] = [];
      for (let j = k; j < k + BUCKETS_PER_FILE; j++) {
        const bytes = bits.subarray(j * width, (j + 1) * width);
        if (totals[j] * 4 > width) {
          parts.push(bytesToBase64(bytes));
          continue;
        }
        const indices: number[] = [];
        if (totals[j])
          for (let b = 0; b < width; b++)
            if (bytes[b])
              for (let u = 0; u < 8; u++)
                if (bytes[b] & (1 << u)) indices.push(b * 8 + u);
        parts.push(indices);
      }
      yield parts;
    }
  }
}

export function rarestBucket(needle: string, frequencies: number[]) {
  let best = bucket(needle, 0);
  for (let i = 1; i < needle.length - 1; i++) {
    const other = bucket(needle, i);
    if (frequencies[other] < frequencies[best]) best = other;
  }
  return best;
}

export function decodePosting(value: unknown, count: number) {
  const out: number[] = [];
  if (Array.isArray(value) && value.length <= count) {
    for (const i of value) {
      if (!Number.isInteger(i) || i < 0 || i >= count || i <= (out.at(-1) ?? -1))
        throw new Error('Invalid posting');
      out.push(i);
    }
  } else {
    if (typeof value !== 'string') throw new Error('Invalid bitmap');
    const bits = base64UrlToBytes(value);
    if (bits.length !== Math.ceil(count / 8)) throw new Error('Invalid bitmap length');
    for (let i = 0; i < count; i++) if (bits[i >> 3] & (1 << (i % 8))) out.push(i);
  }
  return out;
}
