import { webview } from '@kit.ArkWeb';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { common } from '@kit.AbilityKit';
import { MobileHost } from '../host/MobileHost';
import BuildProfile from 'BuildProfile';

@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private oauthController: webview.WebviewController = new webview.WebviewController();
  @StorageLink('oauthVisible') oauthVisible: boolean = false;
  @StorageLink('oauthUrl') oauthUrl: string = '';

  aboutToAppear(): void {
    if (BuildProfile.DEBUG) {
      webview.WebviewController.setWebDebuggingAccess(true);
    }
    MobileHost.initialize(this.getUIContext().getHostContext() as common.UIAbilityContext);
  }

  build() {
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
}
