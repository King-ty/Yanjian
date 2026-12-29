import { type Clock, realClock } from '../sync/auto-sync.ts';
import type { StorageLike } from './types.ts';
import {
  NOTIFY_SETTINGS_KEY,
  normalizeSettings,
  isValidTimePoints,
} from './notification-coordinator.ts';

export type SyncSchedule = {
  minutes: number;
  checkRemote: boolean;
  daily: boolean;
  times: string[];
};
const KEY = 'yanjian.sync.schedule.v1';
export const validInterval = (value: unknown): value is number =>
  typeof value === 'number' &&
  value >= 1 &&
  Number.isSafeInteger(value) &&
  Number.isSafeInteger(value * 60000);
function read(storage: StorageLike, key: string) {
  try {
    return JSON.parse(storage.getItem(key) || '{}') ?? {};
  } catch {
    return {};
  }
}

export function getSyncSchedule(storage: StorageLike): SyncSchedule {
  const v = read(storage, KEY);
  return {
    minutes: validInterval(v.minutes) ? v.minutes : 10,
    checkRemote: v.checkRemote === true,
    daily: v.daily !== false,
    times: normalizeSettings(read(storage, NOTIFY_SETTINGS_KEY)).times,
  };
}

// The native reminder coordinator and scheduled sync share one local timetable.
// Only Web edits times here. Mobile sends changes through its notification port.
export function saveSyncSchedule(storage: StorageLike, patch: Partial<SyncSchedule>) {
  const { minutes, checkRemote, daily, times } = {
    ...getSyncSchedule(storage),
    ...patch,
  };
  if (
    !validInterval(minutes) ||
    typeof checkRemote !== 'boolean' ||
    typeof daily !== 'boolean' ||
    !isValidTimePoints(times)
  )
    throw new Error('时间设置保存失败');
  if (patch.times) {
    const prior = normalizeSettings(read(storage, NOTIFY_SETTINGS_KEY));
    storage.setItem(
      NOTIFY_SETTINGS_KEY,
      JSON.stringify(normalizeSettings({ ...prior, times })),
    );
  }
  if (Object.keys(patch).some((key) => key !== 'times'))
    storage.setItem(KEY, JSON.stringify({ minutes, checkRemote, daily }));
}

export function scheduleActions(
  storage: StorageLike,
  onTimeChange: () => void,
  refresh: () => void,
) {
  return {
    getSyncSchedule: () => getSyncSchedule(storage),
    setSyncSchedule(patch: Partial<SyncSchedule>) {
      saveSyncSchedule(storage, patch);
      onTimeChange();
      refresh();
    },
    onTimeChange,
  };
}

function nextTime(now: number, times: string[]) {
  let next = Infinity;
  for (const time of times) {
    const [h, m] = time.split(':').map(Number);
    const date = new Date(now);
    date.setHours(h, m, 0, 0);
    if (date.getTime() <= now) date.setDate(date.getDate() + 1);
    next = Math.min(next, date.getTime());
  }
  return next;
}

// There is only one timer per visible workspace. Opening and returning already
// check both sides, so they also cover all slots missed while suspended.
export function createSyncSchedule(deps: {
  settings: () => SyncSchedule;
  dirty: () => boolean;
  trigger: () => void;
  onTick?: () => void;
  clock?: Clock;
}) {
  const clock = deps.clock ?? realClock;
  let timer: unknown = null,
    period = Infinity,
    daily = Infinity,
    zone = 0;
  let active = false;
  function cancel() {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    active = false;
  }
  function arm(now: number) {
    // Re-evaluate wall time after a change of time zone or DST.
    timer = clock.setTimeout(
      wake,
      Math.max(1, Math.min(60000, period - now, daily - now)),
    );
  }
  function wake() {
    if (!active) return;
    const now = clock.now();
    const options = deps.settings();
    const offset = new Date(now).getTimezoneOffset();
    const changed = zone !== offset;
    // Compare the old and new local wall clocks. A westward move alone
    // should not start a transfer. An eastward jump can cross several slots.
    const timed = now + (zone - offset) * 60000 >= daily;
    const interval = now >= period;
    if (timed || changed) {
      zone = offset;
      daily = options.daily ? nextTime(now, options.times) : Infinity;
    }
    if (interval) period = now + options.minutes * 60000;
    arm(now);
    if ((options.daily && timed) || (interval && (options.checkRemote || deps.dirty())))
      deps.trigger();
    else if (interval || changed) deps.onTick?.();
  }
  function reset() {
    cancel();
    active = true;
    const now = clock.now();
    const options = deps.settings();
    zone = new Date(now).getTimezoneOffset();
    daily = options.daily ? nextTime(now, options.times) : Infinity;
    period = now + options.minutes * 60000;
    arm(now);
  }
  return { reset, cancel, next: () => (active ? Math.min(period, daily) : null) };
}
