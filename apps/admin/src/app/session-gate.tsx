'use client';
import { type ReactNode, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { roleLabels } from './accounts.mjs';
import SecondStep from './second-step';
import SignIn from './sign-in';
import type { Actor, WebSession } from './web-session.mjs';
import { useSharedSession } from './session-provider';
import { Brand, Empty, Icon } from './ui';

const staff = ['ADMIN', 'SUPER_ADMIN'];
const screens = [
  { href: '/overview', label: 'نظرة عامة', icon: 'overview', roles: staff },
  { href: '/search', label: 'بحث', icon: 'orders', roles: staff },
  { href: '/audit', label: 'سجل المراجعة', icon: 'shield', roles: staff },
  { href: '/operations', label: 'العمليات والتوزيع', icon: 'dispatch', roles: staff },
  { href: '/orders', label: 'الطلبات', icon: 'orders', roles: staff },
  { href: '/anything', label: 'اطلب أي حاجة', icon: 'box', roles: [...staff, 'SUPPORT'] },
  { href: '/parcels', label: 'الطرود', icon: 'box', roles: [...staff, 'SUPPORT'] },
  { href: '/rides', label: 'المشاوير', icon: 'rider', roles: [...staff, 'SUPPORT'] },
  { href: '/support', label: 'خدمة العملاء', icon: 'chat', roles: [...staff, 'SUPPORT'] },
  { href: '/recovery', label: 'الإلغاءات والمرتجعات', icon: 'returns', roles: [...staff, 'SUPPORT'] },
  { href: '/support/chats', label: 'المحادثات', icon: 'chat', roles: [...staff, 'SUPPORT'] },
  { href: '/support/reports', label: 'بلاغات المحادثات', icon: 'shield', roles: [...staff, 'SUPPORT'] },
  { href: '/support/reviews', label: 'مراجعة التقييمات', icon: 'shield', roles: [...staff, 'SUPPORT'] },
  { href: '/finance', label: 'المراجعة المحاسبية', icon: 'ledger', roles: [...staff, 'FINANCE'] },
  { href: '/finance/payments', label: 'تأكيد المدفوعات', icon: 'shield', roles: [...staff, 'FINANCE'] },
  { href: '/finance/settlements', label: 'تسويات المندوبين', icon: 'settle', roles: [...staff, 'FINANCE'] },
  { href: '/finance/live', label: 'عمولات الطلبات الحقيقية', icon: 'ledger', roles: [...staff, 'FINANCE'] },
  { href: '/finance/sales', label: 'مبيعات المحلات', icon: 'ledger', roles: [...staff, 'FINANCE'] },
  { href: '/regions', label: 'المناطق', icon: 'dispatch', roles: staff },
  { href: '/rollout', label: 'تشغيل الخدمات', icon: 'shield', roles: staff },
  { href: '/health', label: 'صحة النظام', icon: 'shield', roles: staff },
  { href: '/backups', label: 'النسخ الاحتياطي', icon: 'shield', roles: staff },
  { href: '/accounts', label: 'الحسابات', icon: 'people', roles: staff },
  { href: '/join-requests', label: 'طلبات الانضمام', icon: 'people', roles: [...staff, 'SUPPORT'] },
  { href: '/riders', label: 'المندوبين', icon: 'rider', roles: staff },
  { href: '/vendors', label: 'المحلات', icon: 'store', roles: staff },
  { href: '/pricing', label: 'الأسعار والحدود', icon: 'price', roles: staff },
  { href: '/promotions', label: 'العروض والكوبونات', icon: 'price', roles: [...staff, 'FINANCE'] },
  { href: '/banners', label: 'بانرات الرئيسية', icon: 'picture', roles: staff },
  { href: '/referrals', label: 'ادعي صحابك', icon: 'people', roles: [...staff, 'FINANCE'] },
  { href: '/merchant', label: 'طلبات الفروع', icon: 'store', roles: ['MERCHANT'] },
  { href: '/catalog', label: 'المنتجات', icon: 'box', roles: [...staff, 'MERCHANT'] },
  { href: '/merchant/returns', label: 'مرتجعات الفروع', icon: 'returns', roles: ['MERCHANT'] },
  { href: '/merchant/statement', label: 'كشف البضاعة', icon: 'ledger', roles: ['MERCHANT'] },
  { href: '/merchant/sales', label: 'مبيعات الفروع', icon: 'ledger', roles: ['MERCHANT'] },
  { href: '/merchant/reviews', label: 'تقييمات الفروع', icon: 'overview', roles: ['MERCHANT'] },
  { href: '/merchant/promotions', label: 'عروض فروعك', icon: 'price', roles: ['MERCHANT'] },
  { href: '/merchant/help', label: 'المساعدة', icon: 'chat', roles: ['MERCHANT'] },
];
const portalRoles = ['ADMIN', 'SUPER_ADMIN', 'SUPPORT', 'FINANCE', 'MERCHANT'];

export default function SessionGate({ title, roles, children }: { title: string; roles: string[]; children: (session: WebSession, expired: () => void) => ReactNode }) {
  const { session, actor, setActor } = useSharedSession();
  const pathname = usePathname(), router = useRouter();
  useEffect(() => { document.title = `${title} | طيارك`; }, [title]);
  const enter = (current: Actor) => { setActor(current); if (!roles.includes(current.role)) router.replace(screens.find(screen => screen.roles.includes(current.role))!.href); };
  if (!actor) return <main className="login">
    <section className="login-brand"><Brand /><h1>كل طلب، من كل محل، في رحلة واحدة.</h1><p>بوابة المحلات والإدارة • نسخة تجريبية ببيانات مصطنعة. الطلبات والدفع والتحويلات الحقيقية غير مفعّلة.</p><Link href="/">مشاهدة محاكاة المسار</Link></section>
    <SignIn title={title} session={session} roles={portalRoles} onActor={enter} /></main>;
  // The service refuses everything else until this is done.
  if (actor.mustEnroll) return <main className="enrol"><Brand /><h1>حساب الإدارة محتاج خطوة تانية للدخول</h1><SecondStep session={session} expired={() => setActor(null)} mfa={{ available: true, required: true, enabled: false, recoveryCodesLeft: 0 }} onChange={() => setActor(session.enrolled())} /><button onClick={() => { setActor(null); void session.logout(); }}>تسجيل الخروج</button></main>;
  const mine = screens.filter(screen => screen.roles.includes(actor.role)), allowed = roles.includes(actor.role);
  return <div className="portal">
    <a className="skip-link" href="#content">تخطي للمحتوى</a>
    <aside className="sidebar"><Brand />
      <nav aria-label="أقسام البوابة">{mine.map(screen => <Link key={screen.href} href={screen.href} aria-current={pathname === screen.href ? 'page' : undefined}><Icon name={screen.icon} />{screen.label}</Link>)}</nav>
      <div className="sidebar-user"><Link href="/account" aria-current={pathname === '/account' ? 'page' : undefined}><strong>{actor.displayName}</strong><span>{roleLabels[actor.role] ?? actor.role} • حسابي</span></Link><button onClick={() => { setActor(null); void session.logout(); }}><Icon name="logout" />تسجيل الخروج</button></div>
    </aside>
    <main id="content" className="content"><header className="topbar"><h1>{title}</h1><span className="notice"><Icon name="shield" />تجريبي • مفيش فلوس حقيقية</span></header>
      {allowed ? <div key={`${actor.id}:${session.revision}`}>{children(session, () => setActor(null))}</div> : <Empty title="القسم ده مش متاح لحسابك">اختار قسم من القائمة، أو سجّل الدخول بحساب عليه الصلاحية.</Empty>}
    </main></div>;
}
