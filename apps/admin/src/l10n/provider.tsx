'use client';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { type Args, type DatePreset, directionOf, formatDate, formatMoney, formatNumber, formatSignedMoney, LOCALE_COOKIE, type Locale, preferenceCookie, readLocale, readTheme, THEME_COOKIE, type Theme, translate } from './l10n.mjs';

export type I18n = {
  locale: Locale; theme: Theme; dir: 'rtl' | 'ltr';
  /** The text in the language; see l10n.mjs. */
  t: (text: string, args?: Args) => string;
  /** Piasters as pounds, "12.50 ج.م" or "EGP 12.50". */
  money: (piasters: number) => string;
  /** The same for a net or a balance, which may be below zero. */
  signedMoney: (piasters: number) => string;
  number: (value: number, options?: Intl.NumberFormatOptions) => string;
  /** A date and time in Cairo. */
  date: (value: string | number | Date, preset?: DatePreset) => string;
  setLocale: (locale: Locale) => void;
  setTheme: (theme: Theme) => void;
};
const Context = createContext<I18n | null>(null);
const keep = (name: string, value: string) => { document.cookie = preferenceCookie(name, value, location.protocol === 'https:'); };

/**
 * The language and theme the server read from the cookies (layout.tsx), so the first paint is already right. A change
 * is applied in place and kept in the cookie; the page is not reloaded, because a reload signs the person out.
 */
export default function I18nProvider({ locale: first, theme: firstTheme, children }: { locale: Locale; theme: Theme; children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readLocale(first)), [theme, setThemeState] = useState<Theme>(readTheme(firstTheme));
  const setLocale = useCallback((next: Locale) => {
    const value = readLocale(next); keep(LOCALE_COOKIE, value);
    document.documentElement.lang = value; document.documentElement.dir = directionOf(value);
    setLocaleState(value);
  }, []);
  const setTheme = useCallback((next: Theme) => {
    const value = readTheme(next); keep(THEME_COOKIE, value);
    document.documentElement.dataset.theme = value;
    setThemeState(value);
  }, []);
  const value = useMemo<I18n>(() => ({
    locale, theme, dir: directionOf(locale), setLocale, setTheme,
    t: (text, args) => translate(locale, text, args),
    money: piasters => formatMoney(locale, piasters),
    signedMoney: piasters => formatSignedMoney(locale, piasters),
    number: (value, options) => formatNumber(locale, value, options),
    date: (value, preset) => formatDate(locale, value, preset),
  }), [locale, theme, setLocale, setTheme]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useI18n(): I18n {
  const value = useContext(Context);
  if (!value) throw new Error('I18nProvider is required');
  return value;
}
/** Just the translator, for components that need nothing else. */
export const useT = () => useI18n().t;
