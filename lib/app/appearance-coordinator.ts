import { languagePreference, resolveLocale } from '../i18n/locale.ts';
import type { LanguagePreference, Locale } from '../i18n/locale.ts';
import { createI18n } from '../i18n/index.ts';
import type { TrFn } from '../i18n/index.ts';

export type ThemePreference = 'auto' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export function themePreference(raw: unknown): ThemePreference {
  if (raw === 'light' || raw === 'dark') return raw;
  return 'auto';
}

export function resolveTheme(
  preference: ThemePreference,
  systemDark: boolean,
): ResolvedTheme {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return systemDark ? 'dark' : 'light';
}

export interface AppearanceSettings {
  language: LanguagePreference;
  theme: ThemePreference;
}

export interface AppearanceViewState {
  language: LanguagePreference;
  theme: ThemePreference;
  locale: Locale;
  resolvedTheme: ResolvedTheme;
  storageError: boolean;
  tr: TrFn;
}

export interface AppearanceApi {
  getAppearanceState(): AppearanceViewState;
  observeAppearance(listener: () => void): () => void;
  setLanguagePreference(preference: LanguagePreference): void;
  setThemePreference(preference: ThemePreference): void;
  refreshAppearance(): void;
}

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export const APPEARANCE_STORAGE_KEY = 'yanjian.appearance.v1';
const DEFAULT_SETTINGS: AppearanceSettings = { language: 'auto', theme: 'auto' };

function normalizeSettings(raw: unknown): AppearanceSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return { ...DEFAULT_SETTINGS };
  const r = raw as Record<string, unknown>;
  return {
    language: languagePreference(r.language),
    theme: themePreference(r.theme),
  };
}

export function createAppearanceCoordinator(deps: {
  storage: StorageLike;
  getSystemLanguages: () => readonly string[];
  isSystemDark: () => boolean;
}) {
  let settings: AppearanceSettings = { ...DEFAULT_SETTINGS };
  let storageError = false;
  try {
    const raw = deps.storage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw) settings = normalizeSettings(JSON.parse(raw));
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }

  const listeners = new Set<() => void>();
  const trCache = new Map<Locale, TrFn>();
  const trFor = (locale: Locale): TrFn => {
    const hit = trCache.get(locale);
    if (hit) return hit;
    const fn = createI18n(locale).tr;
    trCache.set(locale, fn);
    return fn;
  };

  const buildSnapshot = (): AppearanceViewState => ({
    language: settings.language,
    theme: settings.theme,
    locale: resolveLocale(settings.language, deps.getSystemLanguages()),
    resolvedTheme: resolveTheme(settings.theme, deps.isSystemDark()),
    storageError,
    tr: trFor(resolveLocale(settings.language, deps.getSystemLanguages())),
  });

  let snapshot: AppearanceViewState = buildSnapshot();

  const refreshSnapshot = (emit: boolean) => {
    const next = buildSnapshot();
    if (
      next.language === snapshot.language &&
      next.theme === snapshot.theme &&
      next.locale === snapshot.locale &&
      next.resolvedTheme === snapshot.resolvedTheme &&
      next.storageError === snapshot.storageError &&
      next.tr === snapshot.tr
    ) {
      return;
    }
    snapshot = next;
    if (emit) for (const fn of Array.from(listeners)) fn();
  };

  const persist = () => {
    try {
      deps.storage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(settings));
      storageError = false;
    } catch {
      storageError = true;
    }
  };

  const api: AppearanceApi = {
    getAppearanceState: () => snapshot,
    observeAppearance(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setLanguagePreference(preference) {
      settings = { ...settings, language: languagePreference(preference) };
      persist();
      refreshSnapshot(true);
    },
    setThemePreference(preference) {
      settings = { ...settings, theme: themePreference(preference) };
      persist();
      refreshSnapshot(true);
    },
    refreshAppearance() {
      refreshSnapshot(true);
    },
  };

  return { api };
}
