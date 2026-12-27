import type {
  InboxWatchRepoConfig,
  NotificationPort,
  NotificationStatusData,
} from '../types.ts';
import { MobileBridgeError, type BridgeCallFn } from './bridge.ts';

const plainObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const VALID_TARGET_RE = /^#[A-Za-z0-9/_-]{1,60}$/;
const VALID_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const VALID_REPO_RE = /^[^\s/]+\/[^\s/]+$/;

export function validNotificationTarget(target: string): boolean {
  return VALID_TARGET_RE.test(target);
}

export function validWatchInterval(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= 15 && minutes <= 1440;
}

export function validInboxWatchRepo(repo: InboxWatchRepoConfig): boolean {
  if (!plainObj(repo) || typeof repo.ownerRepo !== 'string') return false;
  if (repo.ownerRepo !== '' && !VALID_REPO_RE.test(repo.ownerRepo)) return false;
  if (
    typeof repo.branch !== 'string' ||
    !repo.branch ||
    repo.branch.length > 100 ||
    /[\r\n]/.test(repo.branch)
  ) {
    return false;
  }
  if (
    repo.expectedRepoId !== undefined &&
    (!Number.isSafeInteger(repo.expectedRepoId) || repo.expectedRepoId <= 0)
  ) {
    return false;
  }
  return true;
}

function statusFromRaw(raw: unknown): NotificationStatusData {
  if (
    !plainObj(raw) ||
    typeof raw.permissionEnabled !== 'boolean' ||
    typeof raw.watchScheduled !== 'boolean' ||
    typeof raw.reminderMode !== 'string' ||
    !raw.reminderMode ||
    !Number.isInteger(raw.intervalMinutes) ||
    (raw.intervalMinutes as number) < 0 ||
    typeof raw.lastCheckAt !== 'number' ||
    !Number.isFinite(raw.lastCheckAt) ||
    !Number.isInteger(raw.lastFound) ||
    typeof raw.lastCheckSummary !== 'string'
  ) {
    throw new MobileBridgeError(
      'invalid_response',
      'Malformed notification watch status response',
    );
  }
  return {
    permissionEnabled: raw.permissionEnabled,
    watchScheduled: raw.watchScheduled,
    reminderMode: raw.reminderMode,
    intervalMinutes: raw.intervalMinutes as number,
    lastCheckAt: raw.lastCheckAt as number,
    lastFound: raw.lastFound as number,
    lastCheckSummary: raw.lastCheckSummary,
    ...(typeof raw.detail === 'string' && raw.detail ? { detail: raw.detail } : {}),
  };
}

export function createMobileNotificationPort(
  bridgeCall: BridgeCallFn,
): NotificationPort {
  return {
    async status() {
      const raw = await bridgeCall('notifications.status', {}, { timeoutMs: 15_000 });
      return statusFromRaw(raw);
    },
    async requestPermission() {
      const raw = await bridgeCall(
        'notifications.requestPermission',
        {},
        { timeoutMs: 120_000 },
      );
      if (!plainObj(raw) || typeof raw.permissionEnabled !== 'boolean') {
        throw new MobileBridgeError(
          'invalid_response',
          'Malformed notifications.requestPermission response',
        );
      }
      return { permissionEnabled: raw.permissionEnabled };
    },
    async postLocal(opts) {
      if (!VALID_ID_RE.test(opts.notifId)) {
        throw new MobileBridgeError('invalid_args', 'Invalid notification notifId');
      }
      const title = typeof opts.title === 'string' ? opts.title.trim() : '';
      if (
        !title ||
        title.length > 80 ||
        typeof opts.body !== 'string' ||
        opts.body.length > 240 ||
        !validNotificationTarget(opts.target)
      ) {
        throw new MobileBridgeError(
          'invalid_args',
          'Invalid notification title, body or target hash',
        );
      }
      const raw = await bridgeCall(
        'notifications.postLocal',
        { notifId: opts.notifId, title, body: opts.body, target: opts.target },
        { timeoutMs: 15_000 },
      );
      if (!plainObj(raw) || typeof raw.posted !== 'boolean') {
        throw new MobileBridgeError(
          'invalid_response',
          'Malformed notifications.postLocal response',
        );
      }
      return { posted: raw.posted };
    },
    async configureWatch(opts) {
      if (
        !opts ||
        typeof opts.enabled !== 'boolean' ||
        !validWatchInterval(opts.intervalMinutes) ||
        typeof opts.includeTitles !== 'boolean' ||
        !validInboxWatchRepo(opts.repo)
      ) {
        throw new MobileBridgeError('invalid_args', 'Invalid inbox watch config');
      }
      const runNow = opts.runNow === true;
      const repo: Record<string, unknown> = {
        ownerRepo: opts.repo.ownerRepo,
        branch: opts.repo.branch,
      };
      if (opts.repo.expectedRepoId !== undefined)
        repo.expectedRepoId = opts.repo.expectedRepoId;
      const raw = await bridgeCall(
        'notifications.configureWatch',
        {
          enabled: opts.enabled,
          intervalMinutes: opts.intervalMinutes,
          includeTitles: opts.includeTitles,
          runNow,
          repo,
        },
        { timeoutMs: runNow ? 35_000 : 15_000 },
      );
      return statusFromRaw(raw);
    },
  };
}
