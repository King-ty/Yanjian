const outcomes = [
  'baseline',
  'no-new',
  'notified',
  'foreground-no-notify',
  'unauthorized',
  'limited',
  'incomplete',
  'fetch-failed',
  'notify-blocked',
  'not-configured',
  'credential-unavailable',
  'disabled',
  'unsupported',
] as const;
export type CheckResult = (typeof outcomes)[number];
export interface WatchCheck {
  at: number;
  ms: number;
  result: CheckResult;
  found: number;
  // Zero means that there is no HTTP status for this check.
  status: number;
}
export function isCheckSuccess(result: CheckResult) {
  return (
    result === 'baseline' ||
    result === 'no-new' ||
    result === 'notified' ||
    result === 'foreground-no-notify'
  );
}
function within(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
  );
}
// Copy only known scalar fields. Neither a native error nor a remote object is trusted.
export function parseCheck(value: unknown): WatchCheck | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { at, ms, result, found, status } = value as Record<string, unknown>;
  if (
    !within(at, 1, 8640000000000000) ||
    !within(ms, 0, 86400000) ||
    !within(found, 0, 2147483647) ||
    (status !== 0 && !within(status, 100, 599)) ||
    typeof result !== 'string' ||
    !outcomes.includes(result as CheckResult)
  )
    return null;
  return { at, ms, result: result as CheckResult, found, status };
}
// Native snapshots are newest first. Bound work even for an invalid host response.
export function readCheckHistory(raw: unknown): WatchCheck[] {
  return Array.isArray(raw)
    ? raw
        .slice(0, 20)
        .map(parseCheck)
        .filter((row) => row !== null)
    : [];
}
