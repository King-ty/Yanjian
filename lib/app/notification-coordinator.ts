import type { NotificationPort } from '../platform/types.ts';
import type { StorageLike } from './types.ts';
import { toErrorMessage } from '../utils/error.ts';
import type { AppFacade } from './app-facade.ts';

export const NOTIFY_SETTINGS_KEY = 'yanjian.notify.settings.v1';
export const NOTIFY_BASELINE_KEY = 'yanjian.notify.baseline.v1';

export interface NotificationSettings {
  newCandidatesEnabled: boolean;
  dailyEnabled: boolean;
  hour: number;
  minute: number;
  includeTitles: boolean;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  newCandidatesEnabled: true,
  dailyEnabled: false,
  hour: 9,
  minute: 0,
  includeTitles: false,
};

export interface NotificationViewState {
  settings: NotificationSettings;
  permissionEnabled: boolean;
  scheduledDaily: boolean;
  reminderMode: string;
  detail: string;
  lastNotice: string;
  error: string;
  pending: number;
}

export interface PendingUiSnapshot {
  ready: boolean;
  syncing: boolean;
  pending: number;
  titles: string[];
}

export interface NotificationApi {
  supportsNotifications: boolean;
  getNotificationState(): NotificationViewState;
  observeNotifications(listener: () => void): () => void;
  refreshNotificationStatus(): Promise<void>;
  requestNotificationPermission(): Promise<boolean>;
  updateNotificationSettings(patch: Partial<NotificationSettings>): Promise<void>;
  flushNotifications(): Promise<void>;
}

export type Controller = AppFacade & NotificationApi;

interface BaselineState {
  pending: number;
  lastNotifyAt: number;
}

const plainObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const isIntIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

export function validateNotificationTimePatch(
  patch: Partial<NotificationSettings>,
): void {
  if ('hour' in patch && !isIntIn(patch.hour, 0, 23)) {
    throw new Error('提醒小时必须是 0–23 的整数');
  }
  if ('minute' in patch && !isIntIn(patch.minute, 0, 59)) {
    throw new Error('提醒分钟必须是 0–59 的整数');
  }
}

