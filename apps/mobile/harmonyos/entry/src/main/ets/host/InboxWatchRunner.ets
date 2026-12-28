import { http } from '@kit.NetworkKit';
import { notificationManager } from '@kit.NotificationKit';
import { common, wantAgent } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { readAllCreds } from './Credentials';

interface HttpText { status: number; text: string; }
interface DirEntry { name?: string; type?: string; }
interface InboxItem { title?: string; }
interface InboxFile { items?: InboxItem[]; }

export interface InboxWatchLabelSet {
  title: string;
  bodyCount: string;
  bodyTitles: string;
}

export interface WatchSharedState {
  watchEnabled: boolean;
  includeTitles: boolean;
  repoOwner: string;
  repoBranch: string;
  labelTitle: string;
  labelBodyCount: string;
  labelBodyTitles: string;
  appForeground: boolean;
  appForegroundAt: number;
  baselineDone: boolean;
  knownInboxNames: string[];
  lastCheckAt: number;
  lastFound: number;
  lastCheckSummary: string;
  watchDetail: string;
  lastNotifyAt: number;
}

const STATE_FILE_NAME: string = 'yanjian_inbox_watch_state.json';
const WATCH_NOTIF_ID: number = 62003;
const MAX_DETAIL_FETCH: number = 12;

function statePath(context: common.Context): string {
  return context.filesDir + '/' + STATE_FILE_NAME;
}

function defaultState(): WatchSharedState {
  const s: WatchSharedState = {
    watchEnabled: true,
    includeTitles: false,
    repoOwner: '',
    repoBranch: 'main',
    labelTitle: '研笺收件箱有新候选',
    labelBodyCount: '新增 {n} 条候选，点开同步查看',
    labelBodyTitles: '新增 {n} 条：',
    appForeground: false,
    appForegroundAt: 0,
    baselineDone: false,
    knownInboxNames: [],
    lastCheckAt: 0,
    lastFound: 0,
    lastCheckSummary: 'never',
    watchDetail: '',
    lastNotifyAt: 0
  };
  return s;
}

function mergeUnique(a: string[], b: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of a) {
    if (typeof x === 'string' && !seen.has(x)) { seen.add(x); out.push(x); }
  }
  for (const x of b) {
    if (typeof x === 'string' && !seen.has(x)) { seen.add(x); out.push(x); }
  }
  return out;
}

export function readWatchState(context: common.Context): WatchSharedState {
  const d = defaultState();
  try {
    const p = statePath(context);
    if (!fs.accessSync(p)) return d;
    const raw = fs.readTextSync(p);
    const o = JSON.parse(raw) as WatchSharedState;
    if (!o || typeof o !== 'object') return d;
    const s: WatchSharedState = {
      watchEnabled: typeof o.watchEnabled === 'boolean' ? o.watchEnabled : d.watchEnabled,
      includeTitles: typeof o.includeTitles === 'boolean' ? o.includeTitles : d.includeTitles,
      repoOwner: typeof o.repoOwner === 'string' ? o.repoOwner : d.repoOwner,
      repoBranch: typeof o.repoBranch === 'string' && o.repoBranch ? o.repoBranch : d.repoBranch,
      labelTitle: typeof o.labelTitle === 'string' && o.labelTitle ? o.labelTitle : d.labelTitle,
      labelBodyCount: typeof o.labelBodyCount === 'string' && o.labelBodyCount.indexOf('{n}') >= 0 ? o.labelBodyCount : d.labelBodyCount,
      labelBodyTitles: typeof o.labelBodyTitles === 'string' && o.labelBodyTitles.indexOf('{n}') >= 0 ? o.labelBodyTitles : d.labelBodyTitles,
      appForeground: typeof o.appForeground === 'boolean' ? o.appForeground : d.appForeground,
      appForegroundAt: typeof o.appForegroundAt === 'number' ? o.appForegroundAt : 0,
      baselineDone: o.baselineDone === true,
      knownInboxNames: Array.isArray(o.knownInboxNames) ? o.knownInboxNames.filter((x: string) => typeof x === 'string') : [],
      lastCheckAt: typeof o.lastCheckAt === 'number' ? o.lastCheckAt : 0,
      lastFound: typeof o.lastFound === 'number' && Number.isInteger(o.lastFound) ? o.lastFound : 0,
      lastCheckSummary: typeof o.lastCheckSummary === 'string' ? o.lastCheckSummary : 'never',
      watchDetail: typeof o.watchDetail === 'string' ? o.watchDetail : '',
      lastNotifyAt: typeof o.lastNotifyAt === 'number' ? o.lastNotifyAt : 0
    };
    return s;
  } catch (_) {
    return d;
  }
}

