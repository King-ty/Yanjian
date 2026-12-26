import React from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { createWebPlatform } from '../lib/platform/index.ts';
import { createAppFacade } from '../lib/app/app-facade.ts';
import type { LifecyclePort } from '../lib/app/types.ts';
import { watchWebAppUpdates } from '../lib/platform/web-updates.ts';
import YanjianApp from '../components/yj-app.tsx';

const browserLifecycle: LifecyclePort = {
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

// Composition root: the ONLY place wiring import.meta.env and browser globals into core.
const facade = createAppFacade({
  platform: createWebPlatform(),
  storage: window.localStorage,
  sessionStorage: window.sessionStorage,
  configDefaults: {
    ownerRepo: import.meta.env.VITE_DEFAULT_REPO || '',
    gatewayUrl: import.meta.env.VITE_GATEWAY_URL || '',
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

createRoot(rootEl).render(
  <React.StrictMode>
    <YanjianApp controller={withNoopNotificationApi(facade)} />
  </React.StrictMode>,
);
