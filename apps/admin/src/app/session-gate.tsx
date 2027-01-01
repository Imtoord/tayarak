'use client';
import { msg } from '../l10n/text.mjs';
import { useT } from '../l10n/provider';
import Preferences from '../l10n/preferences';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { roleLabels } from './accounts.mjs';
import SecondStep from './second-step';
import SignIn from './sign-in';
import type { Actor, WebSession } from './web-session.mjs';
import { useSharedSession } from './session-provider';
import { Brand, Empty, Icon, NavCounts, ScreenTitle, TopbarSlot } from './ui';
import InboxBell from './inbox-bell';
import { shownCount } from './inbox.mjs';
import { moneyMode, readStatuses } from './money-mode.mjs';
import { browserToken, onAlertTouched } from './browser-push.mjs';
import { peopleWaiting, showsPharmacyMenu } from './pharmacy-chat.mjs';
import { clinicAccess, type ClinicRole, memberLabels, parseMine } from './clinic.mjs';
import { showsInvoices } from './pharmacy-invoice.mjs';

const staff = ['ADMIN', 'SUPER_ADMIN'];
const screens = [
  // Design v5 (owner, 19 December 2026): the menu shows the main screens; a screen with a [parent] opens from the tabs
  // on top of its parent's page (SubNav). [nav] is the name in the menu when it differs from the screen's own name.
  { href: '/overview', label: msg('نظرة عامة'), icon: 'overview', roles: staff },
  { href: '/search', label: msg('بحث'), icon: 'search', roles: staff, parent: '/overview' },
  { href: '/operations', label: msg('العمليات والتوزيع'), short: msg('التوزيع'), nav: msg('التوزيع'), icon: 'dispatch', roles: staff },
  { href: '/orders', label: msg('الطلبات'), icon: 'orders', roles: staff },
  { href: '/anything', label: msg('اطلب أي حاجة'), nav: msg('خدمات تانية'), icon: 'box', roles: [...staff, 'SUPPORT'] },
  { href: '/parcels', label: msg('الطرود'), icon: 'box', roles: [...staff, 'SUPPORT'], parent: '/anything' },
  { href: '/rides', label: msg('المشاوير'), icon: 'rider', roles: [...staff, 'SUPPORT'], parent: '/anything' },
  { href: '/support', label: msg('خدمة العملاء'), short: msg('الدعم'), icon: 'headset', roles: [...staff, 'SUPPORT'] },
  { href: '/support/chats', label: msg('المحادثات'), icon: 'chat', roles: [...staff, 'SUPPORT'], parent: '/support' },
  { href: '/support/reports', label: msg('بلاغات المحادثات'), icon: 'shield', roles: [...staff, 'SUPPORT'], parent: '/support' },
  { href: '/recovery', label: msg('الإلغاءات والمرتجعات'), short: msg('الإلغاءات'), icon: 'returns', roles: [...staff, 'SUPPORT'] },
  { href: '/support/reviews', label: msg('مراجعة التقييمات'), nav: msg('التقييمات'), icon: 'star', roles: [...staff, 'SUPPORT'] },
  { href: '/commission', label: msg('العمولة'), icon: 'wallet', roles: [...staff, 'FINANCE'] },
  { href: '/finance', label: msg('المراجعة المحاسبية'), short: msg('المراجعة'), icon: 'ledger', roles: [...staff, 'FINANCE'] },
  { href: '/finance/payments', label: msg('تأكيد المدفوعات'), short: msg('المدفوعات'), icon: 'shield', roles: [...staff, 'FINANCE'], parent: '/finance' },
  { href: '/finance/live', label: msg('عمولات الطلبات الحقيقية'), short: msg('العمولات'), icon: 'wallet', roles: [...staff, 'FINANCE'], parent: '/finance' },
  { href: '/finance/settlements', label: msg('تسويات المندوبين'), short: msg('التسويات'), icon: 'settle', roles: [...staff, 'FINANCE'] },
  { href: '/finance/sales', label: msg('مبيعات المحلات'), short: msg('المبيعات'), icon: 'chart', roles: [...staff, 'FINANCE'] },
  { href: '/vendors', label: msg('المحلات'), icon: 'store', roles: staff },
  { href: '/categories', label: msg('الأقسام والأنواع'), icon: 'menu', roles: staff },
  // Clinics (docs/production/CLINICS.md): the pages share one row of chips (clinics/tabs.tsx), so none has a tab here.
  { href: '/clinics', label: msg('العيادات'), icon: 'clinic', roles: staff },
  { href: '/clinics/usage', label: msg('استخدام العيادات'), icon: 'chart', roles: staff, parent: '/clinics', merged: true },
  { href: '/clinics/complaints', label: msg('شكاوى العيادات'), icon: 'chat', roles: staff, parent: '/clinics', merged: true },
  { href: '/clinics/new', label: msg('عيادة جديدة'), icon: 'plus', roles: staff, parent: '/clinics', merged: true },
  { href: '/riders', label: msg('المندوبين'), icon: 'rider', roles: staff },
  { href: '/join-requests', label: msg('طلبات الانضمام'), icon: 'people', roles: [...staff, 'SUPPORT'] },
  { href: '/accounts', label: msg('الحسابات'), icon: 'people', roles: staff },
  { href: '/regions', label: msg('المناطق'), nav: msg('المناطق والخدمات'), icon: 'map', roles: staff },
  // [merged]: the screen's content now sits on its parent's page (design v5), so it has no tab; its address still opens.
  { href: '/rollout', label: msg('تشغيل الخدمات'), icon: 'gear', roles: staff, parent: '/regions', merged: true },
  { href: '/pricing', label: msg('الأسعار والحدود'), icon: 'price', roles: staff },
  { href: '/banners', label: msg('بانرات الرئيسية'), nav: msg('العروض والبانرات'), icon: 'megaphone', roles: staff },
  { href: '/promotions', label: msg('العروض والكوبونات'), icon: 'price', roles: [...staff, 'FINANCE'], parent: '/banners' },
  { href: '/home-rows', label: msg('صفوف الرئيسية'), icon: 'store', roles: staff, parent: '/banners' },
  { href: '/referrals', label: msg('ادعي صحابك'), icon: 'people', roles: [...staff, 'FINANCE'], parent: '/banners' },
  { href: '/health', label: msg('صحة النظام'), icon: 'shield', roles: staff },
  { href: '/backups', label: msg('النسخ الاحتياطي'), icon: 'disk', roles: staff, parent: '/health' },
  { href: '/audit', label: msg('سجل المراجعة'), icon: 'clock', roles: staff },
  { href: '/merchant', label: msg('طلبات الفروع'), short: msg('الطلبات'), shop: msg('الطلبات'), icon: 'orders', roles: ['MERCHANT'] },
  // Only for people who work at a clinic (docs/production/CLINICS.md); [clinic] says who of them. After «/merchant», the first page of a shop.
  { href: '/clinic', label: msg('الدور النهارده'), short: msg('الدور'), icon: 'queue', roles: ['MERCHANT'], clinic: 'RECEPTION' },
  { href: '/clinic/days', label: msg('الأيام الجاية'), icon: 'calendar', roles: ['MERCHANT'], clinic: 'RECEPTION' },
  { href: '/clinic/patients', label: msg('المرضى'), icon: 'people', roles: ['MERCHANT'], clinic: 'DOCTOR' },
  { href: '/clinic/report', label: msg('الإيرادات والتقرير'), short: msg('الإيرادات'), icon: 'wallet', roles: ['MERCHANT'], clinic: 'DOCTOR' },
  { href: '/clinic/settings', label: msg('الأسعار والمواعيد'), icon: 'gear', roles: ['MERCHANT'], clinic: 'DOCTOR' },
  { href: '/clinic/staff', label: msg('موظفين العيادة'), icon: 'badge', roles: ['MERCHANT'], clinic: 'DOCTOR' },
  { href: '/clinic/help', label: msg('المساعدة'), shop: msg('مساعدة'), icon: 'help', roles: ['MERCHANT'], clinic: 'RECEPTION' },
  { href: '/catalog', label: msg('المنتجات'), shop: msg('المنيو'), icon: 'food', roles: [...staff, 'MERCHANT'], parent: '/vendors' },
  { href: '/merchant/returns', label: msg('مرتجعات الفروع'), shop: msg('المرتجعات'), icon: 'returns', roles: ['MERCHANT'] },
  // Only for staff of a pharmacy branch (docs/production/PHARMACY_CHAT.md).
  { href: '/merchant/pharmacy-chats', label: msg('محادثات العملاء'), shop: msg('رسايل العملاء'), icon: 'chat', roles: ['MERCHANT'], pharmacy: true },
  // Only for a pharmacy's staff where invoices are open (docs/production/PHARMACY_INVOICES.md).
  { href: '/merchant/invoices', label: msg('فواتير الروشتات'), icon: 'ledger', roles: ['MERCHANT'], invoices: true },
  { href: '/merchant/statement', label: msg('كشف البضاعة'), icon: 'wallet', roles: ['MERCHANT'] },
  { href: '/merchant/sales', label: msg('مبيعات الفروع'), short: msg('المبيعات'), shop: msg('المبيعات'), icon: 'chart', roles: ['MERCHANT'] },
  { href: '/merchant/reviews', label: msg('تقييمات الفروع'), shop: msg('التقييمات'), icon: 'star', roles: ['MERCHANT'] },
  { href: '/merchant/promotions', label: msg('عروض فروعك'), shop: msg('العروض'), icon: 'price', roles: ['MERCHANT'] },
  { href: '/merchant/hours', label: msg('مواعيد الشغل'), icon: 'clock', roles: ['MERCHANT'] },
  { href: '/merchant/settings', label: msg('إعدادات المحل'), short: msg('الإعدادات'), shop: msg('إعدادات المحل'), icon: 'gear', roles: ['MERCHANT'] },
  { href: '/merchant/help', label: msg('المساعدة'), shop: msg('مساعدة'), icon: 'help', roles: ['MERCHANT'] },
];
/** The menu in sections; a screen is listed under one of them only. test/portal-menu.test.mjs checks that none is missing. */
const sections = [
  { label: msg('التشغيل'), hrefs: ['/overview', '/search', '/operations', '/orders', '/anything', '/parcels', '/rides', '/clinic', '/clinic/days', '/merchant', '/merchant/returns'] },
  { label: msg('العملاء'), hrefs: ['/support', '/support/chats', '/support/reports', '/recovery', '/support/reviews', '/merchant/pharmacy-chats', '/merchant/invoices'] },
  { label: msg('الفلوس'), hrefs: ['/commission', '/finance', '/finance/payments', '/finance/live', '/finance/settlements', '/finance/sales', '/clinic/report', '/merchant/statement', '/merchant/sales'] },
  { label: msg('الناس'), hrefs: ['/vendors', '/categories', '/clinics', '/clinics/usage', '/clinics/complaints', '/clinics/new', '/catalog', '/riders', '/join-requests', '/accounts', '/clinic/patients', '/clinic/staff', '/merchant/promotions', '/merchant/reviews'] },
  { label: msg('الإعدادات'), hrefs: ['/regions', '/rollout', '/pricing', '/banners', '/promotions', '/home-rows', '/referrals', '/clinic/settings', '/clinic/help', '/merchant/hours', '/merchant/settings', '/merchant/help'] },
  { label: msg('النظام'), hrefs: ['/health', '/backups', '/audit'] },
];
/** Four screens within a thumb's reach on a phone, by role. */
const quick: Record<string, string[]> = {
  MERCHANT: ['/merchant', '/catalog', '/merchant/sales', '/merchant/settings'],
  SUPPORT: ['/support', '/support/chats', '/recovery', '/parcels'],
  FINANCE: ['/finance', '/finance/payments', '/finance/settlements', '/finance/live'],
};
/** With real cash orders on, the accountant's four screens are the real ones first; the demo ledger stays in the tabs. */
const realCashQuick = ['/finance/live', '/finance/sales', '/finance/settlements', '/finance/payments'];
const staffQuick = ['/overview', '/orders', '/operations', '/support'];
const briefMode: Record<string, string> = { live: msg('كاش حقيقي'), paused: msg('الكاش متوقف'), demo: msg('تجريبي') };
const portalRoles = ['ADMIN', 'SUPER_ADMIN', 'SUPPORT', 'FINANCE', 'MERCHANT'];
/** A shop's menu is short, so it is one list in the order of picture 5 (design v5); help sits at the bottom. */
const clinicMenu = ['/clinic', '/clinic/days', '/clinic/patients', '/clinic/report', '/clinic/settings', '/clinic/staff'];
/** On a phone; the desk has the first two only. */
const clinicQuick = ['/clinic', '/clinic/days', '/clinic/report'];
const shopMenu = [...clinicMenu, '/merchant', '/catalog', '/merchant/promotions', '/merchant/pharmacy-chats', '/merchant/invoices', '/merchant/reviews', '/merchant/returns', '/merchant/sales', '/merchant/statement', '/merchant/hours', '/merchant/settings'];
const helpPage = '/merchant/help', clinicHelp = '/clinic/help';
/** The part of the portal, under the brand. */
const areas: Record<string, string> = { MERCHANT: msg('للمحلات'), ADMIN: msg('الإدارة'), SUPER_ADMIN: msg('الإدارة'), SUPPORT: msg('خدمة العملاء'), FINANCE: msg('المالية') };

