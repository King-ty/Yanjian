import { InboxTree, TreeEntry } from './InboxTree';
import { WatchGitHub } from './WatchGitHub';
import { http } from '@kit.NetworkKit';
import { requestInBackground } from './NetworkTask';
import { notificationManager } from '@kit.NotificationKit';
import { common, wantAgent } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { readAllCreds } from './Credentials';

interface HttpText { status: number; text: string; limited: boolean; }
export interface WatchCheck {
  at: number;
  ms: number;
  result: string;
  found: number;
  status: number;
}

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
  repoExpectedId: number;
  watchScope: string;
  knownInboxTree: TreeEntry[];
  labelTitle: string;
  labelBodyCount: string;
  labelBodyTitles: string;
  appForeground: boolean;
  appForegroundAt: number;
  baselineDone: boolean;
  knownInboxNames: string[];
  checks: WatchCheck[];
  lastSuccessAt: number;
  lastCheckAt: number;
  lastFound: number;
  lastCheckSummary: string;
  watchDetail: string;
  lastNotifyAt: number;
}

const STATE_FILE_NAME: string = 'yanjian_inbox_watch_state.json';
const WATCH_NOTIF_ID: number = 62003;

function statePath(context: common.Context): string {
  return context.filesDir + '/' + STATE_FILE_NAME;
}

