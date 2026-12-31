import { common, Want } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { webview } from '@kit.ArkWeb';
import { readAllCreds, writeCred, removeCred, StoredCred } from './Credentials';
import { doHttpRequest, doOAuthExchange, NativeHttpResult } from './NetBridge';
import { saveBackup } from './BackupDocument';
import { BackupParts } from './BackupParts';
import { fileIo as fs } from '@kit.CoreFileKit';
import { NotifyBridge } from './NotifyBridge';
import type { RepoConfigArgs } from './NotifyBridge';
import { systemShare } from '@kit.ShareKit';
import { BusinessError } from '@kit.BasicServicesKit';

export interface WatchLabelsArgs {
  title?: string;
  bodyCount?: string;
  bodyTitles?: string;
}

export interface BridgeArgs {
  slot?: string;
  notifId?: string;
  title?: string;
  target?: string;
  enabled?: boolean;
  times?: string[];
  includeTitles?: boolean;
  labels?: WatchLabelsArgs;
  runNow?: boolean;
  repo?: RepoConfigArgs;
  value?: StoredCred;
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  authorizeUrl?: string;
  callbackUrlPrefix?: string;
  gatewayUrl?: string;
  code?: string;
  codeVerifier?: string;
  redirectUri?: string;
  filename?: string;
  content?: string;
  phase?: string;
  transfer?: string;
  offset?: number;
  total?: number;
  piece?: string;
  exportName?: string;
}
interface BridgeRequest { id: string; command: string; args: BridgeArgs; }
interface BridgeResponse { id: string; ok: boolean; data: Object | null; code: string; message: string; }

interface AppInfoData { platform: string; version: string; protocolVersion: number; }
interface OkData { ok: boolean; }
interface PartData { received: number; }
interface SlotsData { slots: Record<string, StoredCred | null>; }
interface UrlsData { urls: string[]; texts: string[]; }
interface CallbackData { callbackUrl: string; }
interface HttpPayload { status: number; headers: Record<string, string>; bodyBase64: string; }

