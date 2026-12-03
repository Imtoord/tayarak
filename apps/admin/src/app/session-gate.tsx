'use client';
import { type ReactNode, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ApiError, type WebSession } from './web-session.mjs';
import { useSharedSession } from './session-provider';
import { Brand, Empty, Icon } from './ui';

const staff = ['ADMIN', 'SUPER_ADMIN'];
const screens = [
  { href: '/overview', label: 'نظرة عامة', icon: 'overview', roles: staff },
  { href: '/operations', label: 'العمليات والتوزيع', icon: 'dispatch', roles: staff },
  { href: '/orders', label: 'الطلبات', icon: 'orders', roles: staff },
  { href: '/recovery', label: 'الإلغاءات والمرتجعات', icon: 'returns', roles: [...staff, 'SUPPORT'] },
  { href: '/support', label: 'بلاغات المحادثات', icon: 'chat', roles: [...staff, 'SUPPORT'] },
  { href: '/finance', label: 'المراجعة المحاسبية', icon: 'ledger', roles: [...staff, 'FINANCE'] },
  { href: '/finance/settlements', label: 'تسويات المندوبين', icon: 'settle', roles: [...staff, 'FINANCE'] },
  { href: '/riders', label: 'المندوبين', icon: 'rider', roles: staff },
  { href: '/vendors', label: 'المحلات', icon: 'store', roles: staff },
  { href: '/pricing', label: 'الأسعار والحدود', icon: 'price', roles: staff },
  { href: '/merchant', label: 'طلبات الفروع', icon: 'store', roles: ['MERCHANT'] },
  { href: '/catalog', label: 'المنتجات', icon: 'box', roles: [...staff, 'MERCHANT'] },
  { href: '/merchant/returns', label: 'مرتجعات الفروع', icon: 'returns', roles: ['MERCHANT'] },
  { href: '/merchant/statement', label: 'كشف البضاعة', icon: 'ledger', roles: ['MERCHANT'] },
];
const roleLabels: Record<string, string> = { ADMIN: 'إدارة منطقة', SUPER_ADMIN: 'إدارة عامة', SUPPORT: 'خدمة العملاء', FINANCE: 'مراجعة مالية', MERCHANT: 'محل' };
const portalRoles = Object.keys(roleLabels);

export default function SessionGate({ title, roles, children }: { title: string; roles: string[]; children: (session: WebSession, expired: () => void) => ReactNode }) {
  const { session, actor, setActor } = useSharedSession();
  const pathname = usePathname(), router = useRouter();
  useEffect(() => { document.title = `${title} | طيارك`; }, [title]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!actor) return <main className="login">
    <section className="login-brand"><Brand /><h1>كل طلب، من كل محل، في رحلة واحدة.</h1><p>بوابة المحلات والإدارة • نسخة تجريبية ببيانات مصطنعة. الطلبات والدفع والتحويلات الحقيقية غير مفعّلة.</p><Link href="/">مشاهدة محاكاة المسار</Link></section>
    <form className="login-card" onSubmit={async event => {
      event.preventDefault(); if (busy) return;
      const form = event.currentTarget, values = new FormData(form); setBusy(true); setError('');
      try { const current = await session.login(String(values.get('phone')).trim(), String(values.get('password')), portalRoles); form.reset(); setActor(current); if (!roles.includes(current.role)) router.replace(screens.find(screen => screen.roles.includes(current.role))!.href); } catch (e) { setError(e instanceof ApiError ? e.message : 'تعذّر تسجيل الدخول.'); } finally { setBusy(false); }
    }}>
      <p className="eyebrow">{title}</p><h2>تسجيل الدخول</h2><p>استخدم الحساب اللي جهّزه لك مسؤول الخدمة.</p>
      <label>رقم الموبايل بكود الدولة<input name="phone" type="tel" dir="ltr" placeholder="+20…" autoComplete="username" pattern="\+[1-9][0-9]{7,14}" required /></label>
      <label>كلمة المرور<input name="password" type="password" autoComplete="current-password" minLength={15} maxLength={128} required /></label>
      {error && <p role="alert" className="portal-error">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'جاري الدخول…' : 'تسجيل الدخول'}</button>
    </form></main>;
  const mine = screens.filter(screen => screen.roles.includes(actor.role)), allowed = roles.includes(actor.role);
  return <div className="portal">
    <a className="skip-link" href="#content">تخطي للمحتوى</a>
    <aside className="sidebar"><Brand />
      <nav aria-label="أقسام البوابة">{mine.map(screen => <Link key={screen.href} href={screen.href} aria-current={pathname === screen.href ? 'page' : undefined}><Icon name={screen.icon} />{screen.label}</Link>)}</nav>
      <div className="sidebar-user"><strong>{actor.displayName}</strong><span>{roleLabels[actor.role] ?? actor.role}</span><button onClick={() => { setActor(null); setError(''); void session.logout(); }}><Icon name="logout" />تسجيل الخروج</button></div>
    </aside>
    <main id="content" className="content"><header className="topbar"><h1>{title}</h1><span className="notice"><Icon name="shield" />تجريبي • مفيش فلوس حقيقية</span></header>
      {allowed ? <div key={`${actor.id}:${session.revision}`}>{children(session, () => setActor(null))}</div> : <Empty title="القسم ده مش متاح لحسابك">اختار قسم من القائمة، أو سجّل الدخول بحساب عليه الصلاحية.</Empty>}
    </main></div>;
}
