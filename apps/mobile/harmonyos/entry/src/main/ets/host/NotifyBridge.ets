import { notificationManager } from '@kit.NotificationKit';
import { reminderAgentManager } from '@kit.BackgroundTasksKit';
import { common, wantAgent, Want } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { BridgeArgs } from './MobileHost';

export interface NotifyStatusResult {
  permissionEnabled: boolean;
  scheduledDaily: boolean;
  reminderMode: string;
  detail: string;
}

export interface NotifyPermissionResult {
  permissionEnabled: boolean;
}

export interface NotifyPostResult {
  posted: boolean;
}

export interface NotifyDailyResult {
  scheduled: boolean;
  reminderMode: string;
  detail: string;
}

const PREF_NAME: string = 'yanjian_notify_prefs';
const DAILY_NOTIF_ID: number = 62001;

export class NotifyBridge {
  private static fallbackTimerId: number = -1;
  private static fallbackContext: common.Context | null = null;

  static clearFallbackTimer(): void {
    if (NotifyBridge.fallbackTimerId !== -1) {
      clearTimeout(NotifyBridge.fallbackTimerId);
      NotifyBridge.fallbackTimerId = -1;
    }
  }

  static scheduleFallbackTimer(context: common.Context, hour: number, minute: number): void {
    NotifyBridge.clearFallbackTimer();
    NotifyBridge.fallbackContext = context;
    const next = new Date();
    next.setHours(hour, minute, 0, 0);
    let targetMs = next.getTime();
    if (targetMs <= Date.now()) targetMs += 24 * 60 * 60 * 1000;
    const delayMs = targetMs - Date.now();
    NotifyBridge.fallbackTimerId = setTimeout(() => {
      NotifyBridge.fallbackTimerId = -1;
      void NotifyBridge.onFallbackFire();
    }, delayMs);
  }

  private static async onFallbackFire(): Promise<void> {
    const ctx = NotifyBridge.fallbackContext;
    if (!ctx) return;
    const prefs = NotifyBridge.prefs(ctx);
    const enabled = prefs.getSync('dailyEnabled', false) === true;
    if (!enabled) return;
    const hour = Number(prefs.getSync('dailyHour', 9));
    const minute = Number(prefs.getSync('dailyMinute', 0));
    const posted = await NotifyBridge.publishBasic(ctx, DAILY_NOTIF_ID, '研笺每日提醒', '打开研笺快速过目新候选', '#inbox');
    hilog.info(0, 'YanjianNotify', 'fallbackTimer fired posted=%{public}s', String(posted));
    if (prefs.getSync('dailyEnabled', false) === true) {
      NotifyBridge.scheduleFallbackTimer(ctx, hour, minute);
    }
  }

  static rearmFallbackIfNeeded(context: common.Context): void {
    if (NotifyBridge.fallbackTimerId !== -1) return;
    const prefs = NotifyBridge.prefs(context);
    if (prefs.getSync('dailyEnabled', false) !== true) return;
    if (Number(prefs.getSync('dailyReminderId', 0)) > 0) return;
    const hour = Number(prefs.getSync('dailyHour', 9));
    const minute = Number(prefs.getSync('dailyMinute', 0));
    NotifyBridge.scheduleFallbackTimer(context, hour, minute);
    hilog.info(0, 'YanjianNotify', 'fallbackTimer rearmed hour=%{public}s minute=%{public}s', String(hour), String(minute));
  }

  private static prefs(context: common.Context): preferences.Preferences {
    return preferences.getPreferencesSync(context, { name: PREF_NAME });
  }

  private static errCode(err: Object): string {
    const e = err as BusinessError;
    if (e && e.code !== undefined) return String(e.code);
    return 'unknown';
  }

  private static validPost(id: string, title: string, body: string, target: string): boolean {
    return /^[A-Za-z0-9._-]{1,64}$/.test(id) && title.trim().length > 0 && title.length <= 80 && body.length <= 240 && /^#[A-Za-z0-9/_-]{1,60}$/.test(target);
  }

  private static numericId(key: string): number {
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 900000;
    return 100000 + h;
  }

  private static async buildAgent(target: string, requestCode: number): Promise<Object> {
    const w: Want = {
      bundleName: 'app.yanjian.mobile',
      abilityName: 'EntryAbility',
      parameters: { targetHash: target }
    };
    return wantAgent.getWantAgent({
      wants: [w],
      operationType: wantAgent.OperationType.START_ABILITY,
      requestCode,
      actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
    });
  }

  static async status(context: common.Context): Promise<NotifyStatusResult> {
    const enabled = await notificationManager.isNotificationEnabled();
    const prefs = NotifyBridge.prefs(context);
    NotifyBridge.rearmFallbackIfNeeded(context);
    const savedId = Number(prefs.getSync('dailyReminderId', 0));
    let scheduled = savedId > 0;
    let mode = 'agent-reminder';
    let detail = '';
    try {
      const list = await reminderAgentManager.getAllValidReminders();
      scheduled = savedId > 0 && list.some((info: reminderAgentManager.ReminderInfo) => info.reminderId === savedId);
    } catch (err) {
      mode = 'agent-unavailable';
      detail = NotifyBridge.errCode(err);
    }
    if (!scheduled && prefs.getSync('dailyEnabled', false) === true && NotifyBridge.fallbackTimerId !== -1) {
      scheduled = true;
      mode = 'app-timer-fallback';
      detail = detail || 'agent reminder quota unavailable; fallback timer active while app process alive';
    }
    hilog.info(0, 'YanjianNotify', 'status perm=%{public}s scheduled=%{public}s mode=%{public}s detail=%{public}s', String(enabled), String(scheduled), mode, detail);
    return { permissionEnabled: enabled, scheduledDaily: scheduled, reminderMode: mode, detail } as NotifyStatusResult;
  }

