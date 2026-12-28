import type { BackupInfo, BackupRow, LocalSnapshot } from './types.ts';
import { cloneWorkspace } from '../domain/workspace.ts';
import { pendingEdits } from './workspace-tx.ts';

export const historyLimitBytes = 96 * 1024 * 1024;
export const snapshotInterval = 15 * 60 * 1000;
const dayMs = 86400000;

export function historyRow(s: LocalSnapshot, at: number, reason = 'manual'): BackupRow {
  const state = cloneWorkspace(s.state);
  const conflicts = structuredClone(s.conflicts);
  const bytes = new TextEncoder().encode(
    JSON.stringify({ state, conflicts }),
  ).byteLength;
  const info = {
    id: at.toString(36) + '-' + crypto.randomUUID(),
    at,
    reason,
    bytes,
    pending: pendingEdits(s.meta),
    records: Object.keys(state.records).length,
    reports: Object.keys(state.reports).length,
  };
  return { info, state, conflicts };
}

// Retain frequent recent points plus a bounded daily/weekly history. Protect
// the point just created even if the device clock moved backward.
export function expiredBackups(rows: readonly BackupInfo[], protectedId: string) {
  if (!rows.length) return [];
  const sorted = [...rows].sort((a, b) => b.at - a.at);
  const first = sorted.find((r) => r.id === protectedId);
  const newest = Math.floor(sorted[0].at / dayMs);
  const keep = new Set([protectedId]);
  const buckets = new Set<string>();
  let used = first?.bytes ?? 0;
  for (const [i, item] of sorted.entries()) {
    const day = Math.floor(item.at / dayMs);
    const age = newest - day;
    const bucket = age < 10 ? 'd' + day : age < 66 ? 'w' + Math.floor(day / 7) : '';
    if (i >= 12 && (!bucket || buckets.has(bucket))) continue;
    if (bucket) buckets.add(bucket);
    if (
      keep.has(item.id) ||
      keep.size >= 30 ||
      used + (item.bytes ?? 0) > historyLimitBytes
    )
      continue;
    keep.add(item.id);
    used += item.bytes ?? 0;
  }
  return sorted.filter((r) => !keep.has(r.id)).map((r) => r.id);
}
