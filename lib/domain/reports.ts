import type { Report } from './types.ts';

export const DISCUSSIONS_PATH = 'data/discussions.json';
export const isDiscussionPath = (path: string) =>
  path === DISCUSSIONS_PATH || /^data\/discussions\/[0-9a-f]{64}\.json$/.test(path);

const tasks = '(daily|weekly|start|agent-[a-z0-9][a-z0-9-]{0,23})';
const base = '([0-9]{4}-[0-9]{2}-[0-9]{2})-' + tasks;
export const reportPath = new RegExp(
  '^inbox/(?:' + base + '|([0-9]{4}/[0-9]{2}/[0-9]{2})/' + tasks + ')[.]json$',
);
export function reportLocation(path: string) {
  const m = reportPath.exec(path);
  if (!m) return null;
  const date = m[1] ?? m[3].replaceAll('/', '-'),
    task = m[2] ?? m[4];
  if (!validIsoDate(date)) return null;
  const dir = 'inbox/' + date.replaceAll('-', '/');
  return {
    date,
    task,
    legacy: 'inbox/' + date + '-' + task + '.json',
    dated: dir + '/' + task + '.json',
  };
}
export function inboxDirectory(dir: string, date = '') {
  if (dir === 'inbox') return true;
  if (
    !/^inbox\/[0-9]{4}(?:\/(?:0[1-9]|1[0-2])(?:\/(?:0[1-9]|[12][0-9]|3[01]))?)?$/.test(
      dir,
    )
  )
    return false;
  return date
    ? ('inbox/' + date.replaceAll('-', '/')).startsWith(dir)
    : dir.length !== 16 || validIsoDate(dir.slice(6).replaceAll('/', '-'));
}
export const marker = new RegExp('^AUTO-' + base + '-(?:[1-9][0-9]?|[a-f0-9]{16})$');
export const reportLimit = 24576;
export const categories = ['论文', '开源', '研究', '新闻', '兴趣', '博客'] as const;

export const keys = (
  v: unknown,
  expected: readonly string[],
): v is Record<string, unknown> =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === expected.length &&
  expected.every((k) => Object.hasOwn(v, k));

const subset = (
  v: unknown,
  allowed: readonly string[],
  required: readonly string[],
): v is Record<string, unknown> =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).every((k) => allowed.includes(k)) &&
  required.every((k) => Object.hasOwn(v, k));

const str = (s: unknown, n: number): s is string =>
  typeof s === 'string' && s.length <= n;
const sourceRe = /^[a-z0-9][a-z0-9-]{0,23}$/;
const aboutRe = /^[A-Za-z0-9_-]{1,64}$/;

export function validURL(s: unknown): s is string {
  if (s === '') return true;
  if (!str(s, 2048) || !s.startsWith('https://')) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

const label = (x: unknown, n: number): x is string =>
  str(x, n) && (x as string).trim().length > 0;

export function validIsoDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s);
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === s;
}

export function validateReport(r: unknown, path: unknown): r is Report {
  const m = typeof path === 'string' && reportLocation(path);
  if (!m || !r || typeof r !== 'object' || Array.isArray(r)) return false;
  const obj = r as Record<string, unknown>;
  if (obj.date !== m.date || obj.task !== m.task) return false;
  const topKeys = ['task', 'date', 'items'];
  if (typeof obj.task === 'string' && obj.task.startsWith('agent-')) {
    if (!subset(obj, [...topKeys, 'source'], topKeys)) return false;
    if (
      obj.source !== undefined &&
      (typeof obj.source !== 'string' || !sourceRe.test(obj.source))
    )
      return false;
  } else if (!keys(obj, topKeys)) return false;
  if (!Array.isArray(obj.items) || obj.items.length > 8) return false;
  for (const x of obj.items) {
    if (
      !subset(
        x,
        ['title', 'category', 'url', 'topic', 'body', 'about'],
        ['title', 'category', 'url', 'topic', 'body'],
      )
    )
      return false;
    if (
      x.about !== undefined &&
      (typeof x.about !== 'string' || !aboutRe.test(x.about))
    )
      return false;
    if (!(
      categories.includes(x.category as (typeof categories)[number]) &&
      label(x.title, 240) &&
      label(x.topic, 80) &&
      label(x.body, 12000) &&
      validURL(x.url)
    ))
      return false;
  }
  return new TextEncoder().encode(JSON.stringify(r)).length <= reportLimit;
}

const idCache = new WeakMap<object, { fields: string[]; result: Promise<string> }>();

export function candidateId(
  r: { date: string; task: string },
  x: {
    category: string;
    url: string;
    title: string;
    topic: string;
    body: string;
    about?: string;
  },
): Promise<string> {
  // Legacy tuple kept byte-identical for existing items so aliases.json mappings never break.
  const tuple =
    x.about !== undefined
      ? [r.date, r.task, x.category, x.url, x.title, x.topic, x.body, x.about]
      : [r.date, r.task, x.category, x.url, x.title, x.topic, x.body];
  const hit = idCache.get(x);
  if (
    hit &&
    hit.fields.length === tuple.length &&
    tuple.every((v, i) => v === hit.fields[i])
  )
    return hit.result;
  const result = hashCandidate(tuple);
  idCache.set(x, { fields: tuple, result });
  void result.catch(() => {
    if (idCache.get(x)?.result === result) idCache.delete(x);
  });
  return result;
}

async function hashCandidate(tuple: string[]): Promise<string> {
  const raw = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(tuple)),
  );
  return (
    'AUTO-' +
    tuple[0] +
    '-' +
    tuple[1] +
    '-' +
    Array.from(new Uint8Array(raw, 0, 8), (v) => v.toString(16).padStart(2, '0')).join(
      '',
    )
  );
}