export function writeWatchState(context: common.Context, st: WatchSharedState): void {
  try {
    const target = statePath(context);
    const tmp = target + '.' + String(Date.now()) + '.' + String(Math.floor(Math.random() * 1000000)) + '.tmp';
    const f = fs.openSync(tmp, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
    try {
      fs.writeSync(f.fd, JSON.stringify(st));
    } finally {
      fs.closeSync(f.fd);
    }
    fs.renameSync(tmp, target);
  } catch (err) {
    hilog.warn(0, 'YanjianWatch', 'writeWatchState failed %{public}s', String(err));
  }
}

export function updateWatchConfigState(context: common.Context, enabled: boolean, includeTitles: boolean, ownerRepo: string, branch: string, labels?: InboxWatchLabelSet): void {
  const st = readWatchState(context);
  st.watchEnabled = enabled;
  st.includeTitles = includeTitles;
  st.repoOwner = ownerRepo;
  st.repoBranch = branch;
  if (labels) {
    st.labelTitle = labels.title;
    st.labelBodyCount = labels.bodyCount;
    st.labelBodyTitles = labels.bodyTitles;
  }
  writeWatchState(context, st);
}

export function buildWatchBody(bodyCountTpl: string, bodyTitlesTpl: string, totalNewItems: number, titles: string[], includeTitles: boolean): string {
  const n = String(totalNewItems);
  let body = bodyCountTpl.split('{n}').join(n);
  if (includeTitles && titles.length > 0) {
    const prefix = bodyTitlesTpl.split('{n}').join(n);
    body = prefix + titles.slice(0, 2).join(', ');
  }
  return body.length > 200 ? body.slice(0, 200) : body;
}

export function updateWatchForegroundState(context: common.Context, value: boolean): void {
  const st = readWatchState(context);
  st.appForeground = value;
  st.appForegroundAt = value ? Date.now() : 0;
  writeWatchState(context, st);
}

function patchStatus(context: common.Context, summary: string, found: number, detail: string): void {
  const s = readWatchState(context);
  s.lastCheckAt = Date.now();
  s.lastCheckSummary = summary;
  s.lastFound = found;
  s.watchDetail = detail;
  writeWatchState(context, s);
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

async function publishWatchNotify(context: common.Context, title: string, body: string): Promise<boolean> {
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
        normal: { title: title, text: body }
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
  const st0 = readWatchState(context);
  if (!forceRun && !st0.watchEnabled) {
    patchStatus(context, 'disabled', 0, '');
    return;
  }

  let token = '';
  try {
    const creds = readAllCreds();
    const gh = creds['github'];
    token = gh ? gh.token : '';
  } catch (err) {
    patchStatus(context, 'credential-unavailable', 0, 'asset store unavailable');
    return;
  }

  const ownerRepo = st0.repoOwner;
  const branch = st0.repoBranch ? st0.repoBranch : 'main';
  if (!token || !/^[^/\s]+\/[^/\s]+$/.test(ownerRepo)) {
    patchStatus(context, 'not-configured', 0, '');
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
      patchStatus(context, 'fetch-failed', 0, 'http ' + String(dirResp.status));
      return;
    }
  } catch (err) {
    patchStatus(context, 'fetch-failed', 0, String(err));
    return;
  }

  const st1 = readWatchState(context);
  if (!st1.baselineDone) {
    st1.baselineDone = true;
    st1.knownInboxNames = currentNames.slice();
    writeWatchState(context, st1);
    patchStatus(context, 'baseline', 0, '');
    return;
  }
  const knownSet = new Set<string>(st1.knownInboxNames);
  const newNames = currentNames.filter((n: string) => !knownSet.has(n));
  if (newNames.length === 0) {
    st1.knownInboxNames = mergeUnique(st1.knownInboxNames, currentNames);
    writeWatchState(context, st1);
    patchStatus(context, 'no-new', 0, '');
    return;
  }

  const includeTitles = st1.includeTitles;
  const fetchCount = Math.min(newNames.length, MAX_DETAIL_FETCH);
  const counts: number[] = [];
  const perFileTitles: string[][] = [];
  try {
    const ref = encodeURIComponent(branch);
    for (let i = 0; i < fetchCount; i++) {
      const encName = encodeURIComponent(newNames[i]);
      const fResp = await httpsGetText(baseUrl + '/contents/inbox/' + encName + '?ref=' + ref, token, 'application/vnd.github.raw');
      if (fResp.status !== 200) {
        patchStatus(context, 'fetch-failed', 0, 'file http ' + String(fResp.status));
        return;
      }
      const ts: string[] = [];
      let cnt = 1;
      try {
        const obj = JSON.parse(fResp.text) as InboxFile;
        const items = obj && Array.isArray(obj.items) ? obj.items : [];
        cnt = items.length > 0 ? items.length : 1;
        for (const it of items) {
          const t = it && typeof it.title === 'string' ? it.title.trim() : '';
          if (t && !ts.includes(t)) ts.push(t);
        }
      } catch (_) {
        cnt = 1;
      }
      counts.push(cnt);
      perFileTitles.push(ts);
    }
  } catch (err) {
    patchStatus(context, 'fetch-failed', 0, String(err));
    return;
  }

  // Re-read shared state file right before notifying so cross-process runs never double-notify.
  const st2 = readWatchState(context);
  const freshKnown = new Set<string>(st2.knownInboxNames);
  const stillIdx: number[] = [];
  for (let i = 0; i < newNames.length; i++) {
    if (!freshKnown.has(newNames[i])) stillIdx.push(i);
  }
  if (stillIdx.length === 0) {
    st2.knownInboxNames = mergeUnique(st2.knownInboxNames, currentNames);
    writeWatchState(context, st2);
    patchStatus(context, 'no-new', 0, '');
    return;
  }

  let totalNewItems = 0;
  const titles: string[] = [];
  for (const idx of stillIdx) {
    if (idx < fetchCount) {
      totalNewItems += counts[idx];
      if (includeTitles) {
        for (const t of perFileTitles[idx]) {
          if (t && titles.length < 2 && !titles.includes(t)) titles.push(t);
        }
      }
    } else {
      totalNewItems += 1;
    }
  }

  const fgAt = st2.appForegroundAt;
  const isFg = st2.appForeground && Number.isFinite(fgAt) && Date.now() - fgAt < 3 * 60 * 1000;
  if (isFg) {
    st2.knownInboxNames = mergeUnique(st2.knownInboxNames, currentNames);
    writeWatchState(context, st2);
    patchStatus(context, 'foreground-no-notify', totalNewItems, '');
    return;
  }

  const body = buildWatchBody(st2.labelBodyCount, st2.labelBodyTitles, totalNewItems, titles, includeTitles);
  const posted = await publishWatchNotify(context, st2.labelTitle, body);
  if (posted) {
    const after = readWatchState(context);
    after.knownInboxNames = mergeUnique(after.knownInboxNames, currentNames);
    after.lastNotifyAt = Date.now();
    writeWatchState(context, after);
    patchStatus(context, 'notified', totalNewItems, '');
  } else {
    patchStatus(context, 'notify-blocked', totalNewItems, '通知权限未开启或系统拒绝发布');
  }
  hilog.info(0, 'YanjianWatch', 'inbox watch done found=%{public}s posted=%{public}s', String(totalNewItems), String(posted));
}
