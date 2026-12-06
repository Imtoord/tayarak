import type { Metadata, Viewport } from 'next';
import SessionProvider from './session-provider';
import './globals.css';
export const metadata: Metadata = { title: 'طيارك | بوابة المحلات والإدارة', description: 'Synthetic prelaunch portal. No live orders, payments or location tracking.', robots: { index: false, follow: false } };
// Each page is rendered per request, so Next can put that response's CSP nonce on its scripts (middleware.ts).
export const dynamic = 'force-dynamic';
export const viewport: Viewport = { themeColor: '#d40011' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ar" dir="rtl"><body><SessionProvider>{children}</SessionProvider></body></html>;
}
