import { useSyncExternalStore } from 'react';
import { useController } from './controller-context.tsx';
import type { AppearanceViewState } from '@/lib/app/appearance-coordinator.ts';
import type { Locale } from '@/lib/i18n/locale.ts';
import type { TrFn } from '@/lib/i18n/index.ts';
import type { ResolvedTheme } from '@/lib/app/appearance-coordinator.ts';

export function useAppearance(): AppearanceViewState & {
  setLanguagePreference: (p: AppearanceViewState['language']) => void;
  setThemePreference: (p: AppearanceViewState['theme']) => void;
} {
  const controller = useController();
  const state = useSyncExternalStore(
    controller.observeAppearance,
    controller.getAppearanceState,
    controller.getAppearanceState,
  );
  return {
    ...state,
    setLanguagePreference: (p) => controller.setLanguagePreference(p),
    setThemePreference: (p) => controller.setThemePreference(p),
  };
}

export function useI18n(): {
  tr: TrFn;
  locale: Locale;
  resolvedTheme: ResolvedTheme;
  dateLocale: string;
} {
  const s = useAppearance();
  return {
    tr: s.tr,
    locale: s.locale,
    resolvedTheme: s.resolvedTheme,
    dateLocale: s.locale === 'en' ? 'en-US' : 'zh-CN',
  };
}
