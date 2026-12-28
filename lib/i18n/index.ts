import { createInstance } from 'i18next';
import { zhCommon } from './messages/zh/common.ts';
import { zhInbox } from './messages/zh/inbox.ts';
import { zhLibrary } from './messages/zh/library.ts';
import { zhStats } from './messages/zh/stats.ts';
import { zhSettings } from './messages/zh/settings.ts';
import { zhPlugin } from './messages/zh/plugin.ts';
import { enCommon } from './messages/en/common.ts';
import { enInbox } from './messages/en/inbox.ts';
import { enLibrary } from './messages/en/library.ts';
import { enStats } from './messages/en/stats.ts';
import { enSettings } from './messages/en/settings.ts';
import { enPlugin } from './messages/en/plugin.ts';
import type { Locale } from './locale.ts';

export const zhMessages = {
  ...zhCommon,
  ...zhInbox,
  ...zhLibrary,
  ...zhStats,
  ...zhSettings,
  ...zhPlugin,
};

export type MessageKey = keyof typeof zhMessages;

export const enMessages: Record<MessageKey, string> = {
  ...enCommon,
  ...enInbox,
  ...enLibrary,
  ...enStats,
  ...enSettings,
  ...enPlugin,
};

export type TrValues = Record<string, string | number>;
export type TrFn = (key: MessageKey, values?: TrValues) => string;

export interface I18n {
  locale: Locale;
  tr: TrFn;
  dateLocale: string;
}

export function createI18n(locale: Locale): I18n {
  const instance = createInstance();
  void instance.init({
    lng: locale,
    fallbackLng: 'zh-CN',
    supportedLngs: ['zh-CN', 'en'],
    resources: {
      'zh-CN': { translation: zhMessages },
      en: { translation: enMessages },
    },
    keySeparator: false,
    nsSeparator: false,
    initAsync: false,
    interpolation: { escapeValue: false },
    returnEmptyString: false,
  });
  const tr: TrFn = (key, values) =>
    String(instance.t(key, values ? { ...values } : {}));
  return {
    locale,
    tr,
    dateLocale: locale === 'en' ? 'en-US' : 'zh-CN',
  };
}

export function hasMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(zhMessages, key);
}
