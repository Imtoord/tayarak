import Preferences from '../../l10n/preferences';
import { serverI18n } from '../../l10n/server';
import { legalUpdated, privacySections, supportEmails } from '../legal-text.mjs';
/** Privacy policy (roadmap F6g). Google Play uses this page's public URL for both apps. */
export async function generateMetadata() { const { t } = await serverI18n(); return { title: t('سياسة الخصوصية • طيارك') }; }
export default async function Privacy() {
  const { t, date } = await serverI18n();
  return <main className="portal-main"><article className="stops-card" style={{ maxWidth: 760, margin: '32px auto' }}><Preferences />
    <h1>{t('سياسة الخصوصية')}</h1>
    <p className="small-note">{t('آخر تحديث: {date}', { date: date(legalUpdated, 'date') })}</p>
    {privacySections.map(([heading, lines]) => <section key={heading}><h2>{t(heading)}</h2><ul>{lines.map(line => <li key={line}>{t(line, { emails: supportEmails })}</li>)}</ul></section>)}
    <p><a href="/delete-account">{t('صفحة مسح الحساب')}</a></p>
  </article></main>;
}
