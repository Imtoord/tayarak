'use client';
import { msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { useSharedSession } from '../session-provider';
import { foundOrder } from '../management.mjs';
import { usePortalTask } from '../portal-task';
import { placeName } from '../names.mjs';
import { Badge, Empty, Icon, PageHead } from '../ui';
import type { WebSession } from '../web-session.mjs';

/** One search box for administrators: an order number or phone, or names of accounts and shops (Phase 6). Audited. */
type Result = { orders: { id: string; code: string; kind?: string; status: string; isSandbox: boolean; createdAt: string; customerName: string }[];
  accounts: { id: string; displayName: string; role: string; isActive: boolean }[];
  shops: { id: string; label: string; isActive: boolean; vendorName: string }[] };
const roles: Record<string, string> = { CUSTOMER: msg('عميل'), RIDER: msg('مندوب'), MERCHANT: msg('محل'), SUPPORT: msg('خدمة عملاء'), FINANCE: msg('مالية'), ADMIN: msg('إدارة'), SUPER_ADMIN: msg('إدارة عامة') };

function Search({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const t = useT();
  const { asked, ask } = useSharedSession(), { busy, error, run } = usePortalTask(expired), [q, setQ] = useState(asked), [r, setR] = useState<Result | null>(null);
  const go = (text: string) => run(async () => setR(await session.request<Result>(`admin/search?regionId=${encodeURIComponent(regionId)}&q=${encodeURIComponent(text.trim())}`)));
  // The last search runs at once: from the box in the top bar, on the way back to this page, and in another region.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (asked) void go(asked); }, [regionId]);
  const none = r && !r.orders.length && !r.accounts.length && !r.shops.length;
  return <>
    <form className="find-form" role="search" onSubmit={e => { e.preventDefault(); if (q.trim().length >= 2) { ask(q.trim()); void go(q); } }}>
      <label className="find"><Icon name="search" /><span className="visually-hidden">{t('رقم الطلب (6 حروف) أو الموبايل أو الاسم')}</span><input type="search" placeholder={t('رقم الطلب (6 حروف) أو الموبايل أو الاسم')} value={q} onChange={e => setQ(e.target.value)} maxLength={60} autoFocus /></label>
      <button className="primary" disabled={busy || q.trim().length < 2}>{t('ابحث')}</button></form>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {!r && !busy && !error && <Empty icon="search" title={t('دوّر على طلب أو حساب أو محل')}>{t('اكتب كود الطلب من 6 حروف، أو رقم الموبايل، أو جزء من الاسم.')}</Empty>}
    {none && <Empty icon="search" title={t('مالقيناش حاجة في المنطقة دي')}>{t('راجع الحروف، أو غيّر المنطقة من فوق.')}</Empty>}
    {!!r?.orders.length && <section className="stops-card"><h2>{t('الطلبات')}</h2><ul className="line-items">{r.orders.map(o => { const { kind, href, state } = foundOrder(o); return <li key={o.id}><span><Link href={href}>{t(kind)} <bdi dir="ltr">{o.code}</bdi></Link> • {o.customerName}{o.isSandbox && <> <Badge>{t('تجريبي')}</Badge></>}</span><Badge tone={state.tone}>{t(state.label)}</Badge></li>; })}</ul></section>}
    {!!r?.accounts.length && <section className="stops-card"><h2>{t('الحسابات')}</h2><ul className="line-items">{r.accounts.map(a => <li key={a.id}><span><Link href="/accounts">{a.displayName}</Link> • {t(roles[a.role] ?? a.role)}</span>{!a.isActive && <Badge tone="danger">{t('مقفول')}</Badge>}</li>)}</ul></section>}
    {!!r?.shops.length && <section className="stops-card"><h2>{t('المحلات')}</h2><ul className="line-items">{r.shops.map(s => <li key={s.id}><span><Link href="/vendors">{placeName(s.vendorName, s.label)}</Link></span>{!s.isActive && <Badge tone="danger">{t('مقفول')}</Badge>}</li>)}</ul></section>}
    <p className="hint">{t('كل بحث بيتسجل في سجل المراجعة.')}</p></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('بحث')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <><PageHead title={t('بحث')}>{t('طلب أو حساب أو محل في منطقتك.')}</PageHead><RegionScope session={session} expired={expired}>{regionId => <Search session={session} expired={expired} regionId={regionId} />}</RegionScope></>}</SessionGate>; }
