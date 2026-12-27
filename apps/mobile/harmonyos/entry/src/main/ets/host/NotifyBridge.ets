import { notificationManager } from '@kit.NotificationKit';
import { workScheduler } from '@kit.BackgroundTasksKit';
import { common, wantAgent, Want } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { runInboxWatchOnce } from './InboxWatchRunner';
import type { BridgeArgs } from './MobileHost';

export interface NotifyStatusResult {
  permissionEnabled: boolean;
  watchScheduled: boolean;
  reminderMode: string;
  intervalMinutes: number;
  lastCheckAt: number;
  lastFound: number;
  lastCheckSummary: string;
  detail: string;
}

export interface NotifyPermissionResult {
  permissionEnabled: boolean;
}

export interface NotifyPostResult {
  posted: boolean;
}

export interface RepoConfigArgs {
  ownerRepo?: string;
  branch?: string;
  expectedRepoId?: number;
}

const PREF_NAME: string = 'yanjian_notify_prefs';
const WATCH_WORK_ID: number = 6201;
const MIN_WORK_CYCLE_MS: number = 120 * 60 * 1000;

function prefsOf(context: common.Context): preferences.Preferences {
  return preferences.getPreferencesSync(context, { name: PREF_NAME });
}

function errCode(err: Object): string {
  const e = err as BusinessError;
  if (e && e.code !== undefined) return String(e.code);
  return 'unknown';
}

async function findWork(): Promise<workScheduler.WorkInfo | null> {
  try {
    const list = await workScheduler.obtainAllWorks();
    for (const w of list) {
      if (w.workId === WATCH_WORK_ID) return w;
    }
  } catch (err) {
    hilog.warn(0, 'YanjianWatch', 'obtainAllWorks failed %{public}s', errCode(err as Object));
  }
  return null;
}

function validPost(id: string, title: string, body: string, target: string): boolean {
  return /^[A-Za-z0-9._-]{1,64}$/.test(id) && title.trim().length > 0 && title.length <= 80 && body.length <= 240 && /^#[A-Za-z0-9/_-]{1,60}$/.test(target);
}

function numericId(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 900000;
  return 100000 + h;
}

async function buildAgent(target: string, requestCode: number): Promise<Object> {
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

async function publishBasic(context: common.Context, notifNumId: number, title: string, body: string, target: string): Promise<boolean> {
  const enabled = await notificationManager.isNotificationEnabled();
  if (!enabled) return false;
  try {
    const agent = await buildAgent(target, notifNumId % 10000);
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
    hilog.info(0, 'YanjianNotify', 'publishBasic failed code=%{public}s', errCode(err as Object));
    return false;
  }
}

export class NotifyBridge {
  static setAppForeground(context: common.Context, value: boolean): void {
    const p = prefsOf(context);
    p.putSync('appForeground', value);
    p.putSync('appForegroundAt', value ? Date.now() : 0);
    p.flush();
  }

  static async status(context: common.Context): Promise<NotifyStatusResult> {
    const enabled = await notificationManager.isNotificationEnabled();
    const prefs = prefsOf(context);
    const wantedEnabled = prefs.getSync('watchEnabled', true) === true;
    const found = await findWork();
    const scheduled = wantedEnabled && found !== null && found.isRepeat === true;
    const interval = Number(prefs.getSync('intervalMinutes', 120));
    const lastCheckAt = Number(prefs.getSync('lastCheckAt', 0));
    const lastFound = Number(prefs.getSync('lastFound', 0));
    const summary = prefs.getSync('lastCheckSummary', 'never') as string;
    const detail = prefs.getSync('watchDetail', '') as string;
    return {
      permissionEnabled: enabled,
      watchScheduled: scheduled,
      reminderMode: 'work-scheduler',
      intervalMinutes: Number.isInteger(interval) && interval > 0 ? interval : 120,
      lastCheckAt: Number.isFinite(lastCheckAt) ? lastCheckAt : 0,
      lastFound: Number.isInteger(lastFound) ? lastFound : 0,
      lastCheckSummary: typeof summary === 'string' ? summary : '',
      detail: typeof detail === 'string' ? detail : ''
    } as NotifyStatusResult;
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
    if (!validPost(id, title, body, target)) throw new Error('invalid_args');
    const posted = await publishBasic(context, numericId(id), title, body, target);
    if (posted) hilog.info(0, 'YanjianNotify', 'postLocal ok key=%{public}s', id);
    return { posted } as NotifyPostResult;
  }

  static async configureWatch(context: common.UIAbilityContext, args: BridgeArgs): Promise<NotifyStatusResult> {
    if (args.enabled === undefined || typeof args.enabled !== 'boolean' ||
      typeof args.intervalMinutes !== 'number' || !Number.isInteger(args.intervalMinutes) || args.intervalMinutes < 15 || args.intervalMinutes > 1440 ||
      args.includeTitles === undefined || typeof args.includeTitles !== 'boolean' || !args.repo) {
      throw new Error('invalid_args');
    }
    const ownerRepo = args.repo.ownerRepo !== undefined ? args.repo.ownerRepo : '';
    const branch = args.repo.branch !== undefined && args.repo.branch ? args.repo.branch : 'main';
    if ((ownerRepo !== '' && !/^[^/\s]+\/[^/\s]+$/.test(ownerRepo)) || branch.length > 100 || branch.indexOf('\n') >= 0 || branch.indexOf('\r') >= 0) {
      throw new Error('invalid_args');
    }
    let expectedId = -1;
    if (args.repo.expectedRepoId !== undefined) {
      if (!Number.isSafeInteger(args.repo.expectedRepoId) || args.repo.expectedRepoId <= 0) throw new Error('invalid_args');
      expectedId = args.repo.expectedRepoId;
    }

    const enabled = args.enabled === true;
    const effectiveInterval = Math.max(120, args.intervalMinutes);
    const p = prefsOf(context);
    p.putSync('watchEnabled', enabled);
    p.putSync('intervalMinutes', effectiveInterval);
    p.putSync('includeTitles', args.includeTitles === true);
    p.putSync('repoOwner', ownerRepo);
    p.putSync('repoBranch', branch);
    p.putSync('repoExpectedId', expectedId);
    p.flush();

    try {
      const existing = await findWork();
      if (existing) workScheduler.stopWork(existing, true);
    } catch (_) {}

    let scheduleError = '';
    if (enabled) {
      const work: workScheduler.WorkInfo = {
        workId: WATCH_WORK_ID,
        bundleName: 'app.yanjian.mobile',
        abilityName: 'InboxWatchWork',
        isPersisted: true,
        networkType: workScheduler.NetworkType.NETWORK_TYPE_ANY,
        isRepeat: true,
        repeatCycleTime: effectiveInterval * 60 * 1000
      };
      try {
        workScheduler.startWork(work);
      } catch (err) {
        scheduleError = errCode(err as Object);
        hilog.warn(0, 'YanjianWatch', 'startWork failed code=%{public}s', scheduleError);
      }
    }

    if (args.runNow === true) {
      await runInboxWatchOnce(context, true);
    }
    const st = await NotifyBridge.status(context);
    if (scheduleError) st.detail = scheduleError;
    return st;
  }
}
