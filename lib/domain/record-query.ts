import { idOK, indexFields, indexHit } from './records.ts';
import { validIsoDate } from './reports.ts';
import type { RecordEntry, RecordKind } from './types.ts';

export type RecordFilters = {
  kind?: RecordKind;
  topic?: string;
  starred?: boolean;
  link?: string;
  from?: string;
  to?: string;
};
export const filterKeys = ['kind', 'topic', 'starred', 'link', 'from', 'to'] as const;
export type RecordQuery = {
  query?: string;
  offset?: number;
  limit?: number;
  filters?: RecordFilters;
};
export type IndexPage = {
  scope: 'index';
  items: ReturnType<typeof indexHit>[];
  next: number | null;
  total: number;
};
export type IndexedRecord = { entry: RecordEntry; partial: boolean };
export type QuestionView = {
  question?: ReturnType<typeof indexHit>;
  linked: ReturnType<typeof indexHit>[];
  entries: { id: string; url: string }[];
};
export interface RecordRetrieval {
  forQuestion(id: string): Promise<QuestionView>;
  sources(): Promise<{ id: string; url: string }[]>;
  lookup(id: string): Promise<IndexedRecord | null>;
  search(input: RecordQuery): Promise<IndexPage>;
}
export class FilterError extends Error {}
export function validateFilters(
  filters: Record<string, unknown>,
): asserts filters is RecordFilters {
  const { kind, topic, starred, link, from, to } = filters;
  if (
    Object.keys(filters).some((k) => !filterKeys.some((name) => name === k)) ||
    (kind !== undefined &&
      kind !== 'paper' &&
      kind !== 'question' &&
      kind !== 'note' &&
      kind !== 'idea') ||
    (topic !== undefined && (typeof topic !== 'string' || topic.length > 80)) ||
    (starred !== undefined && typeof starred !== 'boolean') ||
    (link !== undefined && !idOK(link)) ||
    (from !== undefined && !validIsoDate(from)) ||
    (to !== undefined && !validIsoDate(to)) ||
    (from && to && from > to)
  )
    throw new FilterError('Invalid record filters');
}
export function recordQuery({
  query = '',
  limit = 10,
  offset = 0,
  filters = {},
}: RecordQuery) {
  validateFilters(filters);
  if (
    typeof query !== 'string' ||
    query.length > 256 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new FilterError('Invalid pagination or query');
  const { kind, topic, starred, link, from, to } = filters;
  const needle = query.trim().toLowerCase();
  const all = !needle && !Object.keys(filters).length;
  function matches(e: RecordEntry) {
    return (
      (!kind || e.kind === kind) &&
      (topic === undefined || e.topic === topic) &&
      (starred === undefined || e.starred === starred) &&
      (!link || e.links.includes(link)) &&
      (!from || e.updatedAt.slice(0, 10) >= from) &&
      (!to || e.updatedAt.slice(0, 10) <= to) &&
      (!needle || indexFields(e).some((v) => v.toLowerCase().includes(needle)))
    );
  }
  return { needle, offset, limit, all, matches };
}

export function parseRecordFilters(
  pairs: Iterable<readonly [string, unknown]>,
  fromText = false,
) {
  const filters: Record<string, unknown> = {};
  for (const [key, value] of pairs) {
    if (!filterKeys.some((k) => k === key) || Object.hasOwn(filters, key))
      throw new FilterError('Invalid or duplicate record filter');
    filters[key] =
      fromText && key === 'starred' && (value === 'true' || value === 'false')
        ? value === 'true'
        : value;
  }
  validateFilters(filters);
  return filters;
}
