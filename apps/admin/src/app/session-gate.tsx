'use client';
import { msg } from '../l10n/text.mjs';
import { useT } from '../l10n/provider';
import Preferences from '../l10n/preferences';
import { type ReactNode, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { roleLabels } from './accounts.mjs';
import SecondStep from './second-step';
import SignIn from './sign-in';
import type { Actor, WebSession } from './web-session.mjs';
import { useSharedSession } from './session-provider';
import { Brand, Empty, Icon } from './ui';
import { moneyMode } from './money-mode.mjs';

const staff = ['ADMIN', 'SUPER_ADMIN'];
export const screens = [
  { href: '/overview', label: msg('الرئيسية'), icon: 'overview', roles: staff },
  { href: '/search', label: msg('بحث'), icon: 'search', roles: staff },
  { href: '/audit', label: msg('سجل المراجعة'), icon: 'shield', roles: staff },
  { href: '/operations', label: msg('العمليات والتوزيع'), icon: 'dispatch', roles: staff },
  { href: '/orders', label: msg('الطلبات'), icon: 'orders', roles: staff },
  { href: '/anything', label: msg('اطلب أي حاجة'), icon: 'box', roles: [...staff, 'SUPPORT'] },
  { href: '/parcels', label: msg('الطرود'), icon: 'box', roles: [...staff, 'SUPPORT'] },
  { href: '/rides', label: msg('المشاوير'), icon: 'rider', roles: [...staff, 'SUPPORT'] },
  { href: '/support', label: msg('خدمة العملاء'), icon: 'chat', roles: [...staff, 'SUPPORT'] },
  { href: '/recovery', label: msg('الإلغاءات والمرتجعات'), icon: 'returns', roles: [...staff, 'SUPPORT'] },
  { href: '/support/chats', label: msg('المحادثات'), icon: 'chat', roles: [...staff, 'SUPPORT'] },
  { href: '/support/reports', label: msg('بلاغات المحادثات'), icon: 'shield', roles: [...staff, 'SUPPORT'] },
  { href: '/support/reviews', label: msg('مراجعة التقييمات'), icon: 'star', roles: [...staff, 'SUPPORT'] },
  { href: '/finance', label: msg('المراجعة المحاسبية'), icon: 'ledger', roles: [...staff, 'FINANCE'] },
  { href: '/finance/payments', label: msg('تأكيد المدفوعات'), icon: 'shield', roles: [...staff, 'FINANCE'] },
  { href: '/finance/settlements', label: msg('تسويات المندوبين'), icon: 'settle', roles: [...staff, 'FINANCE'] },
  { href: '/finance/live', label: msg('عمولات الطلبات الحقيقية'), icon: 'ledger', roles: [...staff, 'FINANCE'] },
  { href: '/finance/sales', label: msg('مبيعات المحلات'), icon: 'ledger', roles: [...staff, 'FINANCE'] },
  { href: '/regions', label: msg('المناطق'), icon: 'map', roles: staff },
  { href: '/rollout', label: msg('تشغيل الخدمات'), icon: 'settle', roles: staff },
  { href: '/health', label: msg('صحة النظام'), icon: 'shield', roles: staff },
  { href: '/backups', label: msg('النسخ الاحتياطي'), icon: 'disk', roles: staff },
  { href: '/accounts', label: msg('الحسابات'), icon: 'people', roles: staff },
  { href: '/join-requests', label: msg('طلبات الانضمام'), icon: 'people', roles: [...staff, 'SUPPORT'] },
  { href: '/riders', label: msg('الطيارين'), icon: 'rider', roles: staff },
  { href: '/vendors', label: msg('المتاجر'), icon: 'store', roles: staff },
  { href: '/customers', label: msg('العملاء'), icon: 'people', roles: staff },
  { href: '/reports', label: msg('التقارير'), icon: 'chart', roles: staff },
  { href: '/settings', label: msg('الإعدادات'), icon: 'gear', roles: staff },
  { href: '/pricing', label: msg('الأسعار والحدود'), icon: 'price', roles: staff },
  { href: '/promotions', label: msg('العروض والكوبونات'), icon: 'price', roles: [...staff, 'FINANCE'] },
  { href: '/banners', label: msg('بانرات الرئيسية'), icon: 'picture', roles: staff },
  { href: '/home-rows', label: msg('صفوف الرئيسية'), icon: 'store', roles: staff },
  { href: '/referrals', label: msg('ادعي صحابك'), icon: 'people', roles: [...staff, 'FINANCE'] },
  { href: '/merchant', label: msg('لوحة التحكم'), icon: 'overview', roles: ['MERCHANT'] },
  { href: '/merchant/orders', label: msg('طلبات الفروع'), icon: 'store', roles: ['MERCHANT'] },
  { href: '/merchant/hours', label: msg('مواعيد الفرع'), icon: 'clock', roles: ['MERCHANT'] },
  { href: '/merchant/notifications', label: msg('الإشعارات'), icon: 'bell', roles: ['MERCHANT'] },
  { href: '/merchant/summary', label: msg('ملخص الفرع'), icon: 'star', roles: ['MERCHANT'] },
  { href: '/catalog', label: msg('المنتجات'), icon: 'box', roles: [...staff, 'MERCHANT'] },
  { href: '/merchant/returns', label: msg('مرتجعات الفروع'), icon: 'returns', roles: ['MERCHANT'] },
  { href: '/merchant/statement', label: msg('كشف البضاعة'), icon: 'ledger', roles: ['MERCHANT'] },
  { href: '/merchant/sales', label: msg('مبيعات الفروع'), icon: 'ledger', roles: ['MERCHANT'] },
  { href: '/merchant/reviews', label: msg('تقييمات الفروع'), icon: 'star', roles: ['MERCHANT'] },
  { href: '/merchant/promotions', label: msg('عروض فروعك'), icon: 'price', roles: ['MERCHANT'] },
  { href: '/merchant/pharmacy', label: msg('فواتير الصيدلية'), icon: 'box', roles: ['MERCHANT'] },
  { href: '/merchant/help', label: msg('المساعدة'), icon: 'chat', roles: ['MERCHANT'] },
];
/**
 * The menu in sections, in the order of Tarek's design sheets (portal-design-v3): the shop's rail and the platform's
 * rail both read home, orders, shops and products, riders, customers and support, offers, zones, money, records,
 * settings. A screen is listed under one of them only; test/portal-menu.test.mjs checks that none is missing.
 */
export const sections = [
  { label: msg('الرئيسية'), hrefs: ['/overview', '/orders', '/vendors', '/riders', '/customers'] },
  { label: msg('الطلبات'), hrefs: ['/search', '/operations', '/anything', '/parcels', '/rides', '/merchant', '/merchant/orders', '/merchant/notifications', '/merchant/summary'] },
  { label: msg('المحلات والمنتجات'), hrefs: ['/catalog', '/join-requests', '/merchant/promotions', '/merchant/reviews', '/merchant/returns'] },
  { label: msg('العملاء والدعم'), hrefs: ['/support', '/support/chats', '/support/reports', '/support/reviews', '/recovery'] },
  { label: msg('العروض والرئيسية'), hrefs: ['/promotions', '/banners', '/home-rows', '/referrals'] },
  { label: msg('المناطق والتوزيع'), hrefs: ['/regions', '/pricing', '/rollout'] },
  { label: msg('المالية والتسويات'), hrefs: ['/finance', '/finance/payments', '/finance/settlements', '/finance/live', '/finance/sales', '/merchant/statement', '/merchant/sales', '/merchant/pharmacy'] },
  { label: msg('المراجعة والسجلات'), hrefs: ['/audit', '/reports'] },
  { label: msg('الإعدادات والتحكم'), hrefs: ['/accounts', '/health', '/backups', '/settings', '/merchant/help', '/merchant/hours'] },
];
/**
 * The admin poster's rail, flat and in its order: الرئيسية، الطلبات، المتاجر، الطيارين، العملاء، المنتجات، العروض،
 * المناطق، المالية، التقارير، الإعدادات. Each one opens a screen that exists; the rest of the console is one click
 * away from الإعدادات, so nothing is hidden and nothing is a dead item.
 */
export const platformRail = [
  { label: msg('الرئيسية'), href: '/overview', icon: 'overview' },
  { label: msg('الطلبات'), href: '/orders', icon: 'orders' },
  { label: msg('المتاجر'), href: '/vendors', icon: 'store' },
  { label: msg('الطيارين'), href: '/riders', icon: 'rider' },
  { label: msg('العملاء'), href: '/customers', icon: 'people' },
  { label: msg('المنتجات'), href: '/catalog', icon: 'box' },
  { label: msg('العروض'), href: '/promotions', icon: 'price' },
  { label: msg('المناطق'), href: '/regions', icon: 'map' },
  { label: msg('المالية'), href: '/finance', icon: 'ledger' },
  { label: msg('التقارير'), href: '/reports', icon: 'chart' },
  { label: msg('الإعدادات'), href: '/settings', icon: 'gear' },
];
/** Four screens within a thumb's reach on a phone, by role. */
const quick: Record<string, string[]> = {
  MERCHANT: ['/merchant', '/merchant/orders', '/catalog', '/merchant/sales'],
  SUPPORT: ['/support', '/support/chats', '/recovery', '/parcels'],
  FINANCE: ['/finance', '/finance/payments', '/finance/settlements', '/finance/live'],
};
const staffQuick = ['/overview', '/orders', '/operations', '/support'];
const portalRoles = ['ADMIN', 'SUPER_ADMIN', 'SUPPORT', 'FINANCE', 'MERCHANT'];

/** B12: real cash orders on or not, read from the regions the account sees; cached a minute across pages. */
let modeCache: { key: string; at: number; mode: ReturnType<typeof moneyMode> } | null = null;
function MoneyBadge({ session, actorId }: { session: WebSession; actorId: string }) {
  const t = useT();
  const [mode, setMode] = useState(modeCache?.key === actorId ? modeCache.mode : null);
  useEffect(() => {
    if (modeCache?.key === actorId && Date.now() - modeCache.at < 60_000) return;
    let alive = true;
    void (async () => {
      const regions = await session.request<{ id: string }[]>('regions').catch(() => []);
      const statuses = await Promise.all((Array.isArray(regions) ? regions : []).slice(0, 20).map(r => session.request<{ liveCashOnDelivery: boolean; paused: boolean }>(`live/regions/${encodeURIComponent(r.id)}/status`).catch(() => null)));
      const next = moneyMode(statuses); modeCache = { key: actorId, at: Date.now(), mode: next };
      if (alive) setMode(next);
    })();
    return () => { alive = false; };
  }, [session, actorId]);
  if (!mode?.label) return null;
  return <span className={`notice notice-${mode.tone}`}><Icon name="shield" />{t(mode.label, { count: mode.count })}</span>;
}

export default function SessionGate({ title, roles, children }: { title: string; roles: string[]; children: (session: WebSession, expired: () => void) => ReactNode }) {
  const t = useT();
  const { session, actor, setActor } = useSharedSession();
  const pathname = usePathname(), router = useRouter();
  const [menu, setMenu] = useState(false);
  useEffect(() => { document.title = t('{title} | طيارك', { title }); }, [title, t]);
  const enter = (current: Actor) => { setActor(current); if (!roles.includes(current.role)) router.replace(screens.find(screen => screen.roles.includes(current.role))!.href); };
  if (!actor) return <main className="login">
    <section className="login-brand"><Preferences /><Brand /><h1>{t('كل طلب، من كل محل، في رحلة واحدة.')}</h1><p>{t('بوابة المحلات والإدارة • نسخة تجريبية ببيانات مصطنعة. الطلبات والدفع والتحويلات الحقيقية غير مفعّلة.')}</p><Link href="/">{t('مشاهدة محاكاة المسار')}</Link></section>
    <SignIn title={title} session={session} roles={portalRoles} onActor={enter} /></main>;
  // The service refuses everything else until this is done.
  if (actor.mustEnroll) return <main className="enrol"><Brand /><h1>{t('حساب الإدارة محتاج خطوة تانية للدخول')}</h1><SecondStep session={session} expired={() => setActor(null)} mfa={{ available: true, required: true, enabled: false, recoveryCodesLeft: 0 }} onChange={() => setActor(session.enrolled())} /><button onClick={() => { setActor(null); void session.logout(); }}>{t('تسجيل الخروج')}</button></main>;
  const mine = screens.filter(screen => screen.roles.includes(actor.role)), allowed = roles.includes(actor.role);
  const link = (screen: typeof screens[number], onClick?: () => void) => <Link key={screen.href} href={screen.href} onClick={onClick} aria-current={pathname === screen.href ? 'page' : undefined}><Icon name={screen.icon} /><span>{t(screen.label)}</span></Link>;
  return <div className="portal">
    <a className="skip-link" href="#content">{t('تخطي للمحتوى')}</a>
    <aside className="sidebar" data-role={actor.role === 'MERCHANT' ? 'merchant' : 'staff'} data-open={menu || undefined}><Brand />
      <button type="button" className="menu-toggle" aria-expanded={menu} aria-controls="portal-menu" onClick={() => setMenu(open => !open)}><Icon name={menu ? 'close' : 'menu'} />{menu ? t('اقفل القايمة') : t('القايمة')}</button>
      <nav id="portal-menu" aria-label={t('أقسام البوابة')}>{(() => {
        const rows = (section: typeof sections[number]) => section.hrefs.flatMap(href => mine.filter(screen => screen.href === href));
        const block = (section: typeof sections[number], heading: boolean) => { const items = rows(section); return items.length ? <div className="menu-section" key={section.label}>{heading && <p>{t(section.label)}</p>}{items.map(screen => link(screen, () => setMenu(false)))}</div> : null; };
        if (actor.role === 'MERCHANT') return sections.map(section => block(section, true));
        // The platform's rail is the poster's eleven flat items, in its order, and nothing behind a «المزيد».
        return platformRail.map(item => <Link key={item.href} href={item.href} onClick={() => setMenu(false)} aria-current={pathname === item.href ? 'page' : undefined}><Icon name={item.icon} /><span>{t(item.label)}</span></Link>);
      })()}</nav>
      <div className="sidebar-user"><Link href="/account" aria-current={pathname === '/account' ? 'page' : undefined}><span className="avatar" aria-hidden="true">{[...actor.displayName.trim()][0] ?? ''}</span><span className="sidebar-name"><strong>{actor.displayName}</strong><span>{t('{role} • حسابي', { role: roleLabels[actor.role] ?? actor.role })}</span></span></Link><button onClick={() => { setActor(null); void session.logout(); }}><Icon name="logout" />{t('تسجيل الخروج')}</button></div>
    </aside>
    <main id="content" className="content"><header className="topbar"><h1>{t(title)}</h1><Preferences /><MoneyBadge session={session} actorId={actor.id} /></header>
      {allowed ? <div key={`${actor.id}:${session.revision}`}>{children(session, () => setActor(null))}</div> : <Empty title={t('القسم ده مش متاح لحسابك')}>{t('اختار قسم من القائمة، أو سجّل الدخول بحساب عليه الصلاحية.')}</Empty>}
    </main>
    <nav className="quick-nav" aria-label={t('وصول سريع')}>{(quick[actor.role] ?? staffQuick).flatMap(href => mine.filter(screen => screen.href === href)).map(screen => link(screen))}</nav></div>;
}
