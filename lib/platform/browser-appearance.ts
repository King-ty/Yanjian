import { createAppearanceCoordinator } from '../app/appearance-coordinator.ts';
import type { AppearanceApi } from '../app/appearance-coordinator.ts';
import { applyLocaleDom, applyThemeDom, THEME_QUERY } from './theme-dom.ts';
import type { ThemeDocumentLike } from './theme-dom.ts';

interface MediaQueryLike {
  matches: boolean;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface AppearanceWindowLike {
  languages: readonly string[];
  matchMedia?: (query: string) => MediaQueryLike;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export function createBrowserAppearance(deps: {
  storage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
  win: AppearanceWindowLike;
  doc: ThemeDocumentLike;
}): { api: AppearanceApi; dispose(): void } {
  const mql = deps.win.matchMedia ? deps.win.matchMedia(THEME_QUERY) : undefined;
  const coord = createAppearanceCoordinator({
    storage: deps.storage,
    getSystemLanguages: () => deps.win.languages,
    isSystemDark: () => (mql ? mql.matches : false),
  });

  const syncDom = () => {
    const s = coord.api.getAppearanceState();
    applyThemeDom(s.resolvedTheme, deps.doc);
    applyLocaleDom(s.locale, deps.doc);
    if (deps.doc.title !== undefined) deps.doc.title = s.tr('研笺 · Research Inbox');
  };

  const onSystemChange = () => {
    coord.api.refreshAppearance();
    syncDom();
  };

  const stopObs = coord.api.observeAppearance(syncDom);
  mql?.addEventListener?.('change', onSystemChange);
  deps.win.addEventListener?.('languagechange', onSystemChange);
  syncDom();

  return {
    api: coord.api,
    dispose() {
      stopObs();
      mql?.removeEventListener?.('change', onSystemChange);
      deps.win.removeEventListener?.('languagechange', onSystemChange);
    },
  };
}
