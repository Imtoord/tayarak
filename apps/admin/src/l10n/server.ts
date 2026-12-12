import { cookies } from 'next/headers';
import { documentAttributes, formatDate, formatMoney, formatNumber, LOCALE_COOKIE, readLocale, THEME_COOKIE, translator } from './l10n.mjs';

/** The kept choices of this request (server components and metadata). */
export async function preferences() {
  const jar = await cookies();
  return documentAttributes(jar.get(LOCALE_COOKIE)?.value, jar.get(THEME_COOKIE)?.value);
}
/** For server components: the same helpers as useI18n(). */
export async function serverI18n() {
  const locale = readLocale((await preferences()).lang);
  return { locale, t: translator(locale), money: (p: number) => formatMoney(locale, p), number: (v: number, o?: Intl.NumberFormatOptions) => formatNumber(locale, v, o), date: (v: string | number | Date, preset?: Parameters<typeof formatDate>[2]) => formatDate(locale, v, preset) };
}
