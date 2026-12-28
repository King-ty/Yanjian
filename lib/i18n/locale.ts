export const SUPPORTED_LOCALES = ['zh-CN', 'en'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export type LanguagePreference = 'auto' | Locale;

export function languagePreference(raw: unknown): LanguagePreference {
  if (raw === 'auto') return 'auto';
  if (raw === 'zh' || raw === 'zh-CN' || raw === 'zh-Hans') return 'zh-CN';
  if (raw === 'en') return 'en';
  return 'auto';
}

export function resolveLocale(
  preference: LanguagePreference,
  languages: readonly string[] = [],
): Locale {
  if (preference === 'zh-CN' || preference === 'en') return preference;
  for (const raw of languages) {
    const lang = String(raw || '')
      .toLowerCase()
      .replace(/_/g, '-')
      .split(/[.@]/)[0];
    if (lang === 'zh' || lang.startsWith('zh-')) return 'zh-CN';
    if (lang === 'en' || lang.startsWith('en-')) return 'en';
  }
  return languages.length > 0 ? 'en' : 'zh-CN';
}
