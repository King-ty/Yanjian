import type { AppFacade } from './app-facade.ts';
import type {
  InboxWatchRepoConfig,
  NotificationPort,
  NotificationStatusData,
} from '../platform/types.ts';
import { toErrorMessage } from '../utils/error.ts';

export const NOTIFICATIONS_SUPPORTED_MODES = new Set([
  'jobscheduler',
  'work-scheduler',
]);

export interface NotificationSettings {
  watchEnabled: boolean;
  intervalMinutes: number;
  includeTitles: boolean;
}

export interface NotificationViewState {
  settings: NotificationSettings;
  permissionEnabled: boolean;
  watchScheduled: boolean;
  reminderMode: string;
  intervalMinutes: number;
  lastCheckAt: number;
  lastFound: number;
  lastCheckSummary: string;
  detail: string;
  lastNotice: string;
  error: string;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  watchEnabled: true,
  intervalMinutes: 30,
  includeTitles: false,
};

export const NOTIFY_SETTINGS_KEY = 'yanjian.notify.settings.v2';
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

export type Controller = AppFacade & NotificationApi;

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

export function isValidWatchIntervalMinutes(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 15 && n <= 1440;
}

function normalizeSettings(raw: unknown): NotificationSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return { ...DEFAULT_NOTIFICATION_SETTINGS };
  const r = raw as Record<string, unknown>;
  return {
    watchEnabled: isBool(r.watchEnabled)
      ? r.watchEnabled
      : DEFAULT_NOTIFICATION_SETTINGS.watchEnabled,
    intervalMinutes: isValidWatchIntervalMinutes(r.intervalMinutes)
      ? r.intervalMinutes
      : DEFAULT_NOTIFICATION_SETTINGS.intervalMinutes,
    includeTitles: isBool(r.includeTitles)
      ? r.includeTitles
      : DEFAULT_NOTIFICATION_SETTINGS.includeTitles,
  };
}

export function createNotificationCoordinator(deps: {
  port: NotificationPort;
  storage: StorageLike;
  getRepoConfig: () => InboxWatchRepoConfig;
  now?: () => number;
}) {
  let settings: NotificationSettings = { ...DEFAULT_NOTIFICATION_SETTINGS };
  try {
    const raw = deps.storage.getItem(NOTIFY_SETTINGS_KEY);
    if (raw) settings = normalizeSettings(JSON.parse(raw));
  } catch {
    settings = { ...DEFAULT_NOTIFICATION_SETTINGS };
  }

  let permissionEnabled = false;
  let watchScheduled = false;
  let reminderMode = '';
  let effectiveInterval = settings.intervalMinutes;
  let lastCheckAt = 0;
  let lastFound = 0;
  let lastCheckSummary = '';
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
    if (s.intervalMinutes > 0) effectiveInterval = s.intervalMinutes;
    lastCheckAt = s.lastCheckAt;
    lastFound = s.lastFound;
    lastCheckSummary = s.lastCheckSummary;
    detail = s.detail || '';
  };

  const summaryNotice = (s: string, found: number): string => {
    switch (s) {
      case 'notified':
        return '本次检查发现有 ' + found + ' 条新候选，已发出通知';
      case 'foreground-no-notify':
        return '本次检查发现有 ' + found + ' 条新候选（App 正在前台，未弹通知）';
      case 'no-new':
        return '本次检查完成：暂无新候选';
      case 'baseline':
        return '已建立初始基线，后续新增候选将按规则通知';
      case 'notify-blocked':
        return '发现有 ' + found + ' 条新候选，但未弹出通知（请检查系统通知权限）';
      case 'not-configured':
        return '尚未登录 GitHub 或未配置数据仓库，已跳过本次拉取';
      case 'disabled':
        return '后台定时检查未开启，本次为手动触发';
      case 'unsupported':
      case BACKGROUND_UNSUPPORTED_MODE:
        return '当前平台不支持客户端后台定时拉取';
      case 'credential-unavailable':
        return '暂时无法读取凭据（设备可能处于锁屏状态），下次检查重试';
      case 'fetch-failed':
        return '拉取远端候选列表失败，下次检查重试';
      default:
        return s ? '检查完成（' + s + '）' : '';
    }
  };

  const pushConfigToNative = (runNow: boolean): Promise<NotificationStatusData> =>
    deps.port.configureWatch({
      enabled: settings.watchEnabled,
      intervalMinutes: settings.intervalMinutes,
      includeTitles: settings.includeTitles,
      ...(runNow ? { runNow: true } : {}),
      repo: deps.getRepoConfig(),
    });

  const api: NotificationApi = {
    supportsNotifications: true,
    getNotificationState() {
      return {
        settings: { ...settings },
        permissionEnabled,
        watchScheduled,
        reminderMode,
        intervalMinutes: effectiveInterval,
        lastCheckAt,
        lastFound,
        lastCheckSummary,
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
            ('intervalMinutes' in patch &&
              !isValidWatchIntervalMinutes(patch.intervalMinutes))
          ) {
            throw new Error('非法的通知检查设置');
          }
          const next: NotificationSettings = {
            watchEnabled:
              'watchEnabled' in patch && patch.watchEnabled !== undefined
                ? patch.watchEnabled
                : settings.watchEnabled,
            intervalMinutes:
              'intervalMinutes' in patch && patch.intervalMinutes !== undefined
                ? patch.intervalMinutes
                : settings.intervalMinutes,
            includeTitles:
              'includeTitles' in patch && patch.includeTitles !== undefined
                ? patch.includeTitles
                : settings.includeTitles,
          };
          if (!writeSettings(next)) throw new Error(error || '保存通知设置失败');
          settings = next;
          const st = await pushConfigToNative(false);
          applyStatus(st);
          lastNotice = settings.watchEnabled
            ? reminderMode === BACKGROUND_UNSUPPORTED_MODE
              ? '当前平台不支持后台定时拉取'
              : '已开启后台定时检查（每 ' +
                effectiveInterval +
                ' 分钟一次，有新候选才通知）'
            : '已关闭后台定时检查';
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
      return enqueue(async () => {
        try {
          const st = await pushConfigToNative(false);
          applyStatus(st);
          if (persisted) error = '';
        } catch (e) {
          error = toErrorMessage(e, '初始化通知检查配置失败');
        }
        try {
          applyStatus(await deps.port.status());
        } catch {
          // Status fallback already covered by configureWatch result or error message above.
        }
        notifyListeners();
      });
    },
    dispose() {
      listeners.clear();
    },
  };
}

export function withNoopNotificationApi(facade: AppFacade): Controller {
  const state: NotificationViewState = {
    settings: {
      watchEnabled: false,
      intervalMinutes: DEFAULT_NOTIFICATION_SETTINGS.intervalMinutes,
      includeTitles: false,
    },
    permissionEnabled: false,
    watchScheduled: false,
    reminderMode: 'none',
    intervalMinutes: 0,
    lastCheckAt: 0,
    lastFound: 0,
    lastCheckSummary: '',
    detail: '',
    lastNotice: '',
    error: '',
  };
  const api: NotificationApi = {
    supportsNotifications: false,
    getNotificationState: () => ({ ...state, settings: { ...state.settings } }),
    observeNotifications: () => () => {},
    refreshNotificationStatus: async () => {},
    requestNotificationPermission: async () => false,
    updateNotificationSettings: async () => {},
    runInboxCheckNow: async () => {},
    flushNotifications: async () => {},
  };
  return Object.assign(facade, api);
}
