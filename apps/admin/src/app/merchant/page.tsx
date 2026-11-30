'use client';
import { useCallback, useEffect, useState } from 'react';
import FundingClaims from '../funding-claims';
import MerchantCustody from '../merchant-custody-panel';
import { merchantCustodyCapabilities } from '../merchant-custody.mjs';
import BeneficiaryReceipts from '../beneficiary-receipts-panel';
import SessionGate from '../session-gate';
import MerchantChat from './chat';
import Notifications from '../notifications';
import { ApiError, egp, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
type VendorOrder = { id: string; branchLabel: string; status: string; version: number; isSandbox: boolean; cancellationRequested: boolean; itemTotalPiasters: number; items: { id: string; productNameSnapshot: string; qty: number; totalPiasters: number }[] };
type Page = { items: VendorOrder[]; pageInfo: { nextCursor: string | null } };
const next: Record<string, string> = { PENDING: 'ACCEPTED', ACCEPTED: 'PREPARING', PREPARING: 'READY' };
const labels: Record<string, string> = { PENDING: 'طلب جديد', ACCEPTED: 'تم قبول الطلب', PREPARING: 'جاري التجهيز', READY: 'جاهز للاستلام', PICKED_UP: 'تم الاستلام', RETURN_REQUESTED: 'طلب إرجاع', RETURNED: 'تم الإرجاع', CANCELLED: 'تم الإلغاء', DISPUTED: 'قيد حل نزاع' };
const actions: Record<string, string> = { ACCEPTED: 'قبول الطلب', PREPARING: 'بدء التجهيز', READY: 'جاهز للاستلام' };
function MerchantOrders({ session, expired }: { session: WebSession; expired: () => void }) {
  const { busy, error, run: baseRun } = usePortalTask(expired);
  const [custody, setCustody] = useState(false);
  const [parentReadRevision,setParentReadRevision] = useState(0);
  const [orders, setOrders] = useState<VendorOrder[]>([]), [cursor, setCursor] = useState<string | null>(null);
  const run = useCallback((action:()=>Promise<void>)=>baseRun(async()=>{try{await action();}catch(e){setOrders([]);setCursor(null);setCustody(false);throw e;}}),[baseRun]);
  const refresh = useCallback(async () => { let enabled=false;try{enabled=merchantCustodyCapabilities(await session.request('custody-capabilities')).historyEnabled;}catch(e){if(!(e instanceof ApiError)||![404,503].includes(e.status))throw e;} const page = await session.request<Page>('vendor-orders?limit=20'); setOrders(page.items); setCursor(page.pageInfo.nextCursor);setCustody(enabled);setParentReadRevision(value=>value+1); }, [session]);
  useEffect(() => { void run(refresh); }, [run, refresh]);
  return <><Notifications session={session} expired={expired}/><div className="portal-controls"><div><h2>طلبات الفروع المصرح ليك بيها</h2><p>كل محل بيشوف طلباته الفرعية بس. الإلغاء الكامل بيوقف التجهيز من الخدمة.</p></div><button disabled={busy} onClick={() => void run(refresh)}>تحديث الطلبات</button></div>{busy && <p role="status">جاري التحديث…</p>}{error && <p role="alert" className="portal-error">{error}</p>}{!orders.length && !busy && <section className="offer-card"><h3>مفيش طلبات ظاهرة للحساب</h3><p>لو متوقع طلب، حدّث البيانات أو راجع صلاحية الفرع مع مسؤول الخدمة.</p></section>}<section className="merchant-orders">{orders.map(order => <article className="stops-card" key={order.id}><div className="map-heading"><h3>{order.branchLabel}</h3><span className="notice">{order.isSandbox ? 'SANDBOX' : 'سجل طلب'}</span></div><p>{labels[order.status] ?? 'الحالة محتاجة تحديث'}</p>{order.cancellationRequested && <p className="portal-error">في طلب إلغاء للطلب بالكامل • التجهيز متوقف للمراجعة. ده مش تأكيد استرداد فلوس.</p>}<ul>{order.items.map(item => <li key={item.id}><span>{item.productNameSnapshot} × {item.qty}</span><bdi>{egp(item.totalPiasters)}</bdi></li>)}</ul><p>إجمالي منتجات الفرع: <bdi>{egp(order.itemTotalPiasters)}</bdi></p><p className="small-note">المبلغ ده مش إثبات دفع أو تحصيل. مفيش تحويلات أو إثباتات مالية من الشاشة دي.</p>{next[order.status] && <button className="primary" disabled={busy || !!error || order.cancellationRequested || !order.isSandbox} onClick={() => void run(async () => { await session.request(`vendor-orders/${encodeURIComponent(order.id)}/status`, { method: 'PATCH', key: crypto.randomUUID(), body: { status: next[order.status], expectedVersion: order.version, reason: 'Merchant preparation from authorized portal' } }); await refresh(); })}>{actions[next[order.status]]}</button>}{order.isSandbox && <><MerchantChat session={session} id={order.id} expired={expired} />{custody&&<MerchantCustody session={session} vendorOrderId={order.id} orderVersion={order.version} parentReadRevision={parentReadRevision} cancellationRequested={order.cancellationRequested} expired={expired}/>}<FundingClaims session={session} expired={expired} vendorOrderId={order.id}/><BeneficiaryReceipts session={session} expired={expired} vendorOrderId={order.id}/></>}</article>)}</section>{cursor && <button disabled={busy} onClick={() => void run(async () => { const page = await session.request<Page>(`vendor-orders?limit=20&cursor=${encodeURIComponent(cursor)}`); setOrders(rows => [...rows, ...page.items]); setCursor(page.pageInfo.nextCursor); })}>طلبات أقدم</button>}</>;
}
export default function Page() { return <SessionGate title="بوابة المحلات" roles={['MERCHANT']}>{(session, expired) => <MerchantOrders session={session} expired={expired} />}</SessionGate>; }
