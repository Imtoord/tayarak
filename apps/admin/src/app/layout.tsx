import type { Metadata, Viewport } from 'next';
import I18nProvider from '../l10n/provider';
import { preferences, serverI18n } from '../l10n/server';
import SessionProvider from './session-provider';
import './globals.css';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverI18n();
  return { title: t('طيارك | بوابة المحلات والإدارة'), description: 'Synthetic prelaunch portal. No live orders, payments or location tracking.', robots: { index: false, follow: false } };
}
// Each page is rendered per request, so Next can put that response's CSP nonce on its scripts (middleware.ts), and the
// language and theme kept in the cookies are on <html> from the first paint (no flash, no layout jump).
export const dynamic = 'force-dynamic';
export const viewport: Viewport = { themeColor: '#b91632', colorScheme: 'light dark' };
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const attributes = await preferences();
  return <html {...attributes}><body><I18nProvider locale={attributes.lang} theme={attributes['data-theme']}><SessionProvider>{children}</SessionProvider></I18nProvider></body></html>;
}
