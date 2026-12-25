import {validateReport, candidateId, reportLimit} from './reports.mjs';

const taskFullRe = /^agent-[a-z0-9][a-z0-9-]{0,23}$/;
const batchRe = /^[a-z0-9][a-z0-9-]{0,7}$/;
const sourceRe = /^[a-z0-9][a-z0-9-]{0,23}$/;
const aboutRe = /^[A-Za-z0-9_-]{1,64}$/;

export class SubmitError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}
const assertOk = (ok, msg) => { if (!ok) throw new SubmitError(msg); };

// Pure validation + normalization of an agent candidate submission.
// Input may carry optional `batch` (folded into canonical task slug for filename)
// and optional `source` (clean source identity for display/filtering).
// Never allows daily/weekly/start task names.
export function buildSubmission(input, {forcedSource = ''} = {}) {
  assertOk(input && typeof input === 'object' && !Array.isArray(input), 'Expected a JSON object report.');
  const allowed = ['date', 'task', 'batch', 'source', 'items'];
  assertOk(Object.keys(input).every(k => allowed.includes(k)), 'Unexpected top-level report field.');
  for (const k of ['date', 'task', 'items']) assertOk(Object.hasOwn(input, k), 'Missing required field ' + k + '.');

  const {date} = input;
  const d = typeof date === 'string' ? new Date(date) : new Date(NaN);
  assertOk(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(+d) && d.toISOString().slice(0, 10) === date,
    'Use a valid YYYY-MM-DD calendar date.');
  assertOk(typeof input.task === 'string' && taskFullRe.test(input.task),
    'Use task agent-<slug> with 1–24 lowercase letters, digits or hyphens (reserved daily/weekly/start not allowed).');

  let fullTask = input.task;
  if (input.batch !== undefined) {
    assertOk(typeof input.batch === 'string' && batchRe.test(input.batch),
      'batch must be 1–8 lowercase letters, digits or hyphens (e.g. batch=0915a).');
    fullTask = input.task + '-' + input.batch;
    assertOk(taskFullRe.test(fullTask) && fullTask.length - 'agent-'.length <= 24,
      'task plus batch exceeds 24 characters after agent-; shorten the slug.');
  }

  let source = '';
  if (forcedSource) {
    assertOk(sourceRe.test(forcedSource), 'Invalid forced source identity.');
    source = forcedSource;
  } else if (input.source !== undefined) {
    assertOk(typeof input.source === 'string' && sourceRe.test(input.source),
      'source must be 1–24 lowercase letters, digits or hyphens.');
    source = input.source;
  } else if (input.batch !== undefined) {
    source = input.task.slice('agent-'.length);
  }

  assertOk(Array.isArray(input.items) && input.items.length >= 1 && input.items.length <= 8, 'Report needs 1–8 items.');
  for (const x of input.items) {
    assertOk(x && typeof x === 'object' && !Array.isArray(x), 'Each item must be an object.');
    const allowedItem = ['category', 'topic', 'title', 'url', 'body', 'about'];
    assertOk(Object.keys(x).every(k => allowedItem.includes(k)), 'Unexpected field in candidate item.');
    if (x.about !== undefined) assertOk(typeof x.about === 'string' && aboutRe.test(x.about), 'Invalid about target ID.');
  }

  const canonical = {
    date,
    task: fullTask,
    ...(source ? {source} : {}),
    items: input.items,
  };
  const path = 'inbox/' + date + '-' + fullTask + '.json';
  assertOk(validateReport(canonical, path), 'Invalid report. Check category, field lengths and HTTPS URLs.');

  const text = JSON.stringify(canonical, null, 2) + '\n';
  const bytes = new TextEncoder().encode(text);
  assertOk(bytes.length <= reportLimit, 'Report exceeds 24 KiB.');
  return {report: canonical, path, text, bytes, byteLength: bytes.length};
}

export async function submissionIds(built) {
  const ids = await Promise.all(built.report.items.map(it => candidateId(built.report, it)));
  assertOk(new Set(ids).size === ids.length, 'Duplicate candidates in one report.');
  return ids;
}
