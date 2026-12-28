import { webview } from '@kit.ArkWeb';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { util } from '@kit.ArkTS';
import { MobileHost } from '../host/MobileHost';
import BuildProfile from 'BuildProfile';

const PRIVACY_STORE: string = 'yanjian_privacy';
const PRIVACY_VERSION_KEY: string = 'acceptedVersion';
const PRIVACY_VERSION: string = '2026-12-29';
const PRIVACY_URL: string = 'https://king-ty.github.io/Yanjian/privacy.html';
const PRIVACY_SUMMARY: string =
  '研笺（Yanjian）是本地优先的研究候选收件箱，开发者不运营收集你个人信息的中心服务器，也不接入广告或行为追踪 SDK。\n\n' +
  '• 未登录本机模式：不联网即可浏览、新建笔记和体验演示数据；演示数据只存在于当前会话内存中，退出即清除。\n' +
  '• 可选 GitHub 同步：只有你主动登录或粘贴令牌并配置自己的私有仓库后，候选与记录才在你的设备与该私有仓库之间同步；令牌保存在系统安全存储（Asset Store）中。\n' +
  '• 可选外部集成：Zotero、Obsidian 推送以及外部 Agent 投递只在你主动配置后发生；本地通知只在你开启定时拉取后在本机生成。\n\n' +
  '请阅读下方完整隐私政策，再决定是否同意并继续使用。';

