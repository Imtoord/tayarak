import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'طيارك | Tayarak Admin — Starter', description: 'Multi-service delivery admin foundation' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ar" dir="rtl"><body>{children}</body></html>;
}
