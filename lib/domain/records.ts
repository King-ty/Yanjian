import { keys, validURL, marker } from './reports.ts';
import type { DeskData, RecordEntry, RecordKind } from './types.ts';

export const idOK = (x: unknown): x is string =>
  typeof x === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(x);

export const RECORD_META = [
  'id',
  'kind',
  'title',
  'topic',
  'url',
  'starred',
  'updatedAt',
  'links',
] as const;

const str = (s: unknown, n: number): s is string =>
  typeof s === 'string' && s.length <= n;
const KINDS: readonly RecordKind[] = ['question', 'paper', 'idea', 'note'];

export function validRecord(e: unknown): e is RecordEntry {
  if (!keys(e, [...RECORD_META, 'body'])) return false;
  const r = e as unknown as Record<string, unknown>;
  return (
    idOK(r.id) &&
    KINDS.includes(r.kind as RecordKind) &&
    str(r.title, 240) &&
    !!r.title.trim() &&
    str(r.topic, 80) &&
    str(r.body, 30000) &&
    validURL(r.url) &&
    typeof r.starred === 'boolean' &&
    str(r.updatedAt, 40) &&
    /^\d{4}-\d\d-\d\dT/.test(r.updatedAt) &&
    Number.isFinite(Date.parse(r.updatedAt)) &&
    Array.isArray(r.links) &&
    r.links.length <= 32 &&
    r.links.every(idOK) &&
    new Set(r.links).size === r.links.length &&
    !r.links.includes(r.id)
  );
}

export function formatRecord(entry: RecordEntry): string {
  if (!validRecord(entry)) throw new Error('Invalid entry');
  return (
    '---\n' +
    RECORD_META.map((k) => k + ': ' + JSON.stringify(entry[k])).join('\n') +
    '\n---\n' +
    entry.body
  );
}

export function parseRecord(md: string): RecordEntry {
  const match = /^---\r?\n([\s\S]+?)\r?\n---\r?\n/.exec(md);
  if (!match) throw new Error('Missing front matter');
  const e: Record<string, unknown> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const k = line.split(':')[0];
    if (!(RECORD_META as readonly string[]).includes(k) || Object.hasOwn(e, k))
      throw new Error('Unknown or duplicate key');
    e[k] = JSON.parse(line.slice(k.length + 1));
  }
  e.body = md.slice(match[0].length);
  if (!validRecord(e)) throw new Error('Invalid Markdown metadata');
  return e;
}

export function recordPath(e: RecordEntry): string {
  if (!validRecord(e)) throw new Error('Invalid entry');
  return 'records/' + e.kind + '/' + e.id + '.md';
}

export const validDismissals = (ids: unknown): ids is string[] =>
  Array.isArray(ids) &&
  ids.length <= 50000 &&
  new Set(ids).size === ids.length &&
  ids.every((x) => typeof x === 'string' && marker.test(x));

export function validDesk(d: unknown): d is DeskData {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  const obj = d as Record<string, unknown>;
  const withDismissed =
    keys(obj, ['version', 'entries', 'dismissed']) && validDismissals(obj.dismissed);
  if (!keys(obj, ['version', 'entries']) && !withDismissed) return false;
  if (obj.version !== 1 || !Array.isArray(obj.entries) || obj.entries.length > 30000)
    return false;
  const ids = new Set<string>();
  const questions = new Set<string>();
  for (const e of obj.entries) {
    if (!validRecord(e)) return false;
    if (ids.has(e.id.toLowerCase())) return false;
    ids.add(e.id.toLowerCase());
    if (e.kind === 'question') questions.add(e.id);
  }
  return (obj.entries as RecordEntry[]).every((e) =>
    e.links.every((id) => questions.has(id)),
  );
}

export const preview = (e: RecordEntry): RecordEntry =>
  e.body.length <= 512
    ? e
    : { ...e, body: e.body.slice(0, 512).replace(/[\uD800-\uDBFF]$/, '') };

export function readIndex(d: unknown) {
  if (!d || typeof d !== 'object') throw new Error('Bad index');
  const { partial = [], ...data } = d as Record<string, unknown>;
  if (!validDesk(data) || !Array.isArray(partial)) throw new Error('Bad index');
  const ids = new Set(data.entries.map((entry) => entry.id));
  if (!partial.every((x) => ids.has(x)) || new Set(partial).size !== partial.length)
    throw new Error('Bad index');
  return { data, partial: partial as string[] };
}

export const sameEntry = (a: RecordEntry, b: RecordEntry): boolean =>
  [...RECORD_META, 'body'].every(
    (k) =>
      JSON.stringify(a[k as keyof RecordEntry]) ===
      JSON.stringify(b[k as keyof RecordEntry]),
  );

export function indexFields(e: RecordEntry) {
  return [e.id, e.kind, e.title, e.topic, e.url, e.body, ...e.links];
}

export function indexHit(
  { id, kind, title, topic, updatedAt, starred }: RecordEntry,
  partial: boolean,
) {
  return { id, kind, title, topic, updatedAt, starred, partial };
}

export function searchIndexEntries(
  desk: { entries?: RecordEntry[]; partial?: string[] },
  query = '',
  offset = 0,
  limit = 10,
) {
  const needle = String(query || '')
    .trim()
    .toLowerCase();
  const partial = new Set(desk.partial || []);
  const entries = desk.entries || [];
  const hits = needle
    ? entries.filter((e) =>
        indexFields(e).some((v) => v.toLowerCase().includes(needle)),
      )
    : entries;
  const items = hits
    .slice(offset, offset + limit)
    .map((e) => indexHit(e, partial.has(e.id)));
  return {
    scope: 'index',
    total: hits.length,
    items,
    next: offset + items.length < hits.length ? offset + items.length : null,
  };
}

export function viewOf(desk: DeskData, keepPartial: string[] = []) {
  if (!validDesk(desk)) throw new Error('Invalid data');
  const keep = new Set(keepPartial);
  const partial: string[] = [];
  const entries = desk.entries.map((e) => {
    const short = preview(e);
    if (short !== e || keep.has(e.id)) partial.push(e.id);
    return short;
  });
  const data: DeskData = { ...desk, entries };
  return { data, partial };
}

export const indexText = (view: { data: DeskData; partial: string[] }): string =>
  JSON.stringify(
    view.partial.length ? { ...view.data, partial: view.partial } : view.data,
  ) + '\n';

export const stateText = (
  desk: { entries: RecordEntry[] } & Record<string, unknown>,
): string => {
  const { entries, ...state } = desk;
  return JSON.stringify({ ...state, order: entries.map((e) => e.id) }) + '\n';
};