function defaultState(): WatchSharedState {
  const s: WatchSharedState = {
    watchEnabled: true,
    includeTitles: false,
    repoOwner: '',
    repoBranch: 'main',
    repoExpectedId: -1,
    watchScope: '',
    knownInboxTree: [],
    labelTitle: '研笺收件箱有新候选',
    labelBodyCount: '新增 {n} 条候选，点开同步查看',
    labelBodyTitles: '新增 {n} 条：',
    appForeground: false,
    appForegroundAt: 0,
    baselineDone: false,
    knownInboxNames: [],
    checks: [],
    lastSuccessAt: 0,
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
      repoExpectedId: Number.isSafeInteger(o.repoExpectedId) ? o.repoExpectedId : -1,
      watchScope: typeof o.watchScope === 'string' ? o.watchScope : '',
      knownInboxTree: Array.isArray(o.knownInboxTree) ? o.knownInboxTree : [],
      labelTitle: typeof o.labelTitle === 'string' && o.labelTitle ? o.labelTitle : d.labelTitle,
      labelBodyCount: typeof o.labelBodyCount === 'string' && o.labelBodyCount.indexOf('{n}') >= 0 ? o.labelBodyCount : d.labelBodyCount,
      labelBodyTitles: typeof o.labelBodyTitles === 'string' && o.labelBodyTitles.indexOf('{n}') >= 0 ? o.labelBodyTitles : d.labelBodyTitles,
      appForeground: typeof o.appForeground === 'boolean' ? o.appForeground : d.appForeground,
      appForegroundAt: typeof o.appForegroundAt === 'number' ? o.appForegroundAt : 0,
      baselineDone: o.baselineDone === true && Array.isArray(o.knownInboxNames) && o.knownInboxNames.every((x: string) => typeof x === 'string'),
      knownInboxNames: Array.isArray(o.knownInboxNames) ? o.knownInboxNames.filter((x: string) => typeof x === 'string') : [],
      checks: Array.isArray(o.checks) ? o.checks.slice(0,20) : [],
      lastSuccessAt: typeof o.lastSuccessAt === 'number' ? o.lastSuccessAt : 0,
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

export function updateWatchConfigState(context: common.Context, enabled: boolean, includeTitles: boolean, ownerRepo: string, branch: string, labels?: InboxWatchLabelSet, expectedId: number = -1): void {
  const st = readWatchState(context);
  st.watchEnabled = enabled;
  st.includeTitles = includeTitles;
  if (st.repoOwner.toLowerCase() !== ownerRepo.toLowerCase() || st.repoBranch !== branch ||
      (st.repoExpectedId > 0 && st.repoExpectedId !== expectedId)) {
    st.knownInboxNames = [];
    st.knownInboxTree = [];
    st.baselineDone = false;
    st.watchScope = '';
    st.lastFound = 0;
    st.checks = [];
    st.lastSuccessAt = 0;
    st.lastCheckAt = 0;
    st.lastCheckSummary = 'never';
    st.watchDetail = '';
  }
  st.repoExpectedId = expectedId;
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

function patchStatus(context: common.Context, started: number, summary: string, found: number, detail: string, status: number = 0): void {
  const s = readWatchState(context);
  s.lastCheckAt = Date.now();
  const ok = summary === 'baseline' || summary === 'no-new' || summary === 'notified' || summary === 'foreground-no-notify';
  if (ok) s.lastSuccessAt = s.lastCheckAt;
  const check: WatchCheck = {
    at: s.lastCheckAt, ms: Math.min(86400000, Math.max(0, s.lastCheckAt - started)),
    result: summary, found, status: ok || summary === 'notify-blocked' ? 200 : status
  };
  s.checks.unshift(check);
  s.checks = s.checks.slice(0,20);
  s.lastCheckSummary = summary;
  s.lastFound = found;
  s.watchDetail = detail;
  writeWatchState(context, s);
}

async function httpsGetText(url: string, token: string, accept: string): Promise<HttpText> {
  const hdr: Record<string, string> = {
    'User-Agent': 'Yanjian-Mobile/1.0',
    'Accept': accept
  };
  if (token) hdr['Authorization'] = 'token ' + token;
  const response = await requestInBackground(url, {
    method: http.RequestMethod.GET,
    header: hdr,
    maxRedirects: 0,
    connectTimeout: 20000,
    readTimeout: 20000
  }, false);
  const limited = response.headers['x-ratelimit-remaining'] === '0' || !!response.headers['retry-after'];
  return { status: response.status, text: response.body, limited } as HttpText;
}

async function publishWatchNotify(context: common.Context, title: string, body: string): Promise<boolean> {
  try {
    const enabled = await notificationManager.isNotificationEnabled();
    if (!enabled) return false;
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
    hilog.warn(0, 'YanjianWatch', 'notification unavailable');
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
  const started = Date.now();
  const st0 = readWatchState(context);
  if (!forceRun && !st0.watchEnabled) {
    patchStatus(context, started, 'disabled', 0, '');
    return;
  }

  let token = '';
  try {
    const creds = readAllCreds();
    const gh = creds['github'];
    token = gh ? gh.token : '';
  } catch (err) {
    patchStatus(context, started, 'credential-unavailable', 0, 'asset store unavailable');
    return;
  }

  const ownerRepo = st0.repoOwner;
  const branch = st0.repoBranch ? st0.repoBranch : 'main';
  if (!token || !/^[^/\s]+\/[^/\s]+$/.test(ownerRepo)) {
    patchStatus(context, started, 'not-configured', 0, '');
    return;
  }

  const baseUrl = 'https://api.github.com/repos/' + ownerRepo;
  let outcome = 'incomplete';
  let code = 0;
  const git = new WatchGitHub(async (path: string, raw: boolean): Promise<string> => {
    outcome = 'fetch-failed';
    code = 0;
    const res = await httpsGetText(baseUrl + path, token, raw ? 'application/vnd.github.raw' : 'application/vnd.github+json');
    code = res.status;
    if (code !== 200) {
      if (res.limited || code === 429) outcome = 'limited';
      else if (code === 401 || code === 403 || code === 404) outcome = 'unauthorized';
      throw new Error('watch request failed');
    }
    outcome = 'incomplete';
    return res.text;
  });
  const scan = new InboxTree();
  const current = (s: WatchSharedState): boolean => {
    return s.repoOwner === ownerRepo && s.repoBranch === branch && s.repoExpectedId === st0.repoExpectedId && (forceRun || s.watchEnabled);
  };
  let baseline = false;
  try {
    const root = await git.root(ownerRepo,branch,st0.repoExpectedId);
    baseline = st0.baselineDone && (!st0.watchScope || st0.watchScope === git.scope);
    await scan.scan(root, baseline ? st0.knownInboxTree : [], baseline ? new Set<string>(st0.knownInboxNames) : null, git);
  } catch (err) {
    if (current(readWatchState(context))) patchStatus(context, started,outcome,scan.found,'',code);
    return;
  }
  const save = (s: WatchSharedState): void => {
    s.knownInboxNames = baseline || s.watchScope === git.scope ? mergeUnique(s.knownInboxNames,scan.names) : scan.names;
    s.knownInboxTree = scan.entries;
    s.watchScope = git.scope;
    s.baselineDone = true;
    writeWatchState(context,s);
  };
  const st2 = readWatchState(context);
  if (!current(st2)) return;
  if (!baseline) {
    save(st2);
    patchStatus(context, started,'baseline',0,'');
    return;
  }
  // A second process can finish while we are fetching earlier days.
  const freshKnown = new Set<string>(st2.knownInboxNames);
  let totalNewItems = 0;
  const titles: string[] = [];
  const includeTitles = st2.includeTitles;
  for (const file of scan.pending) {
    if (freshKnown.has(file.name)) continue;
    totalNewItems += file.titles.length;
    for (const title of file.titles) {
      if (includeTitles && titles.length < 2 && !titles.includes(title)) titles.push(title);
    }
  }
  if (totalNewItems === 0) {
    save(st2);
    patchStatus(context, started,'no-new',0,'');
    return;
  }
  const fgAt = st2.appForegroundAt;
  const isFg = st2.appForeground && Number.isFinite(fgAt) && Date.now() - fgAt < 3 * 60 * 1000;
  if (isFg) {
    save(st2);
    patchStatus(context, started, 'foreground-no-notify', totalNewItems, '');
    return;
  }

  const body = buildWatchBody(st2.labelBodyCount, st2.labelBodyTitles, totalNewItems, titles, includeTitles);
  const posted = await publishWatchNotify(context, st2.labelTitle, body);
  if (!current(readWatchState(context))) return;
  if (posted) {
    const after = readWatchState(context);
    if (!current(after)) return;
    after.lastNotifyAt = Date.now();
    save(after);
    patchStatus(context, started, 'notified', totalNewItems, '');
  } else {
    patchStatus(context, started, 'notify-blocked', totalNewItems, '通知权限未开启或系统拒绝发布');
  }
  hilog.info(0, 'YanjianWatch', 'inbox watch done found=%{public}s posted=%{public}s', String(totalNewItems), String(posted));
}