/** B12: real cash orders on or not, read from the regions the account sees; cached a minute across pages. */
let modeCache: { key: string; at: number; mode: ReturnType<typeof moneyMode> } | null = null;
function useMoneyMode(session: WebSession, actorId: string) {
  const [mode, setMode] = useState(modeCache?.key === actorId ? modeCache.mode : null);
  useEffect(() => {
    if (!actorId) return;
    if (modeCache?.key !== actorId) setMode(null);
    else { setMode(modeCache.mode); if (Date.now() - modeCache.at < 60_000) return; }
    let alive = true;
    void (async () => {
      const regions = await session.request<{ id: string }[]>('regions').catch(() => []);
      // Every region is asked, ten at a time: «no real money» may be said only when none was left out.
      const statuses = await readStatuses(Array.isArray(regions) ? regions : [], r => session.request<{ liveCashOnDelivery: boolean; paused: boolean }>(`live/regions/${encodeURIComponent(r.id)}/status`), () => alive);
      if (!alive) return;
      const next = moneyMode(statuses); modeCache = { key: actorId, at: Date.now(), mode: next };
      setMode(next);
    })();
    return () => { alive = false; };
  }, [session, actorId]);
  return mode;
}
function MoneyBadge({ mode }: { mode: ReturnType<typeof moneyMode> | null }) {
  const t = useT();
  if (!mode?.label) return null;
  return <span className={`notice notice-${mode.tone}`}><Icon name="shield" /><span className="long">{t(mode.label, { count: mode.count })}</span>{briefMode[mode.tone] && <span className="brief">{t(briefMode[mode.tone])}</span>}</span>;
}

