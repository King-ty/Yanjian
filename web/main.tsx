import React from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { createWebPlatform } from '../lib/platform/index.ts';
import { createAppFacade } from '../lib/app/app-facade.ts';
import type { LifecyclePort } from '../lib/app/types.ts';
import { watchWebAppUpdates } from '../lib/platform/web-updates.ts';
import { createBrowserAppearance } from '../lib/platform/browser-appearance.ts';
import YanjianApp from '../components/yj-app.tsx';

const browserLifecycle: LifecyclePort = {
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

const facade = createAppFacade({
  platform: createWebPlatform(),
  storage: window.localStorage,
  sessionStorage: window.sessionStorage,
  configDefaults: {
    ownerRepo: import.meta.env.VITE_DEFAULT_REPO || '',
  },
  oauthBaseUrl: import.meta.env.BASE_URL,
  oauthOrigin: window.location.origin,
  lifecycle: browserLifecycle,
  watchUpdates: watchWebAppUpdates,
  navigateTo: (url) => window.location.assign(url),
  returnHash: () => '#inbox',
  persistStorage: async () => {
    if (navigator.storage?.persist) await navigator.storage.persist();
  },
});

import { withNoopNotificationApi } from '../lib/app/notification-coordinator.ts';
void facade.start();

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Missing #root');

const controller = Object.assign(withNoopNotificationApi(facade), appearance.api);

createRoot(rootEl).render(
  <React.StrictMode>
    <YanjianApp controller={controller} />
  </React.StrictMode>,
);
