'use client';
import { keepArabic, msg, type Theme } from './l10n.mjs';
import { useI18n } from './provider';

const themeChoices: { value: Theme; label: string }[] = [
  { value: 'system', label: msg('زي الجهاز') },
  { value: 'light', label: msg('ألوان فاتحة') },
  { value: 'dark', label: msg('ألوان داكنة') },
];
/** The language and theme switches in the portal header (and on the public pages). */
export default function Preferences() {
  const { locale, theme, t, setLocale, setTheme } = useI18n();
  const other = locale === 'en' ? 'ar' : 'en';
  return <div className="preferences" role="group" aria-label={t('اللغة والمظهر')}>
    <button type="button" className="language-switch" onClick={() => setLocale(other)} aria-label={t('غيّر اللغة')}>
      <span lang={other} dir={other === 'en' ? 'ltr' : 'rtl'}>{other === 'en' ? 'English' : keepArabic('العربية')}</span>
    </button>
    <label className="theme-switch"><span className="visually-hidden">{t('المظهر')}</span>
      <select value={theme} onChange={event => setTheme(event.target.value as Theme)}>{themeChoices.map(choice => <option key={choice.value} value={choice.value}>{t(choice.label)}</option>)}</select>
    </label>
  </div>;
}
