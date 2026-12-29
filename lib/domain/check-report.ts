import { parseCheck, readCheckHistory, type WatchCheck } from './check-history.ts';

export interface CheckReport {
  schema: 1;
  platform: 'android' | 'harmonyos' | 'ios';
  version: string;
  at: number;
  lastSuccessAt: number;
  checks: WatchCheck[];
}
export type CheckInput = {
  platform: string;
  version: string;
  at: number;
  lastSuccessAt: number;
  checks: unknown;
};
function timestamp(v: unknown): v is number {
  return (
    typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 8640000000000000
  );
}
export function makeCheckReport(data: CheckInput): CheckReport {
  const { platform, version, at, lastSuccessAt } = data;
  if (
    (platform !== 'android' && platform !== 'harmonyos' && platform !== 'ios') ||
    typeof version !== 'string' ||
    !/^(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d{0,3})$/.test(version) ||
    !timestamp(at) ||
    (lastSuccessAt !== 0 && !timestamp(lastSuccessAt))
  )
    throw new Error('Invalid report metadata');
  return {
    schema: 1,
    platform,
    version,
    at,
    lastSuccessAt,
    checks: readCheckHistory(data.checks),
  };
}
// Strict for remote input. Extra properties must never enter agent context.
export function parseCheckReport(text: string): CheckReport | null {
  if (typeof text !== 'string' || text.length > 16384) return null;
  try {
    const o = JSON.parse(text);
    if (
      !o ||
      o.schema !== 1 ||
      Object.keys(o).length !== 6 ||
      !Array.isArray(o.checks) ||
      o.checks.length > 20 ||
      o.checks.some(
        (r: unknown) => !parseCheck(r) || Object.keys(r as object).length !== 5,
      )
    )
      return null;
    return makeCheckReport(o);
  } catch {
    return null;
  }
}
export function reportPath(data: CheckReport) {
  return 'diagnostics/' + data.at + '-' + data.platform + '.json';
}
