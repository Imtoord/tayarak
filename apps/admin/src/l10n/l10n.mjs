/**
 * Arabic and English for the portal (roadmap F10.12, F13.1), the same way the phone apps do it
 * (packages/tayarak_api/lib/l10n.dart).
 *
 * The Arabic text is the key. Code writes `t('مفيش طلبات')`; in English the text comes from the English map
 * (src/l10n/en/*.mjs), in Arabic it is returned as written. Variable parts are named placeholders, never template
 * literals: `t('باقي {count} طلب', { count })`, so that the key is a fixed string the English map can hold.
 *
 * Helpers in src/app/*.mjs keep returning Arabic (their tests read Arabic) and build variable text with
 * `fill('… {name} …', { name })`. The screen passes what they return through `t`, which finds the key, or, for text
 * built with `fill`, the template it was built from: `t('باقي 3 طلب')` gives "3 orders left". The values put into a
 * template are translated the same way, so an amount or a status inside a sentence follows the language too.
 *
 * Arabic stays the default. The choice is kept in a cookie, so the server renders the first paint in that language.
 */
import { english } from './en/index.mjs';

export const LOCALE_COOKIE = 'tayarak_lang';
export const THEME_COOKIE = 'tayarak_theme';
export const locales = ['ar', 'en'];
export const themes = ['system', 'light', 'dark'];
/** A year; the choice is not personal data and the cookie is sent only to this portal. */
export const PREFERENCE_MAX_AGE = 60 * 60 * 24 * 365;

/** 'en' only when asked for; everything else (missing, damaged, another language) is Arabic. */
export const readLocale = value => value === 'en' ? 'en' : 'ar';
/** 'light' or 'dark' when asked for; otherwise follow the device. */
export const readTheme = value => value === 'light' || value === 'dark' ? value : 'system';
export const directionOf = locale => readLocale(locale) === 'en' ? 'ltr' : 'rtl';