  static async requestPermission(context: common.UIAbilityContext): Promise<NotifyPermissionResult> {
    try {
      await notificationManager.requestEnableNotification(context);
    } catch (_) {}
    const enabled = await notificationManager.isNotificationEnabled();
    return { permissionEnabled: enabled } as NotifyPermissionResult;
  }

  static async postLocal(context: common.Context, args: BridgeArgs): Promise<NotifyPostResult> {
    const id = args.notifId ? args.notifId : '';
    const title = args.title ? args.title.trim() : '';
    const body = args.body !== undefined ? args.body : '';
    const target = args.target ? args.target : '';
    if (!NotifyBridge.validPost(id, title, body, target)) throw new Error('invalid_args');
    const posted = await NotifyBridge.publishBasic(context, NotifyBridge.numericId(id), title, body, target);
    if (posted) hilog.info(0, 'YanjianNotify', 'postLocal ok key=%{public}s', id);
    return { posted } as NotifyPostResult;
  }

  private static async publishBasic(context: common.Context, notifNumId: number, title: string, body: string, target: string): Promise<boolean> {
    const enabled = await notificationManager.isNotificationEnabled();
    if (!enabled) return false;
    try {
      const agent = await NotifyBridge.buildAgent(target, notifNumId % 10000);
      const req: notificationManager.NotificationRequest = {
        id: notifNumId,
        notificationSlotType: notificationManager.SlotType.SERVICE_INFORMATION,
        content: {
          notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
          normal: { title, text: body }
        },
        wantAgent: agent
      };
      await notificationManager.publish(req);
      return true;
    } catch (err) {
      hilog.info(0, 'YanjianNotify', 'publishBasic failed code=%{public}s', NotifyBridge.errCode(err));
      return false;
    }
  }

  static async setDailyReminder(context: common.UIAbilityContext, args: BridgeArgs): Promise<NotifyDailyResult> {
    const hour = args.hour !== undefined ? args.hour : -1;
    const minute = args.minute !== undefined ? args.minute : -1;
    if (args.enabled === undefined || !Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
      throw new Error('invalid_args');
    }
    const enabled: boolean = args.enabled === true;
    const prefs = NotifyBridge.prefs(context);
    const oldId = Number(prefs.getSync('dailyReminderId', 0));
    if (oldId > 0) {
      try {
        await reminderAgentManager.cancelReminder(oldId);
      } catch (_) {}
    }
    prefs.deleteSync('dailyReminderId');
    prefs.putSync('dailyEnabled', enabled);
    prefs.putSync('dailyHour', hour);
    prefs.putSync('dailyMinute', minute);
    prefs.flush();
    if (!enabled) {
      NotifyBridge.clearFallbackTimer();
      return { scheduled: false, reminderMode: 'agent-reminder', detail: '' } as NotifyDailyResult;
    }
    try {
      const req: reminderAgentManager.ReminderRequestAlarm = {
        reminderType: reminderAgentManager.ReminderType.REMINDER_TYPE_ALARM,
        hour,
        minute,
        daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
        title: '研笺每日提醒',
        content: '打开研笺快速过目新候选',
        notificationId: DAILY_NOTIF_ID,
        slotType: notificationManager.SlotType.SERVICE_INFORMATION,
        actionButton: [{ title: '关闭', type: reminderAgentManager.ActionButtonType.ACTION_BUTTON_TYPE_CLOSE }],
        wantAgent: { pkgName: 'app.yanjian.mobile', abilityName: 'EntryAbility', parameters: { targetHash: '#inbox' } },
        tapDismissed: true,
        ringDuration: 0
      };
      const rid = await reminderAgentManager.publishReminder(req);
      if (!Number.isInteger(rid) || rid < 0) throw new Error('notification.unconfirmed');
      NotifyBridge.clearFallbackTimer();
      prefs.putSync('dailyReminderId', rid);
      prefs.flush();
      const list = await reminderAgentManager.getAllValidReminders();
      const found = list.some((info: reminderAgentManager.ReminderInfo) => info.reminderId === rid && info.reminderReq.notificationId === DAILY_NOTIF_ID);
      if (!found) throw new Error('notification.unconfirmed');
      hilog.info(0, 'YanjianNotify', 'daily set ok found=%{public}s rid=%{public}s verifiedByGetAll=1', String(found), String(rid));
      return { scheduled: true, reminderMode: 'agent-reminder', detail: '' } as NotifyDailyResult;
    } catch (err) {
      const code = NotifyBridge.errCode(err);
      hilog.info(0, 'YanjianNotify', 'daily set failed code=%{public}s mode=agent-unavailable', code);
      NotifyBridge.scheduleFallbackTimer(context, hour, minute);
      const active = NotifyBridge.fallbackTimerId !== -1;
      hilog.info(0, 'YanjianNotify', 'fallbackTimer armed=%{public}s hour=%{public}s minute=%{public}s', String(active), String(hour), String(minute));
      return { scheduled: active, reminderMode: 'app-timer-fallback', detail: code } as NotifyDailyResult;
    }
  }
}
