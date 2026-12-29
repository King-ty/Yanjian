import type { WatchCheck } from '../domain/check-history.ts';
import type { AppFacade } from './app-facade.ts';
import type { AppearanceApi } from './appearance-coordinator.ts';
import type { InboxWatchLabels } from '../platform/types.ts';
import type {
  InboxWatchRepoConfig,
  NotificationPort,
  NotificationStatusData,
} from '../platform/types.ts';
import {
  normalizeTimePoints,
  validTimePoints,
} from '../platform/mobile/notifications.ts';
import { toErrorMessage } from '../utils/error.ts';

export interface NotificationSettings {
  watchEnabled: boolean;
  times: string[];
  includeTitles: boolean;
}

export interface NotificationViewState {
  settings: NotificationSettings;
  permissionEnabled: boolean;
  watchScheduled: boolean;
  reminderMode: string;
  nextTriggerAt: number;
  scheduledCount: number;
  lastCheckAt: number;
  lastFound: number;
  lastCheckSummary: string;
  checks: WatchCheck[];
  lastSuccessAt: number;
  detail: string;
  lastNotice: string;
  error: string;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  watchEnabled: true,
  times: ['09:00', '20:00'],
  includeTitles: false,
};

export const NOTIFY_SETTINGS_KEY = 'yanjian.notify.settings.v3';
const BACKGROUND_UNSUPPORTED_MODE = 'unsupported-background-check';

export interface NotificationApi {
  supportsNotifications: boolean;
  getNotificationState(): NotificationViewState;
  observeNotifications(listener: () => void): () => void;
  refreshNotificationStatus(): Promise<void>;
  requestNotificationPermission(): Promise<boolean>;
  updateNotificationSettings(patch: Partial<NotificationSettings>): Promise<void>;
  runInboxCheckNow(): Promise<void>;
  flushNotifications(): Promise<void>;
}

export type Controller = AppFacade & NotificationApi & AppearanceApi;

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const cloneDefaultSettings = (): NotificationSettings => ({
  ...DEFAULT_NOTIFICATION_SETTINGS,
  times: [...DEFAULT_NOTIFICATION_SETTINGS.times],
});

export function isValidTimePoints(value: unknown): value is string[] {
  return validTimePoints(value);
}

export function normalizeSettings(raw: unknown): NotificationSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return cloneDefaultSettings();
  const r = raw as Record<string, unknown>;
  return {
    watchEnabled: isBool(r.watchEnabled)
      ? r.watchEnabled
      : DEFAULT_NOTIFICATION_SETTINGS.watchEnabled,
    times: validTimePoints(r.times)
      ? normalizeTimePoints(r.times)
      : [...DEFAULT_NOTIFICATION_SETTINGS.times],
    includeTitles: isBool(r.includeTitles)
      ? r.includeTitles
      : DEFAULT_NOTIFICATION_SETTINGS.includeTitles,
  };
}

