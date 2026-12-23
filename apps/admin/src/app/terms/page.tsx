import Preferences from '../../l10n/preferences';
import { serverI18n } from '../../l10n/server';
import { legalUpdated, termsSections, supportEmails } from '../legal-text.mjs';
/** Terms of use (roadmap F6g). */
export async function generateMetadata() { const { t } = await serverI18n(); return { title: t('الشروط • طيارك') }; }
export default async function Terms() {
  const { t, date } = await serverI18n();
  return <main className="portal-main"><article className="stops-card public-card wide"><Preferences />
    <h1>{t('شروط استخدام طيارك')}</h1>
    <p className="small-note">{t('آخر تحديث: {date}', { date: date(legalUpdated, 'date') })}</p>
    {termsSections.map(([heading, lines]) => <section key={heading}><h2>{t(heading)}</h2><ul>{lines.map(line => <li key={line}>{t(line, { emails: supportEmails })}</li>)}</ul></section>)}
  </article></main>;
}
