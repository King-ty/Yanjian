import {
  indexOk,
  parseText,
  parseManifest,
  loadPart,
  LibraryIndexError,
  LEGACY_BYTES,
  type Manifest,
  type PartReader,
} from './index-format.ts';
import {
  ROWS,
  STRIPES,
  BUCKETS_PER_FILE,
  rarestBucket,
  decodePosting,
} from './postings.ts';
import { idOK, indexHit, readIndex, validRecord } from './records.ts';
import { validURL } from './reports.ts';
import {
  recordQuery,
  type IndexPage,
  type RecordRetrieval,
  type IndexedRecord,
  type QuestionView,
} from './record-query.ts';

export {
  buildLibraryIndex,
  partPath,
  LibraryIndexError,
  PART_BYTES,
  LEGACY_BYTES,
  INDEX_PATH,
} from './index-format.ts';

// Scan each bounded preview at most once for all reverse links. Retain no
// body text after this step, even if a question has hundreds of attachments.
function questionView(id: string) {
  const view: QuestionView = { entries: [], linked: [] };
  const ids = new Set<string>();
  return {
    view,
    add(record: IndexedRecord) {
      const { entry, partial } = record;
      indexOk(!ids.has(entry.id.toLowerCase()));
      ids.add(entry.id.toLowerCase());
      view.entries.push({ id: entry.id, url: entry.url });
      if (entry.id === id && entry.kind === 'question')
        view.question = indexHit(entry, partial);
      if (entry.id !== id && entry.links.includes(id))
        view.linked.push(indexHit(entry, partial));
    },
  };
}

function legacyIndex(value: unknown): RecordRetrieval {
  try {
    const { data, partial } = readIndex(value);
    const shortened = new Set(partial);
    return {
      async forQuestion(id) {
        const scan = questionView(id);
        for (const entry of data.entries)
          scan.add({ entry, partial: shortened.has(entry.id) });
        return scan.view;
      },
      async sources() {
        return data.entries.map(({ id, url }) => ({ id, url }));
      },
      async lookup(id) {
        const entry = data.entries.find((e) => e.id === id);
        return entry ? { entry, partial: shortened.has(id) } : null;
      },
      async search(input) {
        const { matches, limit, offset, all } = recordQuery(input);
        const hits = all ? data.entries : data.entries.filter(matches);
        const items = hits
          .slice(offset, offset + limit)
          .map((e) => indexHit(e, shortened.has(e.id)));
        return {
          scope: 'index',
          items,
          total: hits.length,
          next: offset + items.length < hits.length ? offset + items.length : null,
        };
      },
    };
  } catch {
    throw new LibraryIndexError();
  }
}
async function candidates(m: Manifest, read: PartReader, needle: string) {
  if (needle.length < 2) return null;
  const k = rarestBucket(needle, m.frequencies);
  const refs = m.terms.filter(
    (_, i) => i % STRIPES === Math.floor(k / BUCKETS_PER_FILE),
  );
  const matches = new Set<number>();
  for (const [i, ref] of refs.entries()) {
    const part = await loadPart(ref, read);
    const base = i * ROWS;
    try {
      for (const row of decodePosting(
        part[k % BUCKETS_PER_FILE],
        Math.min(ROWS, m.count - base),
      ))
        matches.add(base + row);
    } catch {
      throw new LibraryIndexError();
    }
  }
  indexOk(matches.size === m.frequencies[k]);
  return matches;
}

export async function openLibraryIndex(
  raw: string | null,
  read: PartReader,
): Promise<RecordRetrieval> {
  indexOk(
    typeof raw === 'string' &&
      raw.length <= LEGACY_BYTES &&
      new TextEncoder().encode(raw).byteLength <= LEGACY_BYTES,
  );
  const value = parseText(raw);
  if (value?.version !== 2) return legacyIndex(value);
  const m = await parseManifest(raw);
  async function sources() {
    const rows: { id: string; url: string }[] = [];
    const ids = new Set<string>();
    for (const ref of m.sources) {
      for (const row of await loadPart(ref, read)) {
        indexOk(
          Array.isArray(row) && row.length === 2 && idOK(row[0]) && validURL(row[1]),
        );
        const key = row[0].toLowerCase();
        indexOk(!ids.has(key));
        ids.add(key);
        rows.push({ id: row[0], url: row[1] });
      }
    }
    return rows.reverse();
  }
  async function previews(index: number): Promise<IndexedRecord[]> {
    return (await loadPart(m.previews[index], read)).map((row) => {
      indexOk(
        Array.isArray(row) &&
          row.length === 2 &&
          validRecord(row[0]) &&
          row[0].body.length <= 512 &&
          typeof row[1] === 'boolean',
      );
      return { entry: row[0], partial: row[1] };
    });
  }
  // A common search can touch every preview. Bound the number of decoded
  // parts held at once, and consume each batch in the requested order.
  async function visitPreviews(
    plan: number[],
    consume: (chunk: IndexedRecord[], index: number) => void,
  ) {
    const width = 4;
    for (let start = 0; start < plan.length; start += width) {
      const batch = plan.slice(start, start + width);
      const chunks = await Promise.all(batch.map(previews));
      for (const [i, chunk] of chunks.entries()) consume(chunk, batch[i]);
    }
  }
  return {
    sources,
    async forQuestion(id) {
      const scan = questionView(id);
      await visitPreviews([...m.previews.keys()].reverse(), (chunk) => {
        for (const record of chunk.reverse()) scan.add(record);
      });
      return scan.view;
    },
    async lookup(id) {
      const rows = await sources();
      const at = rows.findIndex((e) => e.id === id);
      if (at < 0) return null;
      let i = m.count - 1 - at;
      for (const [n, ref] of m.previews.entries()) {
        if (i < ref.count) {
          const result = (await previews(n))[i];
          indexOk(result.entry.id === id && result.entry.url === rows[at].url);
          return result;
        }
        i -= ref.count;
      }
      throw new LibraryIndexError();
    },
    async search(input) {
      const { matches, limit, offset, needle, all } = recordQuery(input);
      const found = await candidates(m, read, needle);
      const items: IndexPage['items'] = [];
      const selected = found ? [...found].sort((a, b) => a - b) : null;
      const plan: number[] = [];
      const starts: number[] = [];
      let end = m.count,
        total = 0;
      for (let n = m.previews.length - 1; n >= 0; n--) {
        const ref = m.previews[n];
        const start = end - ref.count;
        const visible = m.count - end;
        end = start;
        if (all && (visible + ref.count <= offset || visible >= offset + limit))
          continue;
        if (selected) {
          if ((selected.at(-1) ?? -1) < start) continue;
          while ((selected.at(-1) ?? -1) >= start) selected.pop();
        }
        starts[n] = start;
        plan.push(n);
      }
      await visitPreviews(plan, (chunk, n) => {
        const start = starts[n];
        for (let i = chunk.length - 1; i >= 0; i--) {
          if (found && !found.has(start + i)) continue;
          const { entry, partial } = chunk[i];
          if (!all && !matches(entry)) continue;
          const rank = all ? m.count - start - i - 1 : total++;
          if (rank >= offset && items.length < limit)
            items.push(indexHit(entry, partial));
        }
      });
      if (all) total = m.count;
      return {
        scope: 'index',
        items,
        total,
        next: offset + items.length < total ? offset + items.length : null,
      };
    },
  };
}