export function createNotificationCoordinator(deps: {
  port: NotificationPort;
  backgroundChecks?: boolean;
  storage: StorageLike;
  getRepoConfig: () => InboxWatchRepoConfig;
  getLabels?: () => InboxWatchLabels;
  now?: () => number;
}) {
  let settings: NotificationSettings = cloneDefaultSettings();
  try {
    const raw = deps.storage.getItem(NOTIFY_SETTINGS_KEY);
    if (raw) settings = normalizeSettings(JSON.parse(raw));
  } catch {
    settings = cloneDefaultSettings();
  }

  let permissionEnabled = false;
  let watchScheduled = false;
  const foregroundOnly = deps.backgroundChecks === false;
  let reminderMode = foregroundOnly ? BACKGROUND_UNSUPPORTED_MODE : '';
  let nextTriggerAt = 0;
  let scheduledCount = settings.times.length;
  let lastCheckAt = 0;
  let lastFound = 0;
  let lastCheckSummary = '';
  let checks: WatchCheck[] = [];
  let workspaceRevision = 0;
  let boundRevision = 0;
  let lastSuccessAt = 0;
  let detail = '';
  let lastNotice = '';
  let error = '';
  let queue: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();

  const notifyListeners = () => {
    for (const fn of Array.from(listeners)) fn();
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const writeSettings = (next: NotificationSettings): boolean => {
    try {
      deps.storage.setItem(NOTIFY_SETTINGS_KEY, JSON.stringify(next));
      return true;
    } catch (e) {
      error = toErrorMessage(e, '保存通知设置失败');
      return false;
    }
  };

  const applyStatus = (s: NotificationStatusData) => {
    permissionEnabled = s.permissionEnabled;
    watchScheduled = s.watchScheduled;
    reminderMode = s.reminderMode;
    nextTriggerAt = s.nextTriggerAt;
    scheduledCount = s.scheduledCount;
    lastCheckAt = s.lastCheckAt;
    lastFound = s.lastFound;
    lastCheckSummary = s.lastCheckSummary;
    checks = s.checks || [];
    lastSuccessAt = s.lastSuccessAt || 0;
    detail = s.detail || '';
  };

  const summaryNotice = (s: string, found: number): string => {
    switch (s) {
      case 'notified':
        return '本次拉取发现有 ' + found + ' 条新候选，已发出通知';
      case 'foreground-no-notify':
        return '本次拉取发现有 ' + found + ' 条新候选（App 正在前台，未弹通知）';
      case 'no-new':
        return '本次拉取完成：暂无新候选，未发通知';
      case 'baseline':
        return '已建立初始基线，后续到点有新候选才会通知';
      case 'notify-blocked':
        return '发现有 ' + found + ' 条新候选，但未弹出通知（请检查系统通知权限）';
      case 'not-configured':
        return '尚未登录 GitHub 或未配置数据仓库，已跳过本次拉取';
      case 'disabled':
        return '自动拉取未开启，本次为手动触发';
      case 'unsupported':
      case BACKGROUND_UNSUPPORTED_MODE:
        return '当前平台不支持客户端到点定时拉取';
      case 'credential-unavailable':
        return '暂时无法读取凭据（设备可能处于锁屏状态），下次检查重试';
      case 'incomplete':
        return '读取未完成，至少发现 ' + found + ' 条新候选，保留原进度，下次重试';
      case 'unauthorized':
        return '仓库不存在或无权读取';
      case 'limited':
        return '检查受到限流';
      case 'fetch-failed':
        return '拉取远端候选列表失败，下次检查重试';
      default:
        return s ? '检查完成（' + s + '）' : '';
    }
  };

  const pushConfigToNative = (runNow: boolean): Promise<NotificationStatusData> =>
    deps.port.configureWatch({
      enabled: settings.watchEnabled,
      times: settings.times,
      includeTitles: settings.includeTitles,
      ...(runNow ? { runNow: true } : {}),
      repo: deps.getRepoConfig(),
      ...(deps.getLabels ? { labels: deps.getLabels() } : {}),
    });

  const api: NotificationApi = {
    supportsNotifications: true,
    getNotificationState() {
      return {
        settings: { ...settings, times: [...settings.times] },
        permissionEnabled,
        watchScheduled,
        reminderMode,
        nextTriggerAt,
        scheduledCount,
        lastCheckAt,
        lastFound,
        lastCheckSummary,
        lastSuccessAt: boundRevision === workspaceRevision ? lastSuccessAt : 0,
        checks:
          boundRevision !== workspaceRevision ? [] : checks.map((row) => ({ ...row })),
        detail,
        lastNotice,
        error,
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
          if (
            ('watchEnabled' in patch && !isBool(patch.watchEnabled)) ||
            ('includeTitles' in patch && !isBool(patch.includeTitles)) ||
            ('times' in patch && !validTimePoints(patch.times))
          ) {
            throw new Error('非法的推送时间点设置');
          }
          const next: NotificationSettings = {
            watchEnabled:
              'watchEnabled' in patch && patch.watchEnabled !== undefined
                ? patch.watchEnabled
                : settings.watchEnabled,
            times:
              'times' in patch && patch.times !== undefined
                ? normalizeTimePoints(patch.times)
                : settings.times,
            includeTitles:
              'includeTitles' in patch && patch.includeTitles !== undefined
                ? patch.includeTitles
                : settings.includeTitles,
          };
          if (!writeSettings(next)) throw new Error(error || '保存通知设置失败');
          settings = next;
          // Times still drive foreground sync on platforms without a watch scheduler.
          if (!foregroundOnly) applyStatus(await pushConfigToNative(false));
          lastNotice = settings.watchEnabled
            ? reminderMode === BACKGROUND_UNSUPPORTED_MODE
              ? '当前平台不支持到点自动拉取'
              : '已开启到点自动检查（每天 ' +
                settings.times.join('、') +
                ' 拉取一次，有新候选才通知）'
            : '已关闭到点自动检查';
          error = '';
        } catch (e) {
          error = toErrorMessage(e, '更新通知设置失败');
          notifyListeners();
          throw e;
        }
        notifyListeners();
      });
    },
    runInboxCheckNow() {
      return enqueue(async () => {
        try {
          if (foregroundOnly) {
            lastNotice = summaryNotice('unsupported', 0);
            notifyListeners();
            return;
          }
          const st = await pushConfigToNative(true);
          applyStatus(st);
          lastNotice = summaryNotice(st.lastCheckSummary, st.lastFound);
          error = '';
        } catch (e) {
          error = toErrorMessage(e, '立即检查失败');
        }
        notifyListeners();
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
      const persisted = writeSettings(settings);
      const revision = ++workspaceRevision;
      // A preview must never carry over the prior repository's checks.
      checks = [];
      lastSuccessAt = 0;
      lastCheckAt = 0;
      lastFound = 0;
      lastCheckSummary = '';
      lastNotice = '';
      detail = '';
      // The settings screen requests permission status when opened.
      if (foregroundOnly) {
        notifyListeners();
        return Promise.resolve();
      }
      return enqueue(async () => {
        try {
          const st = await pushConfigToNative(false);
          if (revision !== workspaceRevision) return;
          boundRevision = revision;
          applyStatus(st);
          if (persisted) error = '';
        } catch (e) {
          error = toErrorMessage(e, '初始化通知检查配置失败');
        }
        try {
          applyStatus(await deps.port.status());
        } catch {
          // Keep configureWatch error if any.
        }
        notifyListeners();
      });
    },
    dispose() {
      listeners.clear();
    },
  };
}

export function withNoopNotificationApi(
  facade: AppFacade,
): AppFacade & NotificationApi {
  const state: NotificationViewState = {
    settings: {
      watchEnabled: false,
      times: [],
      includeTitles: false,
    },
    permissionEnabled: false,
    watchScheduled: false,
    reminderMode: 'none',
    nextTriggerAt: 0,
    scheduledCount: 0,
    lastCheckAt: 0,
    lastFound: 0,
    lastCheckSummary: '',
    lastSuccessAt: 0,
    checks: [],
    detail: '',
    lastNotice: '',
    error: '',
  };
  const api: NotificationApi = {
    supportsNotifications: false,
    getNotificationState: () => ({
      ...state,
      settings: { ...state.settings, times: [...state.settings.times] },
    }),
    observeNotifications: () => () => {},
    refreshNotificationStatus: async () => {},
    requestNotificationPermission: async () => false,
    updateNotificationSettings: async () => {},
    runInboxCheckNow: async () => {},
    flushNotifications: async () => {},
  };
  return Object.assign(facade, api);
}
