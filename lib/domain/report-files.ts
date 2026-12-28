import { canonical } from '../utils/canonical.ts';
import { reportLocation, validateReport } from './reports.ts';
import type { Report } from './types.ts';

// A logical report keeps its original day + full task, including any
// batch suffix. A directory move cannot change ordering, IDs or pagination.
export class ReportConflict extends Error {
  constructor() {
    super('Report conflict · 同名报告内容不同，请先核对原文件');
  }
}
export function reportKey(path: string) {
  return reportLocation(path)?.legacy ?? path;
}
function groups(paths: Iterable<string>, date = '') {
  const names = new Map<string, string[]>();
  for (const path of paths) {
    const r = reportLocation(path);
    if (!r || (date && r.date !== date)) continue;
    const group = names.get(r.legacy);
    if (!group) names.set(r.legacy, [path]);
    else if (!group.includes(path)) {
      if (path === r.dated) group.unshift(path);
      else group.push(path);
    }
  }
  return [...names.keys()].sort().map((k) => names.get(k)!);
}
function assertSame(a: string, b: string, first: unknown, second: unknown) {
  if (
    !validateReport(first, a) ||
    !validateReport(second, b) ||
    canonical(first) !== canonical(second)
  )
    throw new ReportConflict();
}
// The merge and pull paths need a collision check only. Use the existing
// path map for lookup, including files that failed schema validation.
export function assertReportTwins(
  reports: Record<string, Report>,
  files?: ReadonlyMap<string, string>,
) {
  for (const path of files?.keys() ?? Object.keys(reports)) {
    if (!path.startsWith('inbox/') || path[10] !== '/') continue;
    const location = reportLocation(path);
    if (!location) continue;
    const legacy = location.legacy;
    if (files ? files.has(legacy) : Object.hasOwn(reports, legacy))
      assertSame(path, legacy, reports[path], reports[legacy]);
  }
}
export function workspaceReportPaths(reports: Record<string, Report>) {
  return groups(Object.keys(reports)).map(([a, b]) => {
    if (b) assertSame(a, b, reports[a], reports[b]);
    return a;
  });
}
// Only dual-layout entries require reading content during enumeration.
// Snapshot readers still load the rest lazily in page-sized batches.
export async function uniqueReportPaths(
  paths: Iterable<string>,
  read: (path: string) => Promise<string | null>,
  date = '',
) {
  const result: string[] = [];
  for (const [a, b] of groups(paths, date)) {
    if (b) {
      const [first, second] = await Promise.all([read(a), read(b)]);
      try {
        assertSame(a, b, JSON.parse(first ?? 'null'), JSON.parse(second ?? 'null'));
      } catch {
        throw new ReportConflict();
      }
    }
    result.push(a);
  }
  return result;
}
