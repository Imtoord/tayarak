'use client';
import Link from 'next/link';
import { useState } from 'react';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { usePortalTask } from '../portal-task';
import { Badge, Empty, PageHead } from '../ui';
import type { WebSession } from '../web-session.mjs';

/** One search box for administrators: an order number or phone, or names of accounts and shops (Phase 6). Audited. */
type Result = { orders: { id: string; code: string; status: string; isSandbox: boolean; createdAt: string; customerName: string }[];
  accounts: { id: string; displayName: string; role: string; isActive: boolean }[];
  shops: { id: string; label: string; isActive: boolean; vendorName: string }[] };
const roles: Record<string, string> = { CUSTOMER: 'عميل', RIDER: 'مندوب', MERCHANT: 'محل', SUPPORT: 'خدمة عملاء', FINANCE: 'مالية', ADMIN: 'إدارة', SUPER_ADMIN: 'إدارة عامة' };

function Search({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { busy, error, run } = usePortalTask(expired), [q, setQ] = useState(''), [r, setR] = useState<Result | null>(null);
  const go = () => run(async () => setR(await session.request<Result>(`admin/search?regionId=${encodeURIComponent(regionId)}&q=${encodeURIComponent(q.trim())}`)));
  const none = r && !r.orders.length && !r.accounts.length && !r.shops.length;
  return <>
    <form className="portal-controls" role="search" onSubmit={e => { e.preventDefault(); if (q.trim().length >= 2) void go(); }}>
      <label>رقم الطلب (6 حروف) أو الموبايل أو الاسم<input type="search" value={q} onChange={e => setQ(e.target.value)} maxLength={60} autoFocus /></label>
      <button className="primary" disabled={busy || q.trim().length < 2}>ابحث</button></form>
    {error && <p role="alert" className="portal-error">{error}</p>}
    {none && <Empty title="مالقيناش حاجة في المنطقة دي" />}
    {!!r?.orders.length && <section className="stops-card"><h2>الطلبات</h2><ul className="line-items">{r.orders.map(o => <li key={o.id}><span><Link href={`/orders?id=${encodeURIComponent(o.id)}`}>طلب <bdi dir="ltr">{o.code}</bdi></Link> • {o.customerName}{o.isSandbox && <> <Badge>تجريبي</Badge></>}</span><span>{o.status}</span></li>)}</ul></section>}
    {!!r?.accounts.length && <section className="stops-card"><h2>الحسابات</h2><ul className="line-items">{r.accounts.map(a => <li key={a.id}><span><Link href="/accounts">{a.displayName}</Link> • {roles[a.role] ?? a.role}</span>{!a.isActive && <Badge tone="danger">مقفول</Badge>}</li>)}</ul></section>}
    {!!r?.shops.length && <section className="stops-card"><h2>المحلات</h2><ul className="line-items">{r.shops.map(s => <li key={s.id}><span><Link href="/vendors">{s.vendorName} • {s.label}</Link></span>{!s.isActive && <Badge tone="danger">مقفول</Badge>}</li>)}</ul></section>}
    <p className="hint">كل بحث بيتسجل في سجل المراجعة.</p></>;
}
export default function Page() { return <SessionGate title="بحث" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <><PageHead title="بحث">طلب أو حساب أو محل في منطقتك.</PageHead><RegionScope session={session} expired={expired}>{regionId => <Search session={session} expired={expired} regionId={regionId} />}</RegionScope></>}</SessionGate>; }
