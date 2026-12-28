import { validateReport, candidateId, reportLimit, reportLocation } from './reports.ts';
import type { Report } from './types.ts';

export function isAgentTarget(path: string) {
  const location = reportLocation(path);
  return !!location && location.dated === path && location.task.startsWith('agent-');
}

const taskFullRe = /^agent-[a-z0-9][a-z0-9-]{0,23}$/;
const batchRe = /^[a-z0-9][a-z0-9-]{0,7}$/;
const sourceRe = /^[a-z0-9][a-z0-9-]{0,23}$/;
const aboutRe = /^[A-Za-z0-9_-]{1,64}$/;

export class SubmitError extends Error {
  status: number;
  constructor(message: string) {
    super(message);
    this.name = 'SubmitError';
    this.status = 400;
  }
}

function assertOk(ok: unknown, msg: string): void {
  if (!ok) throw new SubmitError(msg);
}

export interface SubmissionInput {
  date?: unknown;
  task?: unknown;
  batch?: unknown;
  source?: unknown;
  items?: unknown;
}

export function buildSubmission(
  input: unknown,
  { forcedSource = '' }: { forcedSource?: string } = {},
) {
  assertOk(
    input && typeof input === 'object' && !Array.isArray(input),
    'Expected a JSON object report.',
  );
  const raw = input as Record<string, unknown>;
  const allowed = ['date', 'task', 'batch', 'source', 'items'];
  assertOk(
    Object.keys(raw).every((k) => allowed.includes(k)),
    'Unexpected top-level report field.',
  );
  for (const k of ['date', 'task', 'items'])
    assertOk(Object.hasOwn(raw, k), 'Missing required field ' + k + '.');

  const date = raw.date as string;
  const d = typeof date === 'string' ? new Date(date) : new Date(NaN);
  assertOk(
    typeof date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(+d) &&
      d.toISOString().slice(0, 10) === date,
    'Use a valid YYYY-MM-DD calendar date.',
  );
  assertOk(
    typeof raw.task === 'string' && taskFullRe.test(raw.task),
    'Use task agent-<slug> with 1–24 lowercase letters, digits or hyphens (reserved daily/weekly/start not allowed).',
  );

  let fullTask = raw.task as string;
  if (raw.batch !== undefined) {
    assertOk(
      typeof raw.batch === 'string' && batchRe.test(raw.batch),
      'batch must be 1–8 lowercase letters, digits or hyphens (e.g. batch=0915a).',
    );
    fullTask = fullTask + '-' + (raw.batch as string);
    assertOk(
      taskFullRe.test(fullTask) && fullTask.length - 'agent-'.length <= 24,
      'task plus batch exceeds 24 characters after agent-; shorten the slug.',
    );
  }

  let source = '';
  if (forcedSource) {
    assertOk(sourceRe.test(forcedSource), 'Invalid forced source identity.');
    source = forcedSource;
  } else if (raw.source !== undefined) {
    assertOk(
      typeof raw.source === 'string' && sourceRe.test(raw.source),
      'source must be 1–24 lowercase letters, digits or hyphens.',
    );
    source = raw.source as string;
  } else if (raw.batch !== undefined) {
    source = (raw.task as string).slice('agent-'.length);
  }

  assertOk(
    Array.isArray(raw.items) && raw.items.length >= 1 && raw.items.length <= 8,
    'Report needs 1–8 items.',
  );
  for (const x of raw.items as unknown[]) {
    assertOk(
      x && typeof x === 'object' && !Array.isArray(x),
      'Each item must be an object.',
    );
    const allowedItem = ['category', 'topic', 'title', 'url', 'body', 'about'];
    assertOk(
      Object.keys(x as object).every((k) => allowedItem.includes(k)),
      'Unexpected field in candidate item.',
    );
    const item = x as Record<string, unknown>;
    if (item.about !== undefined)
      assertOk(
        typeof item.about === 'string' && aboutRe.test(item.about),
        'Invalid about target ID.',
      );
  }

  const canonical: Report = {
    date: date as string,
    task: fullTask,
    ...(source ? { source } : {}),
    items: raw.items as Report['items'],
  };
  const path =
    'inbox/' + (date as string).replaceAll('-', '/') + '/' + fullTask + '.json';
  assertOk(
    validateReport(canonical, path),
    'Invalid report. Check category, field lengths and HTTPS URLs.',
  );

  const text = JSON.stringify(canonical, null, 2) + '\n';
  const bytes = new TextEncoder().encode(text);
  assertOk(bytes.length <= reportLimit, 'Report exceeds 24 KiB.');
  return { report: canonical, path, text, bytes, byteLength: bytes.length };
}

export async function submissionIds(built: { report: Report }) {
  const ids = await Promise.all(
    built.report.items.map((it) => candidateId(built.report, it)),
  );
  assertOk(new Set(ids).size === ids.length, 'Duplicate candidates in one report.');
  return ids;
}
