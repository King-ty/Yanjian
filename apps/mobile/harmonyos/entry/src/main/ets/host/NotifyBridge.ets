import { notificationManager } from '@kit.NotificationKit';
import { workScheduler } from '@kit.BackgroundTasksKit';
import { common, wantAgent, Want } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { runInboxWatchOnce, readWatchState, updateWatchConfigState, updateWatchForegroundState } from './InboxWatchRunner';
import type { InboxWatchLabelSet, WatchCheck } from './InboxWatchRunner';
import type { BridgeArgs } from './MobileHost';

function validLabelStr(s: string): boolean {
  return s.trim().length > 0 && s.length <= 120 && s.indexOf('\n') < 0 && s.indexOf('\r') < 0;
}

function validLabelTplStr(s: string): boolean {
  return validLabelStr(s) && s.indexOf('{n}') >= 0;
}

export interface NotifyStatusResult {
  permissionEnabled: boolean;
  watchScheduled: boolean;
  reminderMode: string;
  nextTriggerAt: number;
  scheduledCount: number;
  checks: WatchCheck[];
  lastSuccessAt: number;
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
const TIME_RE: RegExp = /^([01]\d|2[0-3]):[0-5]\d$/;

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


let timeTimerId: number = -1;

function clearTimeTimer(): void {
  if (timeTimerId !== -1) {
    clearTimeout(timeTimerId);
    timeTimerId = -1;
  }
}

function readTimes(p: preferences.Preferences): string[] {
  try {
    const arr = JSON.parse(p.getSync('watchTimes', '["09:00","20:00"]') as string) as string[];
    if (Array.isArray(arr) && arr.length >= 1 && arr.length <= 5) {
      return arr.filter((x: string) => typeof x === 'string' && TIME_RE.test(x));
    }
  } catch (_) {}
  return ['09:00', '20:00'];
}

function computeNextMs(times: string[], now: number): number {
  let best = 0;
  for (const t of times) {
    const parts = t.split(':');
    const d = new Date(now);
    d.setHours(Number(parts[0]), Number(parts[1]), 0, 0);
    let ms = d.getTime();
    if (ms <= now) ms += 24 * 60 * 60 * 1000;
    if (best === 0 || ms < best) best = ms;
  }
  return best;
}

function scheduleNextTimeTimer(context: common.UIAbilityContext): void {
  clearTimeTimer();
  const p = prefsOf(context);
  if (p.getSync('watchEnabled', true) !== true) {
    p.putSync('nextTriggerAt', 0);
    p.flush();
    return;
  }
  const target = computeNextMs(readTimes(p), Date.now());
  p.putSync('nextTriggerAt', target);
  p.flush();
  timeTimerId = setTimeout(() => {
    timeTimerId = -1;
    void NotifyBridge.fireTimepoint(context);
  }, target - Date.now());
}

export class NotifyBridge {
  static setAppForeground(context: common.Context, value: boolean): void {
    updateWatchForegroundState(context, value);
  }


  static async fireTimepoint(context: common.UIAbilityContext): Promise<void> {
    try {
      await runInboxWatchOnce(context, false);
    } finally {
      scheduleNextTimeTimer(context);
    }
  }

  static async rearmTimepointsIfNeeded(context: common.UIAbilityContext): Promise<void> {
    const p = prefsOf(context);
    if (p.getSync('watchEnabled', true) !== true) {
      clearTimeTimer();
      return;
    }
    const nextMs = Number(p.getSync('nextTriggerAt', 0));
    if (nextMs > 0 && nextMs <= Date.now()) {
      await runInboxWatchOnce(context, false);
    }
    scheduleNextTimeTimer(context);
  }

  static async status(context: common.Context): Promise<NotifyStatusResult> {
    const enabled = await notificationManager.isNotificationEnabled();
    const prefs = prefsOf(context);
    const wantedEnabled = prefs.getSync('watchEnabled', true) === true;
    const times = readTimes(prefs);
    const found = await findWork();
    const scheduled = wantedEnabled && (timeTimerId !== -1 || found !== null);
    const nextMs = Number(prefs.getSync('nextTriggerAt', 0));
    const ws = readWatchState(context);
    const lastCheckAt = ws.lastCheckAt;
    const lastFound = ws.lastFound;
    const summary = ws.lastCheckSummary;
    const detail = ws.watchDetail;
    return {
      permissionEnabled: enabled,
      watchScheduled: scheduled,
      reminderMode: 'timepoint-timer+work-fallback',
      nextTriggerAt: wantedEnabled && Number.isFinite(nextMs) ? nextMs : 0,
      scheduledCount: wantedEnabled ? times.length : 0,
      checks: ws.checks,
      lastSuccessAt: ws.lastSuccessAt,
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
      !args.times || !Array.isArray(args.times) || args.times.length < 1 || args.times.length > 5 ||
      args.includeTitles === undefined || typeof args.includeTitles !== 'boolean' || !args.repo) {
      throw new Error('invalid_args');
    }
    const unique: string[] = [];
    for (const t of args.times) {
      if (typeof t !== 'string' || !TIME_RE.test(t)) throw new Error('invalid_args');
      if (!unique.includes(t)) unique.push(t);
    }
    unique.sort();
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
    let labels: InboxWatchLabelSet | undefined = undefined;
    if (args.labels !== undefined) {
      const lt = args.labels.title;
      const lbc = args.labels.bodyCount;
      const lbt = args.labels.bodyTitles;
      if (typeof lt !== 'string' || typeof lbc !== 'string' || typeof lbt !== 'string' ||
        !validLabelStr(lt) || !validLabelTplStr(lbc) || !validLabelTplStr(lbt)) {
        throw new Error('invalid_args');
      }
      labels = { title: lt, bodyCount: lbc, bodyTitles: lbt };
    }
    const p = prefsOf(context);
    p.putSync('watchEnabled', enabled);
    p.putSync('watchTimes', JSON.stringify(unique));
    p.putSync('includeTitles', args.includeTitles === true);
    p.putSync('repoOwner', ownerRepo);
    p.putSync('repoBranch', branch);
    p.putSync('repoExpectedId', expectedId);
    p.flush();
    updateWatchConfigState(context, enabled, args.includeTitles === true, ownerRepo, branch, labels, expectedId);

    scheduleNextTimeTimer(context);
    let scheduleError = '';
    try {
      const existing = await findWork();
      if (existing) workScheduler.stopWork(existing, true);
    } catch (_) {}
    if (enabled) {
      const work: workScheduler.WorkInfo = {
        workId: WATCH_WORK_ID,
        bundleName: 'app.yanjian.mobile',
        abilityName: 'InboxWatchWork',
        isPersisted: true,
        networkType: workScheduler.NetworkType.NETWORK_TYPE_ANY,
        isRepeat: true,
        repeatCycleTime: 120 * 60 * 1000
      };
      try {
        workScheduler.startWork(work);
      } catch (err) {
        scheduleError = errCode(err as Object);
        hilog.warn(0, 'YanjianWatch', 'fallback startWork failed code=%{public}s', scheduleError);
      }
    }

    if (args.runNow === true) {
      await runInboxWatchOnce(context, true);
      scheduleNextTimeTimer(context);
    }
    const st = await NotifyBridge.status(context);
    if (scheduleError) st.detail = scheduleError;
    return st;
  }
}
