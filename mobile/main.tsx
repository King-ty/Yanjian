import React from 'react';
import { createShallowReader } from '../lib/sync/shallow-download.ts';
import { createRoot } from 'react-dom/client';
import '../web/style.css';
import { createDeviceWorkspace } from '../lib/platform/device-workspace.ts';
import {
  createBridgeClient,
  BRIDGE_PROXY_NAME,
  BRIDGE_RESULT_EVENT,
  type BridgeCallFn,
} from '../lib/platform/mobile/bridge.ts';
import { copyCheckText } from '../lib/platform/check-clipboard.ts';
import { createMobilePlatform } from '../lib/platform/mobile/platform.ts';
import { createMobileOAuthRunner } from '../lib/platform/mobile/oauth.ts';
import { bindQaConnection } from '../lib/platform/mobile/qa-connection.ts';
import { createAppFacade } from '../lib/app/app-facade.ts';
import { createShareSubmitRunner, extractSharedUrls } from '../lib/app/share-submit.ts';
import { createConnectionConfigStore } from '../lib/app/connection-config.ts';
import { createNotificationCoordinator } from '../lib/app/notification-coordinator.ts';
import { createBrowserAppearance } from '../lib/platform/browser-appearance.ts';
import { inboxWatchLabels } from '../lib/i18n/native.ts';
import type { LifecyclePort } from '../lib/app/types.ts';
import YanjianApp from '../components/yj-app.tsx';

const appLifecycle: LifecyclePort = {
  isForeground: () => document.visibilityState === 'visible',
  onForeground(cb) {
    const onVisible = () => {
      if (document.visibilityState === 'visible') cb();
    };
    const onReturn = (event: PageTransitionEvent) => {
      if (event.persisted) onVisible();
    };
    window.addEventListener('pageshow', onReturn);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('pageshow', onReturn);
      document.removeEventListener('visibilitychange', onVisible);
    };
  },
  onHidden(cb) {
    const onHiddenChange = () => {
      if (document.visibilityState === 'hidden') cb();
    };
    document.addEventListener('visibilitychange', onHiddenChange);
    return () => document.removeEventListener('visibilitychange', onHiddenChange);
  },
};

