import type {
  NotificationPort,
  NotificationSetDailyResult,
  NotificationStatusData,
} from '../types.ts';
import { MobileBridgeError, type BridgeCallFn } from './bridge.ts';

const plainObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const VALID_TARGET_RE = /^#[A-Za-z0-9/_-]{1,60}$/;
const VALID_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export function validNotificationTarget(target: string): boolean {
  return VALID_TARGET_RE.test(target);
}

export function validDailyTime(hour: number, minute: number): boolean {
  return (
    Number.isInteger(hour) &&
    hour >= 0 &&
    hour <= 23 &&
    Number.isInteger(minute) &&
    minute >= 0 &&
    minute <= 59
  );
}

function statusFromRaw(raw: unknown): NotificationStatusData {
  if (
    !plainObj(raw) ||
    typeof raw.permissionEnabled !== 'boolean' ||
    typeof raw.scheduledDaily !== 'boolean' ||
    typeof raw.reminderMode !== 'string' ||
    !raw.reminderMode
  ) {
    throw new MobileBridgeError(
      'invalid_response',
      'Malformed notifications.status response',
    );
  }
  return {
    permissionEnabled: raw.permissionEnabled,
    scheduledDaily: raw.scheduledDaily,
    reminderMode: raw.reminderMode,
    ...(typeof raw.detail === 'string' && raw.detail ? { detail: raw.detail } : {}),
  };
}

function setDailyFromRaw(raw: unknown): NotificationSetDailyResult {
  if (
    !plainObj(raw) ||
    typeof raw.scheduled !== 'boolean' ||
    typeof raw.reminderMode !== 'string' ||
    !raw.reminderMode
  ) {
    throw new MobileBridgeError(
      'invalid_response',
      'Malformed notifications.setDailyReminder response',
    );
  }
  return {
    scheduled: raw.scheduled,
    reminderMode: raw.reminderMode,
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
    async setDailyReminder(opts) {
      if (
        typeof opts.enabled !== 'boolean' ||
        !validDailyTime(opts.hour, opts.minute)
      ) {
        throw new MobileBridgeError('invalid_args', 'Invalid daily reminder time');
      }
      const raw = await bridgeCall(
        'notifications.setDailyReminder',
        { enabled: opts.enabled, hour: opts.hour, minute: opts.minute },
        { timeoutMs: 20_000 },
      );
      return setDailyFromRaw(raw);
    },
  };
}