const chatsPage = '/merchant/pharmacy-chats';
/**
 * Whether this merchant has the chats screen («محادثات العملاء»), and how many customers wrote and were not read yet, for
 * the red number beside it. Asked on every screen, then every 30 seconds while the tab is in front; on the chats screen
 * itself the screen's own list says the number. The last answer survives moving between screens.
 */
let chatsCache: { key: string; shows: boolean; invoices: boolean; people: number } | null = null;
function useShopChats(session: WebSession, actor: Actor | null, reading: boolean, onPeople: (href: string, count: number) => void) {
  const key = actor?.role === 'MERCHANT' ? actor.id : '';
  const cached = chatsCache?.key === key ? chatsCache : null, [shows, setShows] = useState(cached?.shows ?? false), [invoices, setInvoices] = useState(cached?.invoices ?? false);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const show = () => { const known = chatsCache?.key === key ? chatsCache : null; setShows(known?.shows ?? false); setInvoices(known?.invoices ?? false); onPeople(chatsPage, known?.people ?? 0); };
    // A failed look keeps what is shown; the next one tries again.
    const load = () => void session.request('pharmacy-chats').then(page => { if (alive) { chatsCache = { key, shows: showsPharmacyMenu(page), invoices: showsInvoices(page), people: peopleWaiting(page) }; show(); } }, () => {});
    const look = () => { if (document.visibilityState === 'visible') load(); };
    show();
    if (reading && chatsCache?.key === key) return () => { alive = false; };
    load();
    if (reading) return () => { alive = false; };
    const timer = setInterval(look, 30_000);
    document.addEventListener('visibilitychange', look);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, [session, key, reading, onPeople]);
  return { pharmacy: !!key && shows, invoices: !!key && invoices };
}

