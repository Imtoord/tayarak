'use client';
import { useCallback, useEffect, useState } from 'react';
import { type MasterOrder, orderStates, parseOrders, paymentLabels, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import SessionGate from '../session-gate';
import { shopsText } from '../settlements.mjs';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../ui';
import { orderCode } from '../payments.mjs';
import { useRecovery } from '../use-recovery';
import { egp, type WebSession } from '../web-session.mjs';
import { optionsText } from '../product-options.mjs';

type Detail = { id: string; status?: string; productsTotalPiasters?: number; deliveryFeePiasters: number | null; vendorOrders: { id: string; branchLabel: string; status: string; itemTotalPiasters: number; items: { productNameSnapshot: string; optionsSnapshot?: unknown; qty: number; totalPiasters: number }[] }[] };
const branchStates: Record<string, string> = { PENDING: 'جديد', ACCEPTED: 'اتقبل', PREPARING: 'بيتجهز', READY: 'جاهز', PICKED_UP: 'مع المندوب', DELIVERED: 'اتسلم', RETURN_REQUESTED: 'راجع للفرع', RETURNED: 'رجع', CANCELLED: 'اتلغى', DISPUTED: 'نزاع' };
const cairo = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' });
function Orders({ session, expired }: { session: WebSession; expired: () => void }) {
  const desk = useRecovery(session, expired), { read } = desk;
  const [status, setStatus] = useState(''), [rows, setRows] = useState<MasterOrder[] | null>(null), [cursor, setCursor] = useState<string | null>(null), [detail, setDetail] = useState<Detail | null>(null);
  const load = useCallback(async (next: string, from?: string | null) => {
    if (!from) { setRows(null); setDetail(null); setCursor(null); }
    const page = parseOrders(await session.request(`orders?limit=20${next ? `&status=${next}` : ''}${from ? `&cursor=${encodeURIComponent(from)}` : ''}`));
    setRows(old => from && old ? [...old, ...page.items] : page.items); setCursor(page.nextCursor);
  }, [session]);
  // A link from the search page (/orders?id=…) opens that order on top, whatever page of the list it is on.
  const [found, setFound] = useState<Detail | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('id'); read(async () => { await load(''); if (id) setFound(await session.request<Detail>(`orders/${encodeURIComponent(id)}`)); }); }, [load]);
  return <><PageHead title="كل طلبات مناطقك" actions={<button disabled={desk.busy} onClick={() => read(() => load(status))}><Icon name="refresh" />تحديث</button>}>الصفحة دي للمتابعة. التوزيع من العمليات، والإلغاء والمرتجعات من القسم بتاعهم.</PageHead>
    <div className="portal-controls"><label>حالة الطلب<select value={status} disabled={desk.busy} onChange={event => { const next = event.target.value; setStatus(next); read(() => load(next)); }}><option value="">كل الحالات</option>{Object.entries(orderStates).map(([value, state]) => <option key={value} value={value}>{state.label}</option>)}</select></label></div>
    <RecoveryStatus {...desk} />
    {found && <article className="case-card" aria-label="الطلب اللي اتفتح من البحث"><header><div><h3>طلب {orderCode(found.id)}</h3></div>{found.status && orderStates[found.status] && <Badge tone={orderStates[found.status].tone}>{orderStates[found.status].label}</Badge>}</header>
      {found.productsTotalPiasters !== undefined && <p className="case-total"><span>قيمة المنتجات</span><bdi>{egp(found.productsTotalPiasters)}</bdi></p>}
      <ul className="line-items">{found.vendorOrders.map(v => <li key={v.id}><span>{v.branchLabel} • {v.items.map(i => `${i.productNameSnapshot}${optionsText(i.optionsSnapshot) && ` (${optionsText(i.optionsSnapshot)})`} × ${i.qty}`).join('، ')}</span><bdi>{egp(v.itemTotalPiasters)}</bdi></li>)}</ul>
      <button onClick={() => setFound(null)}>قفل</button></article>}
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title="مفيش طلبات هنا" />}
    <div className="case-grid">{rows?.map(row => { const state = orderStates[row.status], opened = detail?.id === row.id ? detail : null; return <article className="case-card" key={row.id}><header><div><h3>{row.kind === 'PARCEL' ? 'طرد' : 'طلب'} {orderCode(row.id)}</h3><p>{row.kind === 'PARCEL' ? 'توصيل طرد من عنوان لعنوان' : shopsText(row.vendorOrderCount)} • {cairo.format(new Date(row.createdAt))}</p></div><Badge tone={state.tone}>{state.label}</Badge></header>
      {row.kind === 'PARCEL' ? <p className="small-note">مفيش منتجات في الطرد. تفاصيله ومتابعته من صفحة «الطرود».</p> : <p className="case-total"><span>قيمة المنتجات</span><bdi>{egp(row.productsTotalPiasters)}</bdi></p>}<p className="small-note">{paymentLabels[row.paymentMethod] ?? 'طريقة دفع محتاجة مراجعة'}{row.chosenVehicleType && ` • ${vehicleKinds[row.chosenVehicleType]}`}</p>
      {opened && opened.deliveryFeePiasters !== null && <p className="case-total"><span>رسوم التوصيل</span><bdi>{egp(opened.deliveryFeePiasters)}</bdi></p>}
      {opened && <ul className="branch-list">{opened.vendorOrders.map(child => <li key={child.id}><div><strong>{child.branchLabel}</strong><span>{child.items.map(item => `${item.productNameSnapshot}${optionsText(item.optionsSnapshot) && ` (${optionsText(item.optionsSnapshot)})`} × ${item.qty}`).join('، ')}</span></div><Badge>{branchStates[child.status] ?? child.status}</Badge><bdi>{egp(child.itemTotalPiasters)}</bdi></li>)}</ul>}
      <button disabled={desk.busy} aria-expanded={!!opened} onClick={() => opened ? setDetail(null) : read(async () => { setDetail(null); setDetail(await session.request<Detail>(`orders/${encodeURIComponent(row.id)}`)); })}>{opened ? 'إخفاء المحلات' : 'عرض المحلات والمنتجات'}</button></article>; })}</div>
    {cursor && <button disabled={desk.busy} onClick={() => read(() => load(status, cursor))}>طلبات أقدم</button>}</>;
}
export default function Page() { return <SessionGate title="الطلبات" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Orders session={session} expired={expired} />}</SessionGate>; }
