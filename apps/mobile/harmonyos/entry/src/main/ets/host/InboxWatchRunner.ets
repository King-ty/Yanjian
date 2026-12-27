import { http } from '@kit.NetworkKit';
import { preferences } from '@kit.ArkData';
import { notificationManager } from '@kit.NotificationKit';
import { common, wantAgent } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { readAllCreds } from './Credentials';

interface HttpText { status: number; text: string; }
interface DirEntry { name?: string; type?: string; }
interface InboxItem { title?: string; }
interface InboxFile { items?: InboxItem[]; }

const PREF_NAME: string = 'yanjian_notify_prefs';
const PREF_KNOWN: string = 'knownInboxNames';
const WATCH_NOTIF_ID: number = 62003;
const MAX_DETAIL_FETCH: number = 12;

function prefsOf(context: common.Context): preferences.Preferences {
  return preferences.getPreferencesSync(context, { name: PREF_NAME });
}

function writeStatus(p: preferences.Preferences, checkAt: number, summary: string, found: number, detail: string): void {
  p.putSync('lastCheckAt', checkAt);
  p.putSync('lastCheckSummary', summary);
  p.putSync('lastFound', found);
  p.putSync('watchDetail', detail);
  p.flush();
}

function readKnown(p: preferences.Preferences): string[] {
  try {
    const arr = JSON.parse(p.getSync(PREF_KNOWN, '[]') as string) as string[];
    return Array.isArray(arr) ? arr.filter((x: string) => typeof x === 'string') : [];
  } catch (_) {
    return [];
  }
}

function saveKnown(p: preferences.Preferences, names: string[]): void {
  p.putSync(PREF_KNOWN, JSON.stringify(names));
  p.flush();
}

async function httpsGetText(url: string, token: string, accept: string): Promise<HttpText> {
  const client = http.createHttp();
  try {
    const hdr: Record<string, string> = {
      'User-Agent': 'Yanjian-Mobile/1.0',
      'Accept': accept
    };
    if (token) hdr['Authorization'] = 'token ' + token;
    const resp = await client.request(url, {
      method: http.RequestMethod.GET,
      header: hdr,
      maxRedirects: 0,
      connectTimeout: 20000,
      readTimeout: 20000
    });
    const text = typeof resp.result === 'string' ? (resp.result as string) : '';
    return { status: Number(resp.responseCode), text } as HttpText;
  } finally {
    try { client.destroy(); } catch (_) {}
  }
}

async function publishWatchNotify(context: common.Context, body: string): Promise<boolean> {
  const enabled = await notificationManager.isNotificationEnabled();
  if (!enabled) return false;
  try {
    const agent = await wantAgent.getWantAgent({
      wants: [{ bundleName: 'app.yanjian.mobile', abilityName: 'EntryAbility', parameters: { targetHash: '#inbox' } }],
      operationType: wantAgent.OperationType.START_ABILITY,
      requestCode: 62003,
      actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
    });
    await notificationManager.publish({
      id: WATCH_NOTIF_ID,
      notificationSlotType: notificationManager.SlotType.SERVICE_INFORMATION,
      content: {
        notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
        normal: { title: '研笺收件箱有新候选', text: body }
      },
      wantAgent: agent
    });
    return true;
  } catch (err) {
    hilog.warn(0, 'YanjianWatch', 'publish failed %{public}s', JSON.stringify(err));
    return false;
  }
}

let watchSerial: Promise<void> = Promise.resolve();

export function runInboxWatchOnce(context: common.Context, forceRun: boolean): Promise<void> {
  const next = watchSerial.then(() => executeInboxWatch(context, forceRun), () => executeInboxWatch(context, forceRun));
  watchSerial = next.then(() => {}, () => {});
  return next;
}

