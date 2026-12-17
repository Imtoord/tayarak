'use client';
import { keepArabic, msg, type Theme } from './l10n.mjs';
import { useI18n } from './provider';
import { useRouter } from 'next/navigation';
import { Select } from '../app/select';

const themeChoices: { value: Theme; label: string }[] = [
  { value: 'system', label: msg('زي الجهاز') },
  { value: 'light', label: msg('ألوان فاتحة') },
  { value: 'dark', label: msg('ألوان داكنة') },
];
/** The language and theme switches in the portal header (and on the public pages). */
export default function Preferences() {
  const { locale, theme, t, setLocale, setTheme } = useI18n();
  // Server-rendered text (the landing page, for one) follows the new language only when the server renders it again.
  // refresh() asks for that without reloading, so the in-memory session and screen state stay.
  const router = useRouter();
  const other = locale === 'en' ? 'ar' : 'en';
  return <div className="preferences" role="group" aria-label={t('اللغة والمظهر')}>
    {/* The name holds the visible word ("English"/"العربية") so voice control can say it (WCAG 2.5.3); no aria-label. */}
    <button type="button" className="language-switch" onClick={() => { setLocale(other); router.refresh(); }}>
      <span className="visually-hidden">{t('غيّر اللغة')}: </span><span lang={other} dir={other === 'en' ? 'ltr' : 'rtl'}>{other === 'en' ? 'English' : keepArabic('العربية')}</span>
    </button>
    <label className="theme-switch"><span className="visually-hidden">{t('المظهر')}</span>
      <Select value={theme} onChange={event => setTheme(event.target.value as Theme)}>{themeChoices.map(choice => <option key={choice.value} value={choice.value}>{t(choice.label)}</option>)}</Select>
    </label>
  </div>;
}
