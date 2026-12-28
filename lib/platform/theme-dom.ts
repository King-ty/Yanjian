import type { ResolvedTheme } from '../app/appearance-coordinator.ts';
import type { Locale } from '../i18n/locale.ts';

export const THEME_QUERY = '(prefers-color-scheme: dark)';
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#215add',
  dark: '#0f1522',
};

export interface ThemeDocumentLike {
  documentElement: {
    lang: string;
    classList: {
      toggle(token: string, force?: boolean): boolean | void;
      add?(token: string): void;
    };
    style: { colorScheme: string };
  };
  title?: string;
  querySelector?(
    selector: string,
  ): { setAttribute(name: string, value: string): void } | null;
}

export function applyThemeDom(
  resolved: ResolvedTheme,
  doc: ThemeDocumentLike = globalThis.document as unknown as ThemeDocumentLike,
): void {
  const root = doc.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  if (resolved === 'light') root.classList.add?.('light');
  else root.classList.toggle('light', false);
  root.style.colorScheme = resolved;
  const meta = doc.querySelector?.('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[resolved]);
}

export function applyLocaleDom(
  locale: Locale,
  doc: ThemeDocumentLike = globalThis.document as unknown as ThemeDocumentLike,
): void {
  doc.documentElement.lang = locale;
}