/** What this account does at a clinic, and whether that is all it has. Cached per account; an account without a clinic keeps its shop menu. */
type Clinic = { role: ClinicRole; only: boolean } | null;
let clinicCache: { key: string; clinic: Clinic } | null = null;
async function readClinic(session: WebSession, actor: Actor): Promise<Clinic> {
  if (actor.role !== 'MERCHANT') return null;
  if (clinicCache?.key !== actor.id) try { clinicCache = { key: actor.id, clinic: clinicAccess(parseMine(await session.request('clinics'))) }; } catch { return null; }
  return clinicCache.clinic;
}
function useClinic(session: WebSession, actor: Actor | null): Clinic {
  const [clinic, setClinic] = useState<Clinic>(actor && clinicCache?.key === actor.id ? clinicCache.clinic : null);
  useEffect(() => { let alive = true; if (!actor) setClinic(null); else void readClinic(session, actor).then(found => { if (alive) setClinic(found); }); return () => { alive = false; }; }, [session, actor]);
  return clinic;
}
const shopScreen = (path: string | null) => !!path && (path.startsWith('/merchant') || path === '/catalog');

/** The staff's search in the top bar. What they type lives in this box alone: it goes when they sign out, and a letter draws nothing else again. */
function TopbarSearch() {
  const t = useT(), router = useRouter(), { ask } = useSharedSession(), [found, setFound] = useState('');
  return <form className="topbar-search" role="search" onSubmit={event => { event.preventDefault(); const q = found.trim(); if (q.length >= 2) { ask(q); router.push('/search'); } }}>
    <label><Icon name="search" /><span className="visually-hidden">{t('بحث برقم طلب، محل، مندوب أو موبايل')}</span><input type="search" value={found} onChange={event => setFound(event.target.value)} maxLength={60} placeholder={t('رقم طلب، محل، مندوب أو موبايل…')} /></label></form>;
}

