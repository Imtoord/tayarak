import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arabic, directionOf, documentAttributes, fill, formatDate, formatMoney, formatNumber, formatSignedMoney, LOCALE_COOKIE, preferenceCookie, readLocale, readTheme, THEME_COOKIE, translate, translator } from '../src/l10n/l10n.mjs';
import { english } from '../src/l10n/en/index.mjs';

test('Arabic is the default; only a kept "en" turns English on', () => {
  for (const value of [undefined, null, '', 'ar', 'EN', 'fr', 'en;', ['en'], 1]) assert.equal(readLocale(value), 'ar');
  assert.equal(readLocale('en'), 'en');
  assert.equal(directionOf('ar'), 'rtl'); assert.equal(directionOf('en'), 'ltr'); assert.equal(directionOf('x'), 'rtl');
  for (const value of [undefined, '', 'blue', 'DARK']) assert.equal(readTheme(value), 'system');
  assert.equal(readTheme('light'), 'light'); assert.equal(readTheme('dark'), 'dark');
});
test('the cookies set lang, dir and theme of the first paint', () => {
  assert.deepEqual(documentAttributes(undefined, undefined), { lang: 'ar', dir: 'rtl', 'data-theme': 'system' });
  assert.deepEqual(documentAttributes('en', 'dark'), { lang: 'en', dir: 'ltr', 'data-theme': 'dark' });
  assert.deepEqual(documentAttributes('ar', 'light'), { lang: 'ar', dir: 'rtl', 'data-theme': 'light' });
  assert.deepEqual(documentAttributes('<script>', 'x" onload="'), { lang: 'ar', dir: 'rtl', 'data-theme': 'system' });
});
test('the switches write a plain, long-lived, same-site cookie with a known value only', () => {
  assert.equal(preferenceCookie(LOCALE_COOKIE, 'en'), 'tayarak_lang=en; Path=/; Max-Age=31536000; SameSite=Lax');
  assert.equal(preferenceCookie(THEME_COOKIE, 'dark', true), 'tayarak_theme=dark; Path=/; Max-Age=31536000; SameSite=Lax; Secure');
  assert.equal(preferenceCookie(LOCALE_COOKIE, 'en; Domain=evil'), 'tayarak_lang=ar; Path=/; Max-Age=31536000; SameSite=Lax');
  assert.throws(() => preferenceCookie('session', 'x'));
});
test('fill puts named values in and leaves unknown names', () => {
  assert.equal(fill('باقي {count} طلب', { count: 3 }), 'باقي 3 طلب');
  assert.equal(fill('{a} و {b}', { a: 'x' }), 'x و {b}');
  assert.equal(fill('{a}', { a: 0 }), '0');
  assert.equal(arabic('باقي {count} طلب', { count: 2 }), 'باقي 2 طلب');
});
test('t returns the Arabic as written and the English when asked', () => {
  const key = Object.keys(english).find(k => !k.includes('{'));
  assert.ok(key, 'the English map has texts');
  assert.equal(translate('ar', key), key);
  assert.equal(translate('en', key), english[key]);
  assert.equal(translate('en', 'اسم محل من البيانات'), 'اسم محل من البيانات', 'text without English stays as it is');
  assert.equal(translate('en', 'Already English'), 'Already English');
});
test('text built with fill in a helper is translated from its template, values too', () => {
  const t = translator('en');
  assert.equal(t('الجلسة انتهت. سجّل دخولك من جديد.'), english['الجلسة انتهت. سجّل دخولك من جديد.']);
  const template = Object.keys(english).find(k => /^\{amount\} ج\.م$/.test(k));
  assert.ok(template, 'money has a template');
  assert.equal(t(fill(template, { amount: '12.50' })), 'EGP 12.50');
  // A template whose value is itself translatable: the inner text follows the language.
  const outer = Object.keys(english).find(k => k === '{label}: الرقم خارج الحدود المسموحة.');
  if (outer) assert.equal(t(fill(outer, { label: 'الكود' })), fill(english[outer], { label: english['الكود'] ?? 'الكود' }));
  assert.equal(t('باقي {count} طلب', { count: 3 }), english['باقي {count} طلب'] ? fill(english['باقي {count} طلب'], { count: 3 }) : 'باقي 3 طلب');
});
test('a net below zero keeps its minus on the number, in both directions; a price below zero is still refused', () => {
  assert.equal(formatSignedMoney('ar', -2000), '\u2066-20.00\u2069 ج.م');
  assert.equal(formatSignedMoney('en', -5), 'EGP \u2066-0.05\u2069');
  assert.equal(formatSignedMoney('ar', 1250), formatMoney('ar', 1250)); assert.equal(formatSignedMoney('en', 0), 'EGP 0.00');
  // Inside a longer sentence the number still follows the language.
  assert.equal(translate('en', formatSignedMoney('ar', -2000)), 'EGP \u2066-20.00\u2069');
  for (const bad of [-1.5, NaN, -2147483648, 2147483648, undefined]) assert.throws(() => formatSignedMoney('ar', bad));
});
test('numbers keep Latin digits; money and dates follow the language in Cairo time', () => {
  assert.equal(formatNumber('ar', 1234.5), '1,234.5');
  assert.equal(formatNumber('en', 1234.5), '1,234.5');
  assert.equal(formatMoney('ar', 1250), '12.50 ج.م');
  assert.equal(formatMoney('en', 1250), 'EGP 12.50');
  assert.equal(formatMoney('en', 5), 'EGP 0.05');
  for (const bad of [-1, 1.5, NaN, 2147483648]) assert.throws(() => formatMoney('en', bad));
  const at = '2026-12-12T22:30:00.000Z'; // 00:30 on 13 December in Cairo
  assert.match(formatDate('en', at, 'date'), /13 Dec 2026/);
  assert.match(formatDate('en', at, 'time'), /00:30/);
  assert.match(formatDate('ar', at, 'date'), /13/);
  assert.match(formatDate('ar', at, 'date'), /2026/);
  assert.doesNotMatch(formatDate('ar', at), /[٠-٩]/);
});
