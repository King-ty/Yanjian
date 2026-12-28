import React from 'react';
import { createRoot } from 'react-dom/client';
import '../web/style.css';
import { createIndexedDbStore } from '../lib/platform/web-store.ts';
import { createWorkspaceEvents } from '../lib/platform/events.ts';
import {
  createBridgeClient,
  BRIDGE_PROXY_NAME,
  BRIDGE_RESULT_EVENT,
  type BridgeCallFn,
} from '../lib/platform/mobile/bridge.ts';
import { createMobilePlatform } from '../lib/platform/mobile/platform.ts';
import { createMobileOAuthRunner } from '../lib/platform/mobile/oauth.ts';
import { createAppFacade } from '../lib/app/app-facade.ts';
import { createGitHubTransport } from '../lib/sync/github-transport.ts';
import { buildShareCandidate, extractSharedUrls } from '../lib/app/share-submit.ts';
import { createConnectionConfigStore } from '../lib/app/connection-config.ts';
import { createNotificationCoordinator } from '../lib/app/notification-coordinator.ts';
import { createBrowserAppearance } from '../lib/platform/browser-appearance.ts';
import { inboxWatchLabels } from '../lib/i18n/native.ts';
import type { LifecyclePort } from '../lib/app/types.ts';
import YanjianApp from '../components/yj-app.tsx';

const appLifecycle: LifecyclePort = {
  onForeground(cb) {
    const onVisible = () => {
      if (document.visibilityState === 'visible') cb();
    };
    window.addEventListener('online', onVisible);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onVisible);
      window.removeEventListener('focus', onVisible);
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
  await bridgeCall('appInfo');

  const events = createWorkspaceEvents();
  const workspace = createIndexedDbStore({
    dbName: 'yanjian-mobile-local-v1',
    events: {
      announce: () => events.announce(),
      subscribe: (fn) => events.subscribe(fn),
    },
  });

  const qaRepo = (__YANJIAN_QA_REPO__ || '').trim();
  const qaRepoIdRaw = (__YANJIAN_QA_REPO_ID__ || '').trim();
  const qaRepoId =
    qaRepoIdRaw && Number.isSafeInteger(Number(qaRepoIdRaw))
      ? Number(qaRepoIdRaw)
      : undefined;

  const configDefaults = {
    ownerRepo: qaRepo || '',
    gatewayUrl:
      import.meta.env.VITE_GATEWAY_URL ||
      'https://research-desk.yanjian-lab.workers.dev',
  };
  const connectionStore = createConnectionConfigStore(
    window.localStorage,
    configDefaults,
  );
  if (qaRepo) {
    connectionStore.setConnection({
      ownerRepo: qaRepo,
      branch: 'main',
      ...(qaRepoId !== undefined ? { expectedRepoId: qaRepoId } : {}),
    });
  }

  const { platform, flushCredentials } = await createMobilePlatform({
    workspace,
    bridgeCall,
    storage: window.localStorage,
    configDefaults,
    ...(qaRepo ? { qaAllowedRepo: qaRepo } : {}),
  });

  const baseOAuthRunner = createMobileOAuthRunner({
    bridgeCall,
    fetchImpl: platform.fetch,
    flushCredentials,
    navigateHash: (h) => {
      window.location.hash = h;
    },
  });
  const oauthFlowRunner = qaRepo
    ? (o: Parameters<typeof baseOAuthRunner>[0]) =>
        baseOAuthRunner({
          ...o,
          applyResult: (r) =>
            o.applyResult({
              ...r,
              ownerRepo: qaRepo,
              branch: 'main',
              ...(qaRepoId !== undefined ? { expectedRepoId: qaRepoId } : {}),
            }),
        })
    : baseOAuthRunner;

  const submitSharedUrlImpl = async (urlRaw: string, note = ''): Promise<void> => {
    const token = platform.credentials.read('github').token;
    if (!token) throw new Error('请先登录 GitHub 后再投递链接');
    const cs = createConnectionConfigStore(window.localStorage);
    const conn = cs.getConnection();
    if (!conn.ownerRepo) throw new Error('尚未配置数据仓库');
    const transport = createGitHubTransport({
      ownerRepo: conn.ownerRepo,
      token,
      fetchImpl: (input, init) => platform.fetch(input, init),
    });
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const built = buildShareCandidate(urlRaw, note);
      try {
        await transport.createImmutableInboxFile({
          branch: conn.branch || 'main',
          path: built.path,
          text: built.text,
          opId: crypto.randomUUID(),
        });
        return;
      } catch (err) {
        lastErr = err;
        if (
          !err ||
          typeof err !== 'object' ||
          (err as { status?: number }).status !== 409
        )
          throw err;
      }
    }
    throw lastErr;
  };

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
      if (navigateToInbox) window.location.hash = '#inbox';
      const urls = await facade.consumeSharedUrls();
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