async function main() {
  const appearance = createBrowserAppearance({
    storage: window.localStorage,
    win: {
      languages: navigator.languages || [navigator.language],
      matchMedia: (q) => window.matchMedia(q),
      addEventListener: (t, fn) => window.addEventListener(t, fn),
      removeEventListener: (t, fn) => window.removeEventListener(t, fn),
    },
    doc: document,
  });

  const nativeObj = (
    window as unknown as { YanjianNative?: { postMessage?: (s: string) => void } }
  ).YanjianNative;
  if (!nativeObj || typeof nativeObj.postMessage !== 'function') {
    throw new Error('未检测到原生桥（YanjianNative），请在研笺手机 App 内打开。');
  }
  const client = createBridgeClient({
    postMessage: (raw) => nativeObj.postMessage!(raw),
    subscribe: (fn) => {
      const handler = (e: Event) => fn((e as CustomEvent).detail);
      window.addEventListener(BRIDGE_RESULT_EVENT, handler);
      return () => window.removeEventListener(BRIDGE_RESULT_EVENT, handler);
    },
  });
  const bridgeCall: BridgeCallFn = (command, args, opts) =>
    client.call(command, args, opts);
  const info = (await bridgeCall('appInfo')) as { platform?: string; version?: string };

  const workspaceFor = (key: string) =>
    createDeviceWorkspace('yanjian-mobile-local-v1', window.localStorage, key);
  const workspace = workspaceFor('');

  const qaRepo = (__YANJIAN_QA_REPO__ || '').trim();
  const qaRepoIdRaw = (__YANJIAN_QA_REPO_ID__ || '').trim();
  const qaRepoId =
    qaRepoIdRaw && Number.isSafeInteger(Number(qaRepoIdRaw))
      ? Number(qaRepoIdRaw)
      : undefined;

  const configDefaults = {
    ownerRepo: qaRepo || '',
  };
  const connectionStore = createConnectionConfigStore(
    window.localStorage,
    configDefaults,
  );
  const qaConnection = qaRepo
    ? bindQaConnection(window.localStorage, connectionStore, {
        ownerRepo: qaRepo,
        branch: __YANJIAN_QA_BRANCH__.trim(),
        ...(qaRepoId !== undefined ? { expectedRepoId: qaRepoId } : {}),
      })
    : undefined;

  const { platform, flushCredentials } = await createMobilePlatform({
    workspace,
    bridgeCall,
    storage: window.localStorage,
    configDefaults,
    ...(qaRepo ? { qaAllowedRepo: qaRepo } : {}),
  });

  platform.workspaceFor = workspaceFor;
  if (
    info.platform === 'android' ||
    info.platform === 'ios' ||
    info.platform === 'harmonyos'
  ) {
    platform.clientInfo = {
      platform: info.platform,
      version: info.version || '',
      copy: copyCheckText,
    };
    platform.shallowReader = (opts) =>
      createShallowReader(
        opts,
        qaRepo
          ? (summary) => {
              document.documentElement.dataset.qaShallow = JSON.stringify(summary);
            }
          : undefined,
      );
  }
  const baseOAuthRunner = createMobileOAuthRunner({
    bridgeCall,
    fetchImpl: platform.fetch,
    flushCredentials,
    navigateHash: (h) => {
      window.location.hash = h;
    },
  });
  const oauthFlowRunner = qaConnection
    ? (o: Parameters<typeof baseOAuthRunner>[0]) =>
        baseOAuthRunner({
          ...o,
          applyResult: (r) =>
            o.applyResult({
              ...r,
              ...qaConnection(),
            }),
        })
    : baseOAuthRunner;

  const submitSharedUrlImpl = createShareSubmitRunner({
    token: () => platform.credentials.read('github').token,
    connection: () => connectionStore.getConnection(),
    fetchImpl: (input, init) => platform.fetch(input, init),
  });

  const facade = createAppFacade({
    platform,
    storage: window.localStorage,
    sessionStorage: window.sessionStorage,
    configDefaults,
    oauthBaseUrl: '/Yanjian/',
    oauthOrigin: 'https://king-ty.github.io',
    oauthFlowRunner,
    lifecycle: appLifecycle,
    returnHash: () => '#inbox',
    consumeSharedRunner: async () =>
      extractSharedUrls(await bridgeCall('share.consume', {})),
    shareSubmitRunner: submitSharedUrlImpl,
  });

  let drainingShared = false;
  const drainSharedNow = async (navigateToInbox: boolean): Promise<void> => {
    if (drainingShared) return;
    drainingShared = true;
    try {
      const urls = await facade.consumeSharedUrls();
      if (navigateToInbox && urls.length) window.location.hash = '#inbox';
      for (const u of urls) {
        try {
          await submitSharedUrlImpl(u);
        } catch {
          // Continue remaining shared links on per-item failure.
        }
      }
    } catch {
      // Bridge transient errors are retried on next event/poll.
    } finally {
      drainingShared = false;
    }
  };
  window.addEventListener('yanjian-share-arrived', () => {
    void drainSharedNow(true);
  });
  window.addEventListener('pageshow', () => {
    void drainSharedNow(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void drainSharedNow(false);
  });

  void facade.start();
  const rootEl = document.getElementById('root');
  if (!rootEl) throw new Error('Missing #root');
  const notifyCoord = createNotificationCoordinator({
    port: platform.notifications!,
    backgroundChecks: info.platform !== 'ios',
    storage: window.localStorage,
    getRepoConfig: () => {
      const c = connectionStore.getConnection();
      return {
        ownerRepo: c.ownerRepo || '',
        branch: c.branch || 'main',
        ...(c.expectedRepoId !== undefined ? { expectedRepoId: c.expectedRepoId } : {}),
      };
    },
    getLabels: () => inboxWatchLabels(appearance.api.getAppearanceState().tr),
  });
  notifyCoord.start();
  let watchWorkspace = facade.getState().workspaceKey;
  facade.subscribe(() => {
    const key = facade.getState().workspaceKey;
    if (key === watchWorkspace) return;
    watchWorkspace = key;
    void notifyCoord.start();
  });
  let lastLabelLocale = appearance.api.getAppearanceState().locale;
  appearance.api.observeAppearance(() => {
    const cur = appearance.api.getAppearanceState().locale;
    if (cur !== lastLabelLocale) {
      lastLabelLocale = cur;
      void notifyCoord.start();
    }
  });
  const controller = Object.assign(facade, notifyCoord.api, appearance.api);

  createRoot(rootEl).render(
    <React.StrictMode>
      <YanjianApp controller={controller} />
    </React.StrictMode>,
  );
}

void main().catch((err) => {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;
  rootEl.textContent = '';
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.className =
    'm-4 rounded-xl border border-yj-line bg-yj-surface p-4 text-sm text-yj-ink';
  const isEn = document.documentElement.lang === 'en';
  box.textContent =
    (isEn
      ? 'Mobile bridge not ready; no local data was changed: '
      : '手机接口尚未就绪，未改动任何本地数据：') +
    (err instanceof Error ? err.message : String(err));
  rootEl.appendChild(box);
});