export function normalizeNotificationSettings(raw: unknown): NotificationSettings {
  const r = plainObj(raw) ? raw : {};
  return {
    newCandidatesEnabled:
      typeof r.newCandidatesEnabled === 'boolean'
        ? r.newCandidatesEnabled
        : DEFAULT_NOTIFICATION_SETTINGS.newCandidatesEnabled,
    dailyEnabled:
      typeof r.dailyEnabled === 'boolean'
        ? r.dailyEnabled
        : DEFAULT_NOTIFICATION_SETTINGS.dailyEnabled,
    hour: isIntIn(r.hour, 0, 23) ? r.hour : DEFAULT_NOTIFICATION_SETTINGS.hour,
    minute: isIntIn(r.minute, 0, 59) ? r.minute : DEFAULT_NOTIFICATION_SETTINGS.minute,
    includeTitles:
      typeof r.includeTitles === 'boolean'
        ? r.includeTitles
        : DEFAULT_NOTIFICATION_SETTINGS.includeTitles,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function buildNewCandidatesBody(
  includeTitles: boolean,
  titles: string[],
  delta: number,
  totalPending: number,
): string {
  if (includeTitles && titles.length > 0) {
    return (
      '新增 ' +
      delta +
      ' 条：' +
      titles.slice(0, 2).join('、') +
      (titles.length > 2 ? ' 等' : '')
    );
  }
  return '有 ' + delta + ' 条新候选待过目（当前共 ' + totalPending + ' 条待审）';
}

export function createNotificationCoordinator(deps: {
  port: NotificationPort;
  storage: StorageLike;
  now: () => number;
  getUiSnapshot: () => PendingUiSnapshot;
  subscribeUi: (cb: () => void) => () => void;
  cooldownMs?: number;
}) {
  const cooldownMs = deps.cooldownMs ?? 60_000;
  let settings: NotificationSettings = { ...DEFAULT_NOTIFICATION_SETTINGS };
  try {
    const raw = deps.storage.getItem(NOTIFY_SETTINGS_KEY);
    if (raw) settings = normalizeNotificationSettings(JSON.parse(raw));
  } catch {
    settings = { ...DEFAULT_NOTIFICATION_SETTINGS };
  }

  let permissionEnabled = false;
  let scheduledDaily = false;
  let reminderMode = '';
  let detail = '';
  let error = '';
  let lastNotice = '';
  let initialized = false;
  let prevSyncing = false;
  let unsub: (() => void) | null = null;
  let queue: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();

  const notifyListeners = () => {
    for (const fn of Array.from(listeners)) fn();
  };

  const writeJson = (key: string, value: unknown): boolean => {
    try {
      deps.storage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      error = toErrorMessage(e, '保存通知设置失败');
      return false;
    }
  };

  const readBaseline = (fallbackPending: number): BaselineState => {
    try {
      const raw = deps.storage.getItem(NOTIFY_BASELINE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (
          plainObj(parsed) &&
          isIntIn(parsed.pending, 0, 1000000) &&
          typeof parsed.lastNotifyAt === 'number'
        ) {
          return { pending: parsed.pending, lastNotifyAt: parsed.lastNotifyAt };
        }
      }
    } catch {
      return { pending: fallbackPending, lastNotifyAt: 0 };
    }
    return { pending: fallbackPending, lastNotifyAt: 0 };
  };

  const applyStatus = (st: {
    permissionEnabled: boolean;
    scheduledDaily: boolean;
    reminderMode: string;
    detail?: string;
  }) => {
    permissionEnabled = st.permissionEnabled;
    scheduledDaily = st.scheduledDaily;
    reminderMode = st.reminderMode;
    detail = st.detail || '';
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const safeSnapshotTask = (snap: PendingUiSnapshot): Promise<void> =>
    enqueue(async () => {
      try {
        if (!initialized) {
          if (!snap.ready) return;
          initialized = true;
          prevSyncing = snap.syncing;
          const base = readBaseline(snap.pending);
          writeJson(NOTIFY_BASELINE_KEY, {
            pending: snap.pending,
            lastNotifyAt: base.lastNotifyAt,
          });
          notifyListeners();
          return;
        }
        const syncJustFinished = prevSyncing && !snap.syncing;
        prevSyncing = snap.syncing;
        if (!syncJustFinished) return;

        const base = readBaseline(snap.pending);
        const delta = snap.pending - base.pending;
        if (
          delta <= 0 ||
          !settings.newCandidatesEnabled ||
          deps.now() - base.lastNotifyAt < cooldownMs
        ) {
          writeJson(NOTIFY_BASELINE_KEY, {
            pending: snap.pending,
            lastNotifyAt: base.lastNotifyAt,
          });
          return;
        }

        const st = await deps.port.status();
        applyStatus(st);
        if (!st.permissionEnabled) {
          lastNotice = '有 ' + delta + ' 条新候选，但未发通知（系统通知权限未开启）';
          writeJson(NOTIFY_BASELINE_KEY, {
            pending: snap.pending,
            lastNotifyAt: base.lastNotifyAt,
          });
          notifyListeners();
          return;
        }
        const body = buildNewCandidatesBody(
          settings.includeTitles,
          snap.titles,
          delta,
          snap.pending,
        );
        const res = await deps.port.postLocal({
          notifId: 'new-candidates',
          title: '研笺收件箱有新候选',
          body,
          target: '#inbox',
        });
        const nextNotifyAt = res.posted ? deps.now() : base.lastNotifyAt;
        lastNotice = res.posted
          ? '已发送新候选提醒（+' + delta + '）'
          : '系统未显示通知（请检查系统通知权限）';
        error = '';
        writeJson(NOTIFY_BASELINE_KEY, {
          pending: snap.pending,
          lastNotifyAt: nextNotifyAt,
        });
        notifyListeners();
      } catch (e) {
        error = toErrorMessage(e, '新候选提醒处理失败');
        notifyListeners();
      }
    });

  const api: NotificationApi = {
    supportsNotifications: true,
    getNotificationState() {
      return {
        settings: { ...settings },
        permissionEnabled,
        scheduledDaily,
        reminderMode,
        detail,
        lastNotice,
        error,
        pending: deps.getUiSnapshot().pending,
      };
    },
    observeNotifications(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refreshNotificationStatus() {
      return enqueue(async () => {
        try {
          applyStatus(await deps.port.status());
          error = '';
        } catch (e) {
          error = toErrorMessage(e, '读取通知状态失败');
        }
        notifyListeners();
      });
    },
    requestNotificationPermission() {
      return enqueue(async () => {
        try {
          const r = await deps.port.requestPermission();
          permissionEnabled = r.permissionEnabled;
          lastNotice = permissionEnabled ? '系统通知权限已开启' : '系统通知权限未开启';
          error = '';
        } catch (e) {
          error = toErrorMessage(e, '请求通知权限失败');
        }
        notifyListeners();
        return permissionEnabled;
      });
    },
    updateNotificationSettings(patch) {
      return enqueue(async () => {
        try {
          validateNotificationTimePatch(patch);
          const next: NotificationSettings = {
            newCandidatesEnabled:
              'newCandidatesEnabled' in patch &&
              typeof patch.newCandidatesEnabled === 'boolean'
                ? patch.newCandidatesEnabled
                : settings.newCandidatesEnabled,
            dailyEnabled:
              'dailyEnabled' in patch && typeof patch.dailyEnabled === 'boolean'
                ? patch.dailyEnabled
                : settings.dailyEnabled,
            hour:
              'hour' in patch && patch.hour !== undefined ? patch.hour : settings.hour,
            minute:
              'minute' in patch && patch.minute !== undefined
                ? patch.minute
                : settings.minute,
            includeTitles:
              'includeTitles' in patch && typeof patch.includeTitles === 'boolean'
                ? patch.includeTitles
                : settings.includeTitles,
          };
          const dailyChanged =
            next.dailyEnabled !== settings.dailyEnabled ||
            next.hour !== settings.hour ||
            next.minute !== settings.minute;
          if (!writeJson(NOTIFY_SETTINGS_KEY, next)) {
            throw new Error(error || '保存通知设置失败');
          }
          settings = next;
          if (dailyChanged) {
            const r = await deps.port.setDailyReminder({
              enabled: next.dailyEnabled,
              hour: next.hour,
              minute: next.minute,
            });
            scheduledDaily = r.scheduled;
            reminderMode = r.reminderMode;
            detail = r.detail || '';
            lastNotice = next.dailyEnabled
              ? r.scheduled
                ? '已开启每天 ' +
                  pad2(next.hour) +
                  ':' +
                  pad2(next.minute) +
                  ' 本地提醒'
                : '定时提醒未能排上' + (detail ? '（' + detail + '）' : '')
              : '已关闭每日定时提醒';
          }
          error = '';
          notifyListeners();
        } catch (e) {
          error = toErrorMessage(e, '更新通知设置失败');
          notifyListeners();
          throw e;
        }
      });
    },
    flushNotifications() {
      return queue.then(
        () => undefined,
        () => undefined,
      );
    },
  };

  return {
    api,
    start() {
      if (unsub) return;
      unsub = deps.subscribeUi(() => {
        void safeSnapshotTask(deps.getUiSnapshot());
      });
      void api.refreshNotificationStatus();
    },
    dispose() {
      if (unsub) {
        unsub();
        unsub = null;
      }
      listeners.clear();
    },
  };
}

export function withNoopNotificationApi(facade: AppFacade): Controller {
  const state: NotificationViewState = {
    settings: { ...DEFAULT_NOTIFICATION_SETTINGS, newCandidatesEnabled: false },
    permissionEnabled: false,
    scheduledDaily: false,
    reminderMode: 'none',
    detail: '',
    lastNotice: '',
    error: '',
    pending: 0,
  };
  const api: NotificationApi = {
    supportsNotifications: false,
    getNotificationState: () => ({ ...state, settings: { ...state.settings } }),
    observeNotifications: () => () => {},
    refreshNotificationStatus: async () => {},
    requestNotificationPermission: async () => false,
    updateNotificationSettings: async () => {},
    flushNotifications: async () => {},
  };
  return Object.assign(facade, api);
}