/** The attributes of <html> for the kept choices: language, direction and theme, so the first paint is right. */
export function documentAttributes(localeCookie, themeCookie) {
  const lang = readLocale(localeCookie), theme = readTheme(themeCookie);
  return { lang, dir: directionOf(lang), 'data-theme': theme };
}
/** The Set-Cookie value written by the switches (from the browser, so not HttpOnly; nothing secret is in it). */
export function preferenceCookie(name, value, secure = false) {
  if (name !== LOCALE_COOKIE && name !== THEME_COOKIE) throw new Error('Unknown preference');
  const kept = name === LOCALE_COOKIE ? readLocale(value) : readTheme(value);
  return `${name}=${kept}; Path=/; Max-Age=${PREFERENCE_MAX_AGE}; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export { arabic, fill, keepArabic, msg } from './text.mjs';
import { fill } from './text.mjs';

const placeholder = /\{(\w+)\}/g;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const numeric = /^(count|n|\w+Count|amount|value|average|minutes|hours|days|seconds|ms|km|pct|percent|max|min|total|places|age|qty|removed)$/;
const number = '([\\u2066-\\u2069]*[-+\\u2212]?\\d[\\d.,\\u066b\\u066c\\u00a0]*%?[\\u2066-\\u2069]*)';
let templates = null;
function compiled() {
  if (templates) return templates;
  templates = [];
  for (const [key, value] of Object.entries(english)) {
    const names = [...key.matchAll(placeholder)].map(match => match[1]);
    if (!names.length) continue;
    const literal = key.replace(placeholder, '');
    if (!literal.trim()) continue;
    // Only templates that cannot match just any text are used to recognise built text: some words around the values,
    // or values that are all numbers. A key like 'من {from}' still works when called as t('من {from}', { from }).
    const letters = literal.replace(/[^\u0600-\u06FFA-Za-z]/g, '').length;
    if (letters < 4 && !names.every(name => numeric.test(name))) continue;
    // A count is a number, so '{count} طلب' cannot swallow a shop called "اسم طلب".
    const source = key.split(placeholder).map((part, index) => index % 2 ? (numeric.test(part) ? number : '([\\s\\S]+?)') : escape(part)).join('');
    templates.push({ pattern: new RegExp(`^${source}$`), names, value, weight: literal.length });
  }
  // The most specific template wins: '{count} طلب اتسلم' before '{count} طلب'.
  templates.sort((a, b) => b.weight - a.weight);
  return templates;
}
const remembered = new Map();
function toEnglish(text, depth) {
  const exact = english[text];
  if (exact !== undefined) return exact;
  if (depth > 3 || !/[\u0600-\u06FF]/.test(text)) return text;
  if (remembered.has(text)) return remembered.get(text);
  let result = text;
  for (const template of compiled()) {
    const match = template.pattern.exec(text);
    if (!match) continue;
    const args = {};
    template.names.forEach((name, index) => { args[name] = toEnglish(match[index + 1], depth + 1); });
    result = fill(template.value, args);
    break;
  }
  if (remembered.size > 5000) remembered.clear();
  remembered.set(text, result);
  return result;
}
/**
 * The text in the language: Arabic as written, or its English. Text without English (a shop's name, a person's note)
 * comes back unchanged. Values given in `args` are translated the same way before they are put in.
 */
export function translate(locale, text, args) {
  if (typeof text !== 'string') return text;
  if (readLocale(locale) !== 'en') return fill(text, args);
  if (!args) return toEnglish(text, 0);
  const english = {};
  for (const [name, value] of Object.entries(args)) english[name] = typeof value === 'string' ? toEnglish(value, 1) : value;
  return fill(toEnglish(text, 0), english);
}
/** A translator bound to one language. */
export const translator = locale => (text, args) => translate(locale, text, args);
/** True when the text (a key or the result of `fill`) has English. For tests. */
export const hasEnglish = text => toEnglish(text, 0) !== text || !/[\u0600-\u06FF]/.test(text);
export const englishTexts = () => ({ ...english });

// Numbers keep Latin digits in Arabic too, as the portal always has; Egypt's time zone for every date and time.
const numberTag = locale => readLocale(locale) === 'en' ? 'en-US' : 'ar-EG-u-nu-latn';
const dateTag = locale => readLocale(locale) === 'en' ? 'en-GB' : 'ar-EG-u-nu-latn';
const formats = new Map();
const cachedFormat = (kind, tag, options) => {
  const key = `${kind}|${tag}|${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) { format = kind === 'n' ? new Intl.NumberFormat(tag, options) : new Intl.DateTimeFormat(tag, options); formats.set(key, format); }
  return format;
};
export const formatNumber = (locale, value, options = {}) => cachedFormat('n', numberTag(locale), options).format(value);
/** Common date shapes; any Intl options also work. Times are Cairo's unless a timeZone is given. */
export const datePresets = {
  dateTime: { dateStyle: 'medium', timeStyle: 'short' },
  dateTimeSeconds: { dateStyle: 'medium', timeStyle: 'medium' },
  shortDateTime: { dateStyle: 'short', timeStyle: 'short' },
  shortDateTimeSeconds: { dateStyle: 'short', timeStyle: 'medium' },
  time: { timeStyle: 'short' },
  date: { dateStyle: 'medium' },
  dayMonthTime: { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' },
};
export function formatDate(locale, value, preset = 'dateTime') {
  const options = typeof preset === 'string' ? datePresets[preset] ?? datePresets.dateTime : preset;
  const date = value instanceof Date ? value : new Date(value);
  return cachedFormat('d', dateTag(locale), { timeZone: 'Africa/Cairo', ...options }).format(date);
}
const pounds = piasters => {
  if (!Number.isSafeInteger(piasters) || piasters < 0 || piasters > 2147483647) throw new RangeError('Invalid amount');
  return `${Math.floor(piasters / 100)}.${String(piasters % 100).padStart(2, '0')}`;
};
const inPounds = (locale, amount) => readLocale(locale) === 'en' ? `EGP ${amount}` : fill('{amount} ج.م', { amount });
/** Piasters as Egyptian pounds: "12.50 ج.م" or "EGP 12.50". The amount is checked as egp() checks it. */
export const formatMoney = (locale, piasters) => inPounds(locale, pounds(piasters));
/**
 * A net or a balance, which may be below zero: "-20.00 ج.م" or "EGP -20.00". A price or a payment uses formatMoney,
 * which refuses a minus. The number is isolated (U+2066, U+2069), or right-to-left text would show it as "20.00-".
 */
export const formatSignedMoney = (locale, piasters) => piasters < 0 ? inPounds(locale, `\u2066-${pounds(-piasters)}\u2069`) : formatMoney(locale, piasters);
