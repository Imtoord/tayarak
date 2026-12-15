'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import FundingClaims from '../funding-claims';
import MerchantCustody from '../merchant-custody-panel';
import { merchantCustodyCapabilities } from '../merchant-custody.mjs';
import BeneficiaryReceipts from '../beneficiary-receipts-panel';
import SessionGate from '../session-gate';
import MerchantChat from './chat';
import Opening from './opening';
import LiveCash from './live-cash';
import PickupDesk from './pickup-desk';
import { isPickup, pickupLine, pickupReadyMinutes } from '../pickup.mjs';
import Substitutions from './substitutions';
import { orderLines } from '../substitutions.mjs';
import { unreadByShopOrder } from '../chat.mjs';
import Notifications from '../notifications';
import { ApiError, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
import { AskForm, useAsk } from '../inline-ask';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import type { Tone } from '../recovery.mjs';
import { clockWaiting, scheduledBadge, slotText } from '../scheduled.mjs';
type VendorOrder = { fulfilment?: string; expectedReadyAt?: string | null; branchId: string; createdAt: string; scheduledFor?: string | null; dispatchAt?: string | null; id: string; orderCode: string; branchLabel: string; status: string; version: number; isSandbox: boolean; cancellationRequested: boolean; itemTotalPiasters: number; items: { id: string; productNameSnapshot: string; qty: number; removedQty?: number; unitPricePiasters: number; totalPiasters: number; replacesItemId?: string | null }[] };
type Page = { items: VendorOrder[]; pageInfo: { nextCursor: string | null } };
/** Two taps: take the order, which starts preparing it, then ready. A scheduled order taken early is only accepted. */
const next = (order: VendorOrder) => ({ PENDING: clockWaiting(order) ? 'ACCEPTED' : 'PREPARING', ACCEPTED: 'READY', PREPARING: 'READY' } as Record<string, string>)[order.status];
const toAnswer = ['PENDING', 'ACCEPTED', 'PREPARING'];
const tones: Record<string, Tone> = { PENDING: 'danger', ACCEPTED: 'warning', PREPARING: 'warning', READY: 'info', PICKED_UP: 'success', DELIVERED: 'success', RETURN_REQUESTED: 'warning', DISPUTED: 'danger' };
/** The shop's board: what to answer, what to prepare, and what waits for the Rider. */
const columns = [
  { key: 'NEW', label: msg('طلبات جديدة'), icon: 'orders', tone: 'danger', statuses: ['PENDING'] },
  { key: 'WORK', label: msg('قيد التجهيز'), icon: 'clock', tone: 'warning', statuses: ['ACCEPTED', 'PREPARING'] },
  { key: 'READY', label: msg('مستني المندوب'), icon: 'box', tone: 'info', statuses: ['READY'] },
] as const;
const open = columns.flatMap(column => [...column.statuses] as string[]);
type Filter = 'ACTIVE' | 'SCHEDULED' | 'REST' | 'ALL';
const labels: Record<string, string> = { DELIVERED: msg('اتسلم للعميل'), PENDING: msg('طلب جديد'), ACCEPTED: msg('تم قبول الطلب'), PREPARING: msg('جاري التجهيز'), READY: msg('جاهز للاستلام'), PICKED_UP: msg('تم الاستلام'), RETURN_REQUESTED: msg('طلب إرجاع'), RETURNED: msg('تم الإرجاع'), CANCELLED: msg('تم الإلغاء'), DISPUTED: msg('قيد حل نزاع') };
const actions: Record<string, string> = { ACCEPTED: msg('قبول الطلب'), PREPARING: msg('قبول الطلب'), READY: msg('جاهز للاستلام') };
function MerchantOrders({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, date } = useI18n(), asking = useAsk();
  const [branch, setBranch] = useState(''), [away, setAway] = useState<VendorOrder[]>([]);
  const { busy, error, run: baseRun } = usePortalTask(expired);
  const [custody, setCustody] = useState(false), [filter, setFilter] = useState<Filter>('ACTIVE');
  const [parentReadRevision,setParentReadRevision] = useState(0);
  const [orders, setOrders] = useState<VendorOrder[]>([]), [cursor, setCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState<Record<string, { customer: number; rider: number }>>({});
  const run = useCallback((action:()=>Promise<void>)=>baseRun(async()=>{try{await action();}catch(e){setOrders([]);setCursor(null);setCustody(false);throw e;}}),[baseRun]);
  const refresh = useCallback(async () => { let enabled=false;try{enabled=merchantCustodyCapabilities(await session.request('custody-capabilities')).historyEnabled;}catch(e){if(!(e instanceof ApiError)||![404,503].includes(e.status))throw e;} if (filter === 'ACTIVE' || filter === 'SCHEDULED') {
      // Every waiting order, however many newer ones have already finished.
      const pages = await Promise.all(open.map(status => session.request<Page>(`vendor-orders?limit=100&status=${status}`)));
      setOrders(pages.flatMap(page => page.items).sort((a, b) => a.createdAt < b.createdAt ? -1 : 1)); setCursor(null);
      // What the Rider took a moment ago, so the shop can say that something is wrong.
      setAway((await session.request<Page>('vendor-orders?limit=20&status=PICKED_UP')).items.filter(order => !order.isSandbox));
    } else { const page = await session.request<Page>('vendor-orders?limit=20'); setOrders(page.items); setCursor(page.pageInfo.nextCursor); }
    // New messages on each order; chat may be off (503), which shows no counts.
    try { setUnread(unreadByShopOrder(await session.request('chats'))); } catch (e) { if (!(e instanceof ApiError) || ![404, 503].includes(e.status)) throw e; setUnread({}); }
    setCustody(enabled);setParentReadRevision(value=>value+1); }, [session, filter]);
  useEffect(() => { void run(refresh); const timer = setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.merchant-orders details[open]:focus-within, .merchant-chat:focus-within')) void run(refresh); }, 30000); return () => clearInterval(timer); }, [run, refresh]);
  // Scheduled orders (F10.7) arrive at once; the shop prepares them for their slot.
  const shown = orders.filter(order => !branch || order.branchId === branch).filter(order => filter === 'SCHEDULED' ? !!order.scheduledFor && toAnswer.includes(order.status) : filter === 'ACTIVE' ? open.includes(order.status) : filter === 'ALL' || !toAnswer.includes(order.status));
  const inColumn = (key: string) => shown.filter(order => (columns.find(column => column.key === key)!.statuses as readonly string[]).includes(order.status));
  const gone = away.filter(order => !branch || order.branchId === branch), manyBranches = new Set([...orders, ...away].map(order => order.branchId)).size > 1;
  const send = (order: VendorOrder, status: string, reason: string, extra: object = {}) => void run(async () => { await session.request(`vendor-orders/${encodeURIComponent(order.id)}/status`, { method: 'PATCH', key: crypto.randomUUID(), body: { status, expectedVersion: order.version, reason, ...extra } }); await refresh(); });
  const heading = (order: VendorOrder) => <div className="map-heading"><div><h3>{t('طلب {code}', { code: order.orderCode })}</h3><p>{date(order.createdAt, { hour: 'numeric', minute: '2-digit' })}{manyBranches && <> • {order.branchLabel}</>}</p></div><div className="badge-row">{isPickup(order) && <Badge tone="warning">{t('استلام من المحل')}</Badge>}{order.scheduledFor && <Badge tone="info">{t(scheduledBadge(order.scheduledFor))}</Badge>}<Badge tone={tones[order.status]}>{labels[order.status] ? t(labels[order.status]) : t('الحالة محتاجة تحديث')}</Badge></div></div>;
  const card = (order: VendorOrder) => {
    // «استلام من المحل»: accepted with a ready time; ready goods wait for the customer and end at the shop (PickupDesk).
    const pickup = isPickup(order), choosing = pickup && order.status === 'PENDING' && !order.cancellationRequested;
    const step = order.cancellationRequested || choosing ? undefined : next(order), news = (unread[order.id]?.customer ?? 0) + (unread[order.id]?.rider ?? 0);
    const chat = !['CANCELLED', 'RETURNED'].includes(order.status), refuse = !order.isSandbox && [...toAnswer, ...(pickup ? [] : ['READY'])].includes(order.status) && !order.cancellationRequested, change = toAnswer.includes(order.status) && !order.cancellationRequested;
    return <article className="stops-card order-card" key={order.id}>{heading(order)}
      {order.scheduledFor && order.status === 'PENDING' && clockWaiting(order) && <p className="small-note">{t('ده طلب مجدول. تقدر تقبله من دلوقتي، ووقت الرد المطلوب منك بيبدأ {at}.', { at: slotText(order.dispatchAt) })}</p>}
      {order.cancellationRequested && <p className="portal-error">{order.isSandbox ? t('العميل طلب إلغاء الطلب بالكامل، فالتجهيز متوقف لحد ما الإدارة تراجعه. ده مش تأكيد استرداد فلوس.') : t('الطلب ده بيتلغى. وقّف التجهيز.')}</p>}
      <ul>{orderLines(order.items).map(line => <li key={line.id} className={line.gone ? 'line-removed' : undefined}><span>{line.replaces !== null && <Badge tone="info">{line.replaces ? t('بديل «{name}»', { name: line.replaces }) : t('بديل')}</Badge>} {line.gone ? <del>{line.name}{line.options && ` (${line.options})`} × {line.qty}</del> : <>{line.name}{line.options && <small> ({line.options})</small>} <strong>× {line.remaining}</strong>{line.removedQty > 0 && <> <del aria-label={t('اتشال {count}', { count: line.removedQty })}>× {line.qty}</del></>}</>}{line.gone && <> • {t('اتشال')}</>}</span><bdi>{money(line.lineTotalPiasters)}</bdi></li>)}</ul>
      <p className="case-total"><span>{t('إجمالي منتجات الفرع')}</span><bdi>{money(order.itemTotalPiasters)}</bdi></p>
      {pickup && pickupLine(order) && <p className="small-note">{t(pickupLine(order))}</p>}
      {choosing && <div className="actions" role="group" aria-label={t('هيبقى جاهز بعد كام دقيقة؟')}>{pickupReadyMinutes.map(minutes => <button key={minutes} className="primary" disabled={busy || !!error} onClick={() => send(order, next(order), 'Merchant accepted a pickup order from authorized portal', { readyInMinutes: minutes })}>{t('جاهز بعد {minutes} دقيقة', { minutes })}</button>)}</div>}
      {pickup && !order.isSandbox && <PickupDesk session={session} vendorOrderId={order.id} revision={['CANCELLED', 'RETURNED', 'DELIVERED'].includes(order.status) ? 0 : parentReadRevision} expired={expired} changed={refresh} />}
      {!pickup && !order.isSandbox && <LiveCash session={session} vendorOrderId={order.id} revision={['CANCELLED', 'RETURNED', 'DELIVERED'].includes(order.status) ? 0 : parentReadRevision} expired={expired} changed={refresh} />}
      {step && <button className="primary order-step" disabled={busy || !!error} onClick={() => send(order, step, 'Merchant preparation from authorized portal')}>{t(actions[step])}</button>}
      {(chat || refuse || change) && <details className="order-more"><summary aria-label={t('خيارات طلب {code}', { code: order.orderCode })}><span aria-hidden="true">⋯</span>{news > 0 && <span className="count-pill" aria-label={t('{total} رسايل جديدة', { total: news })}>{news}</span>}</summary><div className="order-tools">
        <div className="order-actions">{chat && <MerchantChat session={session} id={order.id} expired={expired} unread={unread[order.id]} />}
          {refuse && <button disabled={busy || !!error} onClick={() => asking.open({ id: order.id, field: 'note', danger: true, label: t('ليه مش هتقدر تجهّز الطلب ده؟ البضاعة هترجع للمخزون.'), submit: t('مش هقدر أجهّزه'), send: reason => send(order, 'CANCELLED', reason) })}>{t('مش هقدر أجهّزه')}</button>}</div>
        <AskForm asking={asking} id={order.id} busy={busy} />
        {change && <details><summary>{t('منتج ناقص أو محتاج بديل')}</summary><Substitutions session={session} vendorOrderId={order.id} expired={expired} changed={refresh} /></details>}</div></details>}
      {order.isSandbox && <details open={order.status === 'READY'}><summary>{t('الفلوس وتسليم المندوب')}</summary><div className="order-tools">{custody && <MerchantCustody session={session} vendorOrderId={order.id} orderVersion={order.version} parentReadRevision={parentReadRevision} cancellationRequested={order.cancellationRequested} expired={expired} />}<FundingClaims session={session} expired={expired} vendorOrderId={order.id} /><BeneficiaryReceipts session={session} expired={expired} vendorOrderId={order.id} /></div></details>}
    </article>;
  };
  return <><PageHead title={t('طلبات فروعك')} actions={<><Opening session={session} expired={expired} branch={branch} onBranch={setBranch} /><button disabled={busy} onClick={() => void run(refresh)}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button></>} />
    <Notifications session={session} expired={expired} brief />
    <div className="filter-row"><Segments<Filter> label={t('عرض الطلبات')} value={filter} disabled={busy} onChange={value => { setOrders([]); setAway([]); setCursor(null); setFilter(value); }} options={[{ value: 'ACTIVE', label: filter === 'ACTIVE' ? t('شغالة دلوقتي ({count})', { count: shown.length }) : t('شغالة دلوقتي') }, { value: 'SCHEDULED', label: t('مجدولة') }, { value: 'REST', label: t('جاهزة أو خلصت') }, { value: 'ALL', label: t('كل المعروض') }]} /></div>
    <div className="status-area"><p className="visually-hidden" role="status">{busy ? t('جاري التحديث…') : ''}</p>{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{t(error)}</p>}</div>
    {busy && !orders.length && <Skeleton />}
    {!busy && !error && !shown.length && <Empty title={filter === 'ACTIVE' ? t('مفيش طلبات شغالة دلوقتي') : filter === 'SCHEDULED' ? t('مفيش طلبات مجدولة محتاجة تجهيز') : t('مفيش طلبات في القسم ده')}>{filter === 'ACTIVE' ? t('الصفحة بتتحدث لوحدها كل نص دقيقة.') : undefined}</Empty>}
    {filter === 'ACTIVE' ? !!shown.length && <>
        <div className="merchant-orders board">{columns.map(column => { const rows = inColumn(column.key); return <section key={column.key} className="board-column" data-tone={column.tone} data-empty={!rows.length || undefined} aria-labelledby={`board-${column.key}`}>
          <h3 id={`board-${column.key}`}><Icon name={column.icon} />{t(column.label)}<span className="board-count">{rows.length}</span></h3>
          <div className="board-list">{rows.map(card)}{!rows.length && <p className="board-empty">{t('مفيش طلبات هنا')}</p>}</div></section>; })}</div></>
      : <section className="merchant-orders" aria-label={t('الطلبات')}>{shown.map(card)}</section>}
    {cursor && <button disabled={busy} onClick={() => void run(async () => { const page = await session.request<Page>(`vendor-orders?limit=20&cursor=${encodeURIComponent(cursor)}`); setOrders(rows => [...rows, ...page.items]); setCursor(page.pageInfo.nextCursor); })}>{t('طلبات أقدم')}</button>}
    {filter === 'ACTIVE' && !!gone.length && <section className="screen-part" aria-labelledby="with-rider"><h2 id="with-rider">{t('خرج مع المندوب')}</h2>
      <div className="merchant-orders">{gone.map(order => <article className="stops-card order-card" key={order.id}>{heading(order)}<LiveCash session={session} vendorOrderId={order.id} revision={parentReadRevision} expired={expired} changed={refresh} /></article>)}</div></section>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('بوابة المحلات')} roles={['MERCHANT']}>{(session, expired) => <MerchantOrders session={session} expired={expired} />}</SessionGate>; }