export default function SessionGate({ title, roles, children }: { title: string; roles: string[]; children: (session: WebSession, expired: () => void) => ReactNode }) {
  const t = useT();
  const { session, actor, setActor } = useSharedSession(), expired = useCallback(() => setActor(null), [setActor]); // the same function every time: a screen reads its data again when it changes
  const pathname = usePathname(), router = useRouter();
  const sheet = useRef<HTMLDialogElement>(null), [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({}), [sheetOpen, setSheetOpen] = useState(false);
  const setCount = useCallback((href: string, count: number) => { if (href === chatsPage && chatsCache) chatsCache.people = count; setCounts(old => old[href] === count ? old : { ...old, [href]: count }); }, []);
  useEffect(() => { document.title = t('{title} | طيارك', { title }); }, [title, t]);
  const tabs = useRef<HTMLElement>(null), menuBox = useRef<HTMLElement>(null);
  // A link in the «المزيد» sheet opens its screen; the sheet closes with it.
  useEffect(() => { sheet.current?.close(); }, [pathname]);
  // The open screen is always visible in the menu and in the tabs, however long they are.
  useEffect(() => { for (const box of [tabs.current, menuBox.current]) box?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [pathname, actor]);
  // Shops and the team both get alerts in this browser, so every screen listens, not only the bell of the team.
  useEffect(() => onAlertTouched(url => router.push(url)), [router]);
  const clinic = useClinic(session, actor), leaving = !!clinic?.only && shopScreen(pathname);
  useEffect(() => { if (leaving) router.replace(clinicMenu[0]); }, [leaving, router]);
  const { pharmacy, invoices } = useShopChats(session, clinic?.only ? null : actor, pathname === chatsPage, setCount), mode = useMoneyMode(session, actor?.id ?? '');
  // A clinic's person opens on the queue, and never sees a shop's screen on the way.
  const enter = async (current: Actor) => { await readClinic(session, current); setActor(current); if (!roles.includes(current.role)) router.replace(screens.find(screen => screen.roles.includes(current.role))!.href); };
  // Design v5: the sign-in on one side, and on the other the way a new shop joins (/join, reviewed by staff).
  if (!actor) return <main className="login">
    <section className="login-main"><Brand area={msg('لوحة المحلات والإدارة')} />
      <SignIn title={title} session={session} roles={portalRoles} onActor={enter} />
      <Preferences /><p className="small-note">{t('بوابة المحلات والإدارة • نسخة تجريبية ببيانات مصطنعة. الطلبات والدفع والتحويلات الحقيقية غير مفعّلة.')} <Link href="/">{t('مشاهدة محاكاة المسار')}</Link></p></section>
    <aside className="login-join" aria-labelledby="join-title"><span className="join-art" aria-hidden="true">🛵</span><h2 id="join-title">{t('عندك محل؟')}</h2><p>{t('انضم لطيارك وخلّي طلباتك توصل لحد بيت العميل.')}</p>
      <ol><li>{t('سجّل بيانات محلك')}</li><li>{t('الإدارة بتراجع وتكلمك')}</li><li>{t('ارفع المنيو وابدأ استقبل طلبات')}</li></ol>
      <Link className="button join-button" href="/join">{t('انضم كمحل')}</Link></aside></main>;
  // The service refuses everything else until this is done.
  if (actor.mustEnroll) return <main className="enrol"><Brand /><h1>{t('حساب الإدارة محتاج خطوة تانية للدخول')}</h1><SecondStep session={session} expired={expired} mfa={{ available: true, required: true, enabled: false, recoveryCodesLeft: 0 }} onChange={() => setActor(session.enrolled())} /><button onClick={() => { setActor(null); void session.logout(browserToken); }}>{t('تسجيل الخروج')}</button></main>;
  const shop = actor.role === 'MERCHANT', isStaff = staff.includes(actor.role);
  const mine = screens.filter(screen => screen.roles.includes(actor.role) && (!('pharmacy' in screen) || pharmacy) && (!('invoices' in screen) || invoices) && ('clinic' in screen ? !!clinic && (screen.clinic === 'RECEPTION' || clinic.role === 'DOCTOR') : !clinic?.only)), allowed = roles.includes(actor.role);
  const help = shop ? mine.find(screen => screen.href === (clinic?.only ? clinicHelp : helpPage)) : undefined;
  const name = (screen: typeof screens[number], brief = false, tab = false) => t(brief && 'short' in screen && screen.short ? screen.short : shop && 'shop' in screen && screen.shop ? screen.shop : !tab && !brief && 'nav' in screen && screen.nav ? screen.nav : brief && 'short' in screen && screen.short ? screen.short : screen.label);
  // What waits on a page without a link of its own counts on its parent's.
  const count = (href: string) => (counts[href] ?? 0) + mine.reduce((sum, screen) => sum + ('merged' in screen && screen.parent === href ? counts[screen.href] ?? 0 : 0), 0), realCash = mode?.tone === 'live' || mode?.tone === 'paused';
  // The count is read after the name (aria-describedby), so the link keeps its plain name: «خدمة العملاء», not «خدمة العملاء 3».
  const link = (screen: typeof screens[number], where: string, brief = false) => { const waiting = count(screen.href), note = `${where}-count-${screen.href.replace(/\W+/g, '-')}`;
    return <Link key={screen.href} href={screen.href === '/finance' && realCash ? '/finance/live' : screen.href} className="nav-link" aria-current={pathname === screen.href ? 'page' : family[0]?.href === screen.href ? 'true' : undefined} aria-describedby={waiting > 0 ? note : undefined}><Icon name={screen.icon} /><span className="nav-label">{name(screen, brief)}</span>{waiting > 0 && <span className="nav-count" aria-hidden="true">{shownCount(waiting)}</span>}{waiting > 0 && <span id={note} hidden>{t('مستني {count}', { count: waiting })}</span>}</Link>; };
  // A screen opened from its parent's tabs: the menu shows the parent, and the tabs sit on top of each of them.
  const parentOf = (screen: typeof screens[number]) => 'parent' in screen && screen.parent && mine.some(row => row.href === screen.parent) ? screen.parent : '';
  const here = mine.find(screen => screen.href === pathname), head = here ? parentOf(here) || here.href : '';
  const family = here ? mine.filter(screen => (screen.href === head || parentOf(screen) === head) && !('merged' in screen)) : [];
  const menu = (where: string) => shop
    ? <div className="menu-section">{shopMenu.flatMap(href => mine.filter(screen => screen.href === href)).map(screen => link(screen, where))}</div>
    : sections.map(section => { const rows = section.hrefs.flatMap(href => mine.filter(screen => screen.href === href)); const shown = rows.filter(screen => !parentOf(screen)); return shown.length ? <div className="menu-section" key={section.label}><p>{t(section.label)}</p>{shown.map(screen => link(screen, where))}</div> : null; });
  const signOut = () => { sheet.current?.close(); setSheetOpen(false); setActor(null); void session.logout(browserToken); };
  const footer = (where: string) => <div className="sidebar-user">
    {help && link(help, where)}
    <div className="account-row"><Link href="/account" className="nav-link account-link" aria-current={pathname === '/account' ? 'page' : undefined}><span className="avatar" aria-hidden="true">{[...actor.displayName.trim()][0] ?? ''}</span><span className="sidebar-name"><strong>{actor.displayName}</strong><span>{t('{role} • حسابي', { role: clinic?.only ? memberLabels[clinic.role] : roleLabels[actor.role] ?? actor.role })}</span></span></Link>
      <button type="button" className="sign-out" title={t('تسجيل الخروج')} onClick={signOut}><Icon name="logout" /><span className="sign-out-label">{t('تسجيل الخروج')}</span></button></div>
    <Preferences /></div>;
  const quickLinks = (actor.role === 'FINANCE' && realCash ? realCashQuick : clinic?.only ? clinicQuick : quick[actor.role] ?? staffQuick).flatMap(href => mine.filter(screen => screen.href === href));
  const area = clinic?.only ? msg('للعيادات') : areas[actor.role];
  // On a phone the chats screen is inside «المزيد», so its number is on that button too.
  const inMore = pharmacy ? count(chatsPage) : 0;
  const searching = actor.role === 'ADMIN' || actor.role === 'SUPER_ADMIN';
  return <NavCounts.Provider value={setCount}><div className="portal" data-area={shop ? 'shop' : 'staff'}>
    <a className="skip-link" href="#content">{t('تخطي للمحتوى')}</a>
    <aside className="sidebar"><Brand area={area} />
      <nav id="portal-menu" ref={menuBox} aria-label={t('أقسام البوابة')}>{menu('side')}</nav>{footer('side')}
    </aside>
    <div className="frame"><header className="topbar"><h1>{t(title)}</h1><div className="topbar-tools" ref={setSlot} />
      {searching && pathname !== '/search' && <TopbarSearch />}
      {!clinic?.only && <MoneyBadge mode={mode} />}{isStaff && <InboxBell key={`${actor.id}:${session.revision}`} session={session} onCounts={setCount} />}</header>
      <main id="content" className="content">
        {allowed && family.length > 1 && <nav className="sub-nav" ref={tabs} aria-label={t('أقسام {name}', { name: name(family[0]) })}>{family.map(screen => <Link key={screen.href} href={screen.href} aria-current={pathname === screen.href ? 'page' : undefined}>{name(screen, false, true)}</Link>)}</nav>}
        {allowed ? <TopbarSlot.Provider value={slot}><ScreenTitle.Provider value={title}><div className="screen" key={`${actor.id}:${session.revision}`}>{!leaving && children(session, expired)}</div></ScreenTitle.Provider></TopbarSlot.Provider> : <Empty title={t('القسم ده مش متاح لحسابك')}>{t('اختار قسم من القائمة، أو سجّل الدخول بحساب عليه الصلاحية.')}</Empty>}
      </main></div>
    <nav className="quick-nav" aria-label={t('وصول سريع')}>{quickLinks.map(screen => link(screen, 'quick', true))}
      <button type="button" className="nav-link menu-toggle" aria-haspopup="dialog" aria-expanded={sheetOpen} aria-describedby={inMore > 0 ? 'more-count' : undefined} onClick={() => { sheet.current?.showModal(); setSheetOpen(true); }}><Icon name="more" /><span className="nav-label">{t('المزيد')}</span>{inMore > 0 && <span className="nav-count" aria-hidden="true">{shownCount(inMore)}</span>}{inMore > 0 && <span id="more-count" hidden>{t('مستني {count}', { count: inMore })}</span>}</button></nav>
    <dialog ref={sheet} className="more-sheet" aria-label={t('كل الأقسام')} onClose={() => setSheetOpen(false)} onClick={event => { if (event.target === event.currentTarget) sheet.current?.close(); }}>
      <div className="more-sheet-body"><header><Brand area={area} /><button type="button" className="icon-button" aria-label={t('اقفل القايمة')} onClick={() => sheet.current?.close()}><Icon name="close" /></button></header>
        {/* The link of the open screen changes no address, so the sheet closes on the press itself. */}
        <nav aria-label={t('أقسام البوابة')} onClick={event => { if ((event.target as Element).closest('a[aria-current=page]')) sheet.current?.close(); }}>{menu('sheet')}</nav>{footer('sheet')}</div></dialog>
  </div></NavCounts.Provider>;
}