@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private oauthController: webview.WebviewController = new webview.WebviewController();
  @StorageLink('oauthVisible') oauthVisible: boolean = false;
  @StorageLink('oauthUrl') oauthUrl: string = '';
  @State privacyAccepted: boolean = false;
  @State policyText: string = '';

  aboutToAppear(): void {
    const ctx = this.abilityContext();
    this.policyText = this.loadPolicyText(ctx);
    if (this.readAcceptedVersion(ctx) === PRIVACY_VERSION) {
      this.enterApp(ctx);
    }
  }

  private abilityContext(): common.UIAbilityContext {
    return this.getUIContext().getHostContext() as common.UIAbilityContext;
  }

  private loadPolicyText(ctx: common.UIAbilityContext): string {
    try {
      const bytes = ctx.resourceManager.getRawFileContentSync('privacy.txt');
      return util.TextDecoder.create('utf-8').decodeToString(bytes);
    } catch (_) {
      return PRIVACY_SUMMARY;
    }
  }

  private readAcceptedVersion(ctx: common.UIAbilityContext): string {
    try {
      const store = preferences.getPreferencesSync(ctx, { name: PRIVACY_STORE });
      const v = store.getSync(PRIVACY_VERSION_KEY, '');
      return typeof v === 'string' ? v : '';
    } catch (_) {
      return '';
    }
  }

  private acceptPrivacy(): void {
    const ctx = this.abilityContext();
    try {
      const store = preferences.getPreferencesSync(ctx, { name: PRIVACY_STORE });
      store.putSync(PRIVACY_VERSION_KEY, PRIVACY_VERSION);
      store.flush();
    } catch (_) {}
    this.enterApp(ctx);
  }

  private declinePrivacy(): void {
    try {
      void this.abilityContext().terminateSelf();
    } catch (_) {}
  }

  private enterApp(ctx: common.UIAbilityContext): void {
    MobileHost.initialize(ctx);
    if (BuildProfile.DEBUG) {
      webview.WebviewController.setWebDebuggingAccess(true);
    }
    this.privacyAccepted = true;
  }

  private openPrivacyWeb(): void {
    this.abilityContext().openLink(PRIVACY_URL).catch(() => {});
  }

  @Builder
  privacyConsent() {
    Column() {
      Text('隐私政策与用户协议')
        .fontSize(22)
        .fontWeight(FontWeight.Bold)
        .fontColor('#142033')
        .width('100%')
        .margin({ bottom: 12 })

      Scroll() {
        Column() {
          Text(PRIVACY_SUMMARY)
            .fontSize(14)
            .lineHeight(22)
            .fontColor('#1e293b')
            .width('100%')
            .margin({ bottom: 14 })

          Text(this.policyText || PRIVACY_SUMMARY)
            .fontSize(13)
            .lineHeight(21)
            .fontColor('#334155')
            .width('100%')
            .padding(14)
            .borderRadius(12)
            .backgroundColor('#f8fafc')
            .border({ width: 1, color: '#e2e8f0' })
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
      }
      .layoutWeight(1)
      .width('100%')
      .scrollBar(BarState.Auto)
      .align(Alignment.TopStart)

      Button('查看完整在线隐私政策')
        .fontSize(14)
        .fontColor('#215add')
        .backgroundColor(Color.Transparent)
        .width('100%')
        .height(40)
        .margin({ top: 10 })
        .onClick(() => { this.openPrivacyWeb(); })

      Row({ space: 12 }) {
        Button('不同意并退出')
          .layoutWeight(1)
          .height(46)
          .fontSize(15)
          .fontColor('#334155')
          .backgroundColor('#eef2f6')
          .onClick(() => { this.declinePrivacy(); })
        Button('同意并继续')
          .layoutWeight(1)
          .height(46)
          .fontSize(15)
          .fontColor('#ffffff')
          .backgroundColor('#215add')
          .onClick(() => { this.acceptPrivacy(); })
      }
      .width('100%')
      .margin({ top: 8 })
    }
    .width('100%')
    .height('100%')
    .padding({ top: 32, bottom: 24, left: 20, right: 20 })
    .backgroundColor('#ffffff')
  }

  @Builder
  appContent() {
    Stack() {
      Web({ src: 'https://yanjian.local/index.html', controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .databaseAccess(true)
        .fileAccess(false)
        .mixedMode(MixedMode.None)
        .multiWindowAccess(false)
        .keyboardAvoidMode(WebKeyboardAvoidMode.RESIZE_CONTENT)
        .javaScriptProxy({
          object: MobileHost.current as MobileHost,
          name: 'YanjianNative',
          methodList: [],
          asyncMethodList: ['postMessage'],
          controller: this.controller
        })
        .onPageBegin(() => {
          MobileHost.current?.attach(this.controller);
        })
        .onPageEnd(() => {
          MobileHost.current?.applyPendingTarget();
        })
        .onLoadIntercept((event) => {
          if (!event) return true;
          const url = event.data.getRequestUrl();
          if (/^https:\/\/yanjian\.local\/index\.html(?:#.*)?$/.test(url)) return false;
          if (url.startsWith('https://') || url.startsWith('zotero://') || url.startsWith('obsidian://')) {
            void (this.getUIContext().getHostContext() as common.UIAbilityContext).openLink(url).catch(() => {});
          }
          return true;
        })
        .onInterceptRequest((event) => {
          const response = new WebResourceResponse();
          if (!event) {
            response.setResponseCode(403);
            response.setReasonMessage('Forbidden');
            response.setResponseData('');
            return response;
          }
          const url = event.request.getRequestUrl();
          const prefix = 'https://yanjian.local/';
          const p = url.startsWith(prefix) ? url.slice(prefix.length) : '';
          if (!/^(index\.html|assets\/[A-Za-z0-9_.-]+)$/.test(p)) {
            response.setResponseCode(403);
            response.setReasonMessage('Forbidden');
            response.setResponseData('');
            return response;
          }
          try {
            const content = this.getUIContext().getHostContext()!.resourceManager.getRawFileContentSync('web/' + p);
            response.setResponseData(content.buffer);
            response.setResponseCode(200);
            response.setReasonMessage('OK');
            response.setResponseEncoding('utf-8');
            response.setResponseMimeType(p.endsWith('.html') ? 'text/html' : p.endsWith('.js') ? 'application/javascript' : p.endsWith('.css') ? 'text/css' : p.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream');
            response.setResponseHeader([
              { headerKey: 'Cache-Control', headerValue: 'no-store' },
              { headerKey: 'X-Content-Type-Options', headerValue: 'nosniff' }
            ]);
          } catch (_) {
            response.setResponseCode(404);
            response.setReasonMessage('Not Found');
            response.setResponseData('');
          }
          return response;
        })
        .onConsole((event) => {
          if (event) {
            hilog.info(0, 'YanjianWebConsole', '%{public}s', event.message.getMessage().slice(0, 300));
          }
          return true;
        })
        .width('100%')
        .height('100%')

      if (this.oauthVisible) {
        Column() {
          Row() {
            Text('登录 GitHub 授权')
              .fontSize(16)
              .fontWeight(FontWeight.Medium)
              .layoutWeight(1)
              .fontColor('#142033')
            Button('隐私政策')
              .fontSize(13)
              .fontColor('#215add')
              .backgroundColor(Color.Transparent)
              .margin({ right: 6 })
              .onClick(() => { this.openPrivacyWeb(); })
            Button('取消')
              .fontSize(14)
              .backgroundColor('#eef4fe')
              .fontColor('#215add')
              .onClick(() => { MobileHost.current?.cancelOAuth(); })
          }
          .width('100%')
          .height(52)
          .padding({ left: 16, right: 12 })
          .alignItems(VerticalAlign.Center)

          Web({ src: this.oauthUrl, controller: this.oauthController })
            .javaScriptAccess(true)
            .domStorageAccess(true)
            .fileAccess(false)
            .mixedMode(MixedMode.None)
            .onLoadIntercept((event) => {
              if (!event) return true;
              const u = event.data.getRequestUrl();
              return MobileHost.current ? MobileHost.current.shouldInterceptOAuth(u) : true;
            })
            .width('100%')
            .layoutWeight(1)
        }
        .width('100%')
        .height('100%')
        .backgroundColor('#ffffff')
        .zIndex(20)
      }
    }
    .width('100%')
    .height('100%')
  }

  build() {
    Stack() {
      if (this.privacyAccepted) {
        this.appContent()
      } else {
        this.privacyConsent()
      }
    }
    .width('100%')
    .height('100%')
  }
}