async function executeInboxWatch(context: common.Context, forceRun: boolean): Promise<void> {
  const p = prefsOf(context);
  const now = Date.now();
  const enabled = p.getSync('watchEnabled', true) === true;
  if (!forceRun && !enabled) {
    writeStatus(p, now, 'disabled', 0, '');
    return;
  }

  let token = '';
  try {
    const creds = readAllCreds();
    const gh = creds['github'];
    token = gh ? gh.token : '';
  } catch (err) {
    writeStatus(p, now, 'credential-unavailable', 0, 'asset store unavailable');
    return;
  }

  const ownerRepoRaw = p.getSync('repoOwner', '') as string;
  const ownerRepo = typeof ownerRepoRaw === 'string' ? ownerRepoRaw : '';
  const branchRaw = p.getSync('repoBranch', 'main') as string;
  const branch = typeof branchRaw === 'string' && branchRaw ? branchRaw : 'main';
  if (!token || !/^[^/\s]+\/[^/\s]+$/.test(ownerRepo)) {
    writeStatus(p, now, 'not-configured', 0, '');
    return;
  }

  const baseUrl = 'https://api.github.com/repos/' + ownerRepo;
  const currentNames: string[] = [];
  try {
    const ref = encodeURIComponent(branch);
    const dirResp = await httpsGetText(baseUrl + '/contents/inbox?ref=' + ref, token, 'application/vnd.github+json');
    if (dirResp.status === 200) {
      const arr = JSON.parse(dirResp.text) as DirEntry[];
      if (Array.isArray(arr)) {
        for (const it of arr) {
          if (it && it.type === 'file' && typeof it.name === 'string' && it.name) currentNames.push(it.name);
        }
      }
    } else if (dirResp.status !== 404) {
      writeStatus(p, now, 'fetch-failed', 0, 'http ' + String(dirResp.status));
      return;
    }
  } catch (err) {
    writeStatus(p, now, 'fetch-failed', 0, String(err));
    return;
  }

  if (!p.hasSync(PREF_KNOWN)) {
    saveKnown(p, currentNames);
    writeStatus(p, now, 'baseline', 0, '');
    return;
  }
  const knownSet = new Set<string>(readKnown(p));
  const newNames = currentNames.filter((n: string) => !knownSet.has(n));
  if (newNames.length === 0) {
    saveKnown(p, currentNames);
    writeStatus(p, now, 'no-new', 0, '');
    return;
  }

  const includeTitles = p.getSync('includeTitles', false) === true;
  const titles: string[] = [];
  let totalNewItems = 0;
  const fetchCount = Math.min(newNames.length, MAX_DETAIL_FETCH);
  try {
    const ref = encodeURIComponent(branch);
    for (let i = 0; i < fetchCount; i++) {
      const encName = encodeURIComponent(newNames[i]);
      const fResp = await httpsGetText(baseUrl + '/contents/inbox/' + encName + '?ref=' + ref, token, 'application/vnd.github.raw');
      if (fResp.status !== 200) {
        writeStatus(p, now, 'fetch-failed', totalNewItems, 'file http ' + String(fResp.status));
        return;
      }
      try {
        const obj = JSON.parse(fResp.text) as InboxFile;
        const items = obj && Array.isArray(obj.items) ? obj.items : [];
        totalNewItems += items.length > 0 ? items.length : 1;
        for (const it of items) {
          const t = it && typeof it.title === 'string' ? it.title.trim() : '';
          if (includeTitles && t && titles.length < 2 && !titles.includes(t)) titles.push(t);
        }
      } catch (_) {
        totalNewItems += 1;
      }
    }
    if (newNames.length > fetchCount) totalNewItems += (newNames.length - fetchCount);
  } catch (err) {
    writeStatus(p, now, 'fetch-failed', totalNewItems, String(err));
    return;
  }

  const fgAt = Number(p.getSync('appForegroundAt', 0));
  const isFg = p.getSync('appForeground', false) === true && Number.isFinite(fgAt) && Date.now() - fgAt < 3 * 60 * 1000;
  if (isFg) {
    saveKnown(p, currentNames);
    writeStatus(p, now, 'foreground-no-notify', totalNewItems, '');
    return;
  }

  let body = '新增 ' + String(totalNewItems) + ' 条候选，点开同步查看';
  if (includeTitles && titles.length > 0) {
    body = ('新增 ' + String(totalNewItems) + ' 条：' + titles.join('；')).slice(0, 200);
  }
  const posted = await publishWatchNotify(context, body);
  if (posted) {
    saveKnown(p, currentNames);
    p.putSync('lastNotifyAt', now);
    p.flush();
    writeStatus(p, now, 'notified', totalNewItems, '');
  } else {
    writeStatus(p, now, 'notify-blocked', totalNewItems, '通知权限未开启或系统拒绝发布');
  }
  hilog.info(0, 'YanjianWatch', 'inbox watch done found=%{public}s posted=%{public}s', String(totalNewItems), String(posted));
}