const VIRTUAL_URL_RE = /^https:\/\/yanjian\.local\/index\.html(?:#.*)?$/;
const CB_PREFIX = 'https://king-ty.github.io/Yanjian/auth/callback';
const ALLOWED_CODES: string[] = [
  'invalid_args', 'unknown_command', 'user_denied', 'cancelled', 'storage_unavailable',
  'network_failed', 'auth_failed', 'oauth_failed', 'invalid_response'
];

export class MobileHost {
  static current: MobileHost | null = null;
  static initialize(context: common.UIAbilityContext): void {
    if (!MobileHost.current) {
      AppStorage.setOrCreate('oauthVisible', false);
      AppStorage.setOrCreate('oauthUrl', '');
      MobileHost.current = new MobileHost(context);
    }
  }

  private context: common.UIAbilityContext;
  private controller: webview.WebviewController | null = null;
  private sharedUrls: string[] = [];
  private savingBackup: boolean = false;
  private backupParts: BackupParts = new BackupParts();
  private pendingTargetHash: string = '';
  private oauthResolve: ((data: CallbackData) => void) | null = null;
  private oauthReject: ((err: Error) => void) | null = null;

  private constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  attach(controller: webview.WebviewController): void {
    this.controller = controller;
    this.emitUrlEvent('yanjian-app-ready');
  }
  detach(): void {
    this.controller = null;
    this.backupParts.clear();
    this.cancelOAuth();
  }

  private trusted(): boolean {
    try {
      return this.controller !== null && VIRTUAL_URL_RE.test(this.controller.getUrl());
    } catch (_) {
      return false;
    }
  }
  private emitScript(script: string): void {
    if (!this.trusted()) return;
    this.controller?.runJavaScript(script).catch(() => {});
  }
  private emitUrlEvent(name: string): void {
    this.emitScript("window.dispatchEvent(new CustomEvent('" + name + "'))");
  }
  private reply(resp: BridgeResponse): void {
    const json = JSON.stringify(resp).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    this.emitScript("window.dispatchEvent(new CustomEvent('yanjian-native-result',{detail:" + json + '}))');
  }

  postMessage(raw: string): void {
    if (raw.length > 12 * 1024 * 1024) return;
    if (!this.trusted()) return;
    let request: BridgeRequest;
    try {
      request = JSON.parse(raw) as BridgeRequest;
    } catch (_) {
      return;
    }
    if (!request || typeof request.id !== 'string' || !/^[0-9a-f-]{36}$/.test(request.id) || !request.args) return;
    hilog.info(0, 'YanjianBridge', 'recv command=%{public}s', request.command);
    this.execute(request.command, request.args)
      .then((data: Object | null) => {
        hilog.info(0, 'YanjianBridge', 'done command=%{public}s', request.command);
        this.reply({ id: request.id, ok: true, data, code: '', message: '' });
      })
      .catch((err: Error) => {
        const msg = err && typeof err.message === 'string' ? err.message : '';
        hilog.warn(0, 'YanjianBridge', 'fail command=%{public}s code=%{public}s', request.command, ALLOWED_CODES.indexOf(msg) >= 0 ? msg : 'mapped');
        const code = ALLOWED_CODES.indexOf(msg) >= 0 ? msg : 'auth_failed';
        this.reply({ id: request.id, ok: false, data: null, code, message: code });
      });
  }

  private async execute(command: string, args: BridgeArgs): Promise<Object | null> {
    switch (command) {
      case 'appInfo':
        return { platform: 'harmonyos', version: '0.9.0', protocolVersion: 1 } as AppInfoData;
      case 'credentials.readAll': {
        const slots = readAllCreds();
        return { slots } as SlotsData;
      }
      case 'credentials.write':
        if (!args.slot || !args.value) throw new Error('invalid_args');
        writeCred(args.slot, args.value);
        return { ok: true } as OkData;
      case 'credentials.remove':
        if (!args.slot) throw new Error('invalid_args');
        removeCred(args.slot);
        return { ok: true } as OkData;
      case 'http.request': {
        if (typeof args.url !== 'string' || typeof args.method !== 'string') throw new Error('invalid_args');
        const hdr: Record<string, string> = args.headers ? args.headers : {};
        const hasBody = typeof args.body === 'string';
        const res: NativeHttpResult = await doHttpRequest(args.url, args.method, hdr, hasBody ? args.body as string : '', hasBody);
        return { status: res.status, headers: res.headers, bodyBase64: res.bodyBase64 } as HttpPayload;
      }
      case 'oauth.authorize': {
        const authorizeUrl = typeof args.authorizeUrl === 'string' ? args.authorizeUrl : '';
        if (!authorizeUrl.startsWith('https://github.com/')) throw new Error('invalid_args');
        return await this.startOAuthModal(authorizeUrl);
      }
      case 'oauth.exchange': {
        const gw = typeof args.gatewayUrl === 'string' ? args.gatewayUrl : '';
        const code = typeof args.code === 'string' ? args.code : '';
        const cv = typeof args.codeVerifier === 'string' ? args.codeVerifier : '';
        const ru = typeof args.redirectUri === 'string' ? args.redirectUri : '';
        return await doOAuthExchange(gw, code, cv, ru);
      }
      case 'openExternal': {
        if (typeof args.url !== 'string') throw new Error('invalid_args');
        if (!args.url.startsWith('https://') && !args.url.startsWith('zotero://') && !args.url.startsWith('obsidian://')) throw new Error('invalid_args');
        await this.context.openLink(args.url);
        return { ok: true } as OkData;
      }
      case 'notifications.status':
        return await NotifyBridge.status(this.context);
      case 'notifications.requestPermission':
        return await NotifyBridge.requestPermission(this.context as common.UIAbilityContext);
      case 'notifications.postLocal':
        return await NotifyBridge.postLocal(this.context, args);
      case 'notifications.configureWatch':
        return await NotifyBridge.configureWatch(this.context as common.UIAbilityContext, args);
      case 'share.consume': {
        const urls = this.sharedUrls.slice();
        this.sharedUrls = [];
        return { urls, texts: [] } as UrlsData;
      }
      case 'exportText': {
        if (this.savingBackup) throw new Error('invalid_args');
        this.savingBackup = true;
        try {
          const page = this.controller;
          const active = (): boolean => this.trusted() && this.controller === page &&
            /^https:\/\/yanjian\.local\/index\.html#\/?settings(?:\?.*)?$/.test(page?.getUrl() ?? '');
          const id = args.transfer;
          if (args.phase === 'abort' && typeof id === 'string') {
            this.backupParts.abort(id);
            return { ok: true } as OkData;
          }
          if (!active()) throw new Error('invalid_args');
          if (args.phase === undefined && typeof args.filename === 'string' && typeof args.content === 'string') {
            await saveBackup(this.context, args.filename, args.content, active);
          } else if (args.phase === 'append' && typeof id === 'string' && typeof args.piece === 'string' &&
            typeof args.total === 'number' && typeof args.offset === 'number') {
            const received = await this.backupParts.append(this.context, id, args.total, args.offset, args.piece);
            return { received } as PartData;
          } else if (args.phase === 'save' && typeof id === 'string' && typeof args.total === 'number' &&
            typeof args.exportName === 'string') {
            const source = this.backupParts.take(id, args.total);
            try {
              await saveBackup(this.context, args.exportName, '', active, source, args.total);
            } finally {
              await fs.close(source);
            }
          } else {
            throw new Error('invalid_args');
          }
          return { ok: true } as OkData;
        } finally {
          this.savingBackup = false;
        }
      }
      default:
        throw new Error('unknown_command');
    }
  }

  private startOAuthModal(authorizeUrl: string): Promise<CallbackData> {
    if (this.oauthReject) {
      this.oauthReject(new Error('cancelled'));
    }
    return new Promise<CallbackData>((resolve, reject) => {
      this.oauthResolve = resolve;
      this.oauthReject = reject;
      AppStorage.setOrCreate('oauthUrl', authorizeUrl);
      AppStorage.set('oauthUrl', authorizeUrl);
      AppStorage.set('oauthVisible', true);
    });
  }

  shouldInterceptOAuth(u: string): boolean {
    if (u.startsWith(CB_PREFIX)) {
      const rest = u.slice(CB_PREFIX.length);
      if (rest.length === 0 || rest.startsWith('?') || rest.startsWith('/') || rest.startsWith('#')) {
        this.finishOAuth(u);
        return true;
      }
      return true;
    }
    if (u.startsWith('https://github.com/') || u === 'https://github.com') return false;
    return true;
  }

  private hideModal(): void {
    AppStorage.set('oauthVisible', false);
    AppStorage.set('oauthUrl', '');
  }
  private finishOAuth(callbackUrl: string): void {
    const r = this.oauthResolve;
    this.oauthResolve = null;
    this.oauthReject = null;
    this.hideModal();
    if (r) r({ callbackUrl } as CallbackData);
  }
  cancelOAuth(): void {
    const rej = this.oauthReject;
    this.oauthResolve = null;
    this.oauthReject = null;
    this.hideModal();
    if (rej) rej(new Error('user_denied'));
  }

  foreground(): void {
    if (!this.trusted()) return;
    this.controller?.onActive();
    this.emitUrlEvent('pageshow');
  }
  background(): void {
    if (!this.trusted()) return;
    this.emitUrlEvent('pagehide');
  }

  private collectShareText(text: string): void {
    const tokens = text.split(/\s+/);
    for (const t of tokens) {
      if (!t.startsWith('https://')) continue;
      const clean = t.replace(/[.,;，。；]+$/, '');
      if (clean.length <= 2048 && this.sharedUrls.indexOf(clean) < 0) this.sharedUrls.push(clean);
    }
    if (this.sharedUrls.length > 20) this.sharedUrls = this.sharedUrls.slice(0, 20);
  }

  handleWant(want: Want): void {
    const p = want.parameters;
    if (p) {
      const keys = Object.keys(p);
      for (const k of keys) {
        const v = p[k];
        if (typeof v === 'string' && k === 'targetHash' && /^#[A-Za-z0-9/_-]{1,60}$/.test(v)) {
          this.pendingTargetHash = v;
        } else if (typeof v === 'string') {
          this.collectShareText(v as string);
        }
      }
    }
    if (typeof want.uri === 'string' && want.uri.startsWith('https://')) this.collectShareText(want.uri);
    this.loadShareKitRecords(want);
    this.applyPendingTarget();
  }

  private loadShareKitRecords(want: Want): void {
    systemShare.getSharedData(want).then((data: systemShare.SharedData) => {
      const records = data.getRecords();
      const beforeCount = this.sharedUrls.length;
      for (const r of records) {
        hilog.info(0, 'YanjianShare', 'record utd=%{public}s', String(r.utd));
        if (typeof r.content === 'string') this.collectShareText(r.content);
        if (typeof r.uri === 'string') this.collectShareText(r.uri);
      }
      hilog.info(0, 'YanjianShare', 'getSharedData records=%{public}s addedUrls=%{public}s', String(records.length), String(this.sharedUrls.length - beforeCount));
      if (this.sharedUrls.length > 0) this.emitUrlEvent('yanjian-share-arrived');
    }).catch((err: BusinessError) => {
      hilog.info(0, 'YanjianShare', 'getSharedData non-share skip code=%{public}s', String(err && err.code !== undefined ? err.code : 0));
    });
  }

  applyPendingTarget(): void {
    if (!this.pendingTargetHash || !this.controller) return;
    const target = this.pendingTargetHash;
    this.pendingTargetHash = '';
    this.controller.runJavaScript("window.location.hash = '" + target + "'").catch(() => {});
  }
}
