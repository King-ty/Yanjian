import {marker, validURL, categories, validIsoDate} from './reports.mjs';

const plainObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

export const FEEDBACK_PATH = 'data/feedback.json';
export const FEEDBACK_LIMIT = 5000;
export const REASON_TAGS = ['不相关', '已看过', '太浅', '太旧', '重复'];
const str = (s, n) => typeof s === 'string' && s.length <= n;
const keysExact = (o, ks) => plainObject(o) && Object.keys(o).length === ks.length && ks.every(k => Object.hasOwn(o, k));

export function validFeedbackItem(x) {
  return keysExact(x, ['id', 'url', 'title', 'topic', 'category', 'task', 'key', 'reason', 'at']) &&
    marker.test(x.id) && validURL(x.url) && str(x.title, 240) && str(x.topic, 80) &&
    (categories.includes(x.category) || x.category === '') && str(x.task, 32) &&
    str(x.key, 300) && str(x.reason, 40) && typeof x.at === 'string' && x.at.length <= 40 && validIsoDate(x.at.slice(0, 10)) &&
    Number.isFinite(Date.parse(x.at));
}

export function validFeedback(v) {
  return keysExact(v, ['version', 'items']) && v.version === 1 && Array.isArray(v.items) &&
    v.items.length <= FEEDBACK_LIMIT && v.items.every(validFeedbackItem);
}

export function emptyFeedback() {
  return {version: 1, items: []};
}

// text === null means file absent -> empty ledger. Corrupt file fails closed (throws)
// so callers never overwrite a damaged ledger with partial data.
export function parseFeedback(text) {
  if (text === null || text === undefined) return emptyFeedback();
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('Invalid feedback JSON'); }
  if (!validFeedback(parsed)) throw new Error('Invalid feedback schema');
  return parsed;
}

export function feedbackText(v) {
  if (!validFeedback(v)) throw new Error('Invalid feedback value');
  return JSON.stringify(v) + '\n';
}

export function upsertFeedbackItem(ledger, entry) {
  if (!validFeedbackItem(entry)) throw new Error('Invalid feedback entry');
  const rest = ledger.items.filter(x => x.id !== entry.id);
  return {version: 1, items: [entry, ...rest].slice(0, FEEDBACK_LIMIT)};
}

export function filterFeedback(ledger, keepFn) {
  return {version: 1, items: ledger.items.filter(keepFn)};
}

// Build canonical Maps used by candidate status evaluation.
export function feedbackKeyMap(ledger) {
  const map = new Map();
  for (const it of ledger.items) {
    if (it.key && !map.has(it.key)) map.set(it.key, it);
  }
  return map;
}
