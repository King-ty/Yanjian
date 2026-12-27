import { marker, validURL, categories, validIsoDate } from './reports.ts';
import { canonicalKeyFor } from './dedup.ts';
import type { FeedbackItem, FeedbackLedger } from './types.ts';

const plainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export const FEEDBACK_PATH = 'data/feedback.json';
export const FEEDBACK_LIMIT = 5000;
export const REASON_MAX_LEN = 40;
export const REASON_TAGS = ['不感兴趣', '无新意', '已看过'] as const;

export function reasonParts(reason: string): string[] {
  return [
    ...new Set(
      reason
        .split(/[、,，]/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    ),
  ];
}

const str = (s: unknown, n: number): s is string =>
  typeof s === 'string' && s.length <= n;
const keysExact = (o: unknown, ks: readonly string[]): boolean =>
  plainObject(o) &&
  Object.keys(o).length === ks.length &&
  ks.every((k) => Object.hasOwn(o, k));

export function validFeedbackItem(x: unknown): x is FeedbackItem {
  if (
    !keysExact(x, [
      'id',
      'url',
      'title',
      'topic',
      'category',
      'task',
      'key',
      'reason',
      'at',
    ])
  )
    return false;
  const f = x as Record<string, unknown>;
  return (
    marker.test(f.id as string) &&
    validURL(f.url) &&
    str(f.title, 240) &&
    str(f.topic, 80) &&
    (categories.includes(f.category as (typeof categories)[number]) ||
      f.category === '') &&
    str(f.task, 32) &&
    str(f.key, 300) &&
    str(f.reason, 40) &&
    typeof f.at === 'string' &&
    f.at.length <= 40 &&
    validIsoDate(f.at.slice(0, 10)) &&
    Number.isFinite(Date.parse(f.at))
  );
}

export function validFeedback(v: unknown): v is FeedbackLedger {
  return (
    keysExact(v, ['version', 'items']) &&
    (v as Record<string, unknown>).version === 1 &&
    Array.isArray((v as Record<string, unknown>).items) &&
    (v as unknown as FeedbackLedger).items.length <= FEEDBACK_LIMIT &&
    (v as unknown as FeedbackLedger).items.every(validFeedbackItem)
  );
}

export function emptyFeedback(): FeedbackLedger {
  return { version: 1, items: [] };
}

export function parseFeedback(text: string | null | undefined): FeedbackLedger {
  if (text === null || text === undefined) return emptyFeedback();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Invalid feedback JSON');
  }
  if (!validFeedback(parsed)) throw new Error('Invalid feedback schema');
  return parsed;
}

export function feedbackText(v: FeedbackLedger): string {
  if (!validFeedback(v)) throw new Error('Invalid feedback value');
  return JSON.stringify(v) + '\n';
}

export function upsertFeedbackItem(
  ledger: FeedbackLedger,
  entry: FeedbackItem,
): FeedbackLedger {
  if (!validFeedbackItem(entry)) throw new Error('Invalid feedback entry');
  const rest = ledger.items.filter((x) => x.id !== entry.id);
  return { version: 1, items: [entry, ...rest].slice(0, FEEDBACK_LIMIT) };
}

export function filterFeedback(
  ledger: FeedbackLedger,
  keepFn: (item: FeedbackItem) => boolean,
): FeedbackLedger {
  return { version: 1, items: ledger.items.filter(keepFn) };
}

export function feedbackKeyMap(ledger: FeedbackLedger): Map<string, FeedbackItem> {
  const map = new Map<string, FeedbackItem>();
  for (const it of ledger.items) {
    if (!it.key) continue;
    if (!map.has(it.key)) map.set(it.key, it);
    const ck = canonicalKeyFor({ url: it.url, title: it.title });
    if (ck.strong && !map.has(ck.key)) map.set(ck.key, it);
  }
  return map;
}
