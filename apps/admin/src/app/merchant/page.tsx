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
import Hours from './hours';
import Opening from './opening';
import LiveCash from './live-cash';
import Substitutions from './substitutions';
import { orderLines } from '../substitutions.mjs';
import { unreadByShopOrder } from '../chat.mjs';
import Notifications from '../notifications';
import MerchantSummary from './summary';
import { ApiError, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
import { useSharedSession } from '../session-provider';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import Today, { type Counts } from './today';
import type { Tone } from '../recovery.mjs';
import { clockWaiting, scheduledBadge, slotText } from '../scheduled.mjs';
type VendorOrder = { createdAt: string; scheduledFor?: string | null; dispatchAt?: string | null; id: string; orderCode: string; branchLabel: string; status: string; version: number; isSandbox: boolean; cancellationRequested: boolean; itemTotalPiasters: number; items: { id: string; productNameSnapshot: string; qty: number; removedQty?: number; unitPricePiasters: number; totalPiasters: number; replacesItemId?: string | null }[] };
type Page = { items: VendorOrder[]; pageInfo: { nextCursor: string | null } };
const next: Record<string, string> = { PENDING: 'ACCEPTED', ACCEPTED: 'PREPARING', PREPARING: 'READY' };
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
const actions: Record<string, string> = { ACCEPTED: msg('قبول الطلب'), PREPARING: msg('بدء التجهيز'), READY: msg('جاهز للاستلام') };
function MerchantOrders({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, date } = useI18n(), { actor } = useSharedSession();
  const [counts, setCounts] = useState<Counts | null>(null), [asked, setAsked] = useState(0);
  const { busy, error, run: baseRun } = usePortalTask(expired);
  const [custody, setCustody] = useState(false), [filter, setFilter] = useState<Filter>('ACTIVE'), [lane, setLane] = useState('');
  const [parentReadRevision,setParentReadRevision] = useState(0);
  const [orders, setOrders] = useState<VendorOrder[]>([]), [cursor, setCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState<Record<string, { customer: number; rider: number }>>({});
  const run = useCallback((action:()=>Promise<void>)=>baseRun(async()=>{try{await action();}catch(e){setOrders([]);setCursor(null);setCustody(false);throw e;}}),[baseRun]);
  const refresh = useCallback(async () => { let enabled=false;try{enabled=merchantCustodyCapabilities(await session.request('custody-capabilities')).historyEnabled;}catch(e){if(!(e instanceof ApiError)||![404,503].includes(e.status))throw e;} if (filter === 'ACTIVE' || filter === 'SCHEDULED') {
      // Every waiting order, however many newer ones have already finished.
      const pages = await Promise.all(open.map(status => session.request<Page>(`vendor-orders?limit=100&status=${status}`)));
      setOrders(pages.flatMap(page => page.items).sort((a, b) => a.createdAt < b.createdAt ? -1 : 1)); setCursor(null);
      const of = (statuses: readonly string[]) => ({ count: pages.reduce((sum, page, i) => sum + (statuses.includes(open[i]) ? page.items.length : 0), 0), more: pages.some((page, i) => statuses.includes(open[i]) && page.pageInfo.nextCursor !== null) });
      setCounts({ fresh: of(columns[0].statuses), work: of(columns[1].statuses), ready: of(columns[2].statuses) });
    } else { const page = await session.request<Page>('vendor-orders?limit=20'); setOrders(page.items); setCursor(page.pageInfo.nextCursor); }
    // New messages on each order; chat may be off (503), which shows no counts.
    try { setUnread(unreadByShopOrder(await session.request('chats'))); } catch (e) { if (!(e instanceof ApiError) || ![404, 503].includes(e.status)) throw e; setUnread({}); }
    setCustody(enabled);setParentReadRevision(value=>value+1); }, [session, filter]);
  useEffect(() => { void run(refresh); const timer = setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.merchant-orders details[open]:focus-within, .merchant-chat:focus-within')) void run(refresh); }, 30000); return () => clearInterval(timer); }, [run, refresh]);
  // Scheduled orders (F10.7) arrive at once; the shop prepares them for their slot.
  const shown = orders.filter(order => filter === 'SCHEDULED' ? !!order.scheduledFor && Object.hasOwn(next, order.status) : filter === 'ACTIVE' ? open.includes(order.status) : filter === 'ALL' || !Object.hasOwn(next, order.status));
  // A phone shows one column of the board at a time: the chosen one, else the first with something in it.
  const inColumn = (key: string) => shown.filter(order => (columns.find(column => column.key === key)!.statuses as readonly string[]).includes(order.status));
  const openLane = lane || (columns.find(column => inColumn(column.key).length)?.key ?? 'NEW');
  const card = (order: VendorOrder) => <article className="stops-card order-card" key={order.id}>
      <div className="map-heading"><div><h3>{t('طلب {code}', { code: order.orderCode })}</h3><p>{order.branchLabel}</p></div><div className="badge-row">{order.scheduledFor && <Badge tone="info">{t(scheduledBadge(order.scheduledFor))}</Badge>}<Badge tone={tones[order.status]}>{labels[order.status] ? t(labels[order.status]) : t('الحالة محتاجة تحديث')}</Badge></div></div>
      {order.scheduledFor && order.status === 'PENDING' && clockWaiting(order) && <p className="small-note">{t('ده طلب مجدول. تقدر تقبله من دلوقتي، ووقت الرد المطلوب منك بيبدأ {at}.', { at: slotText(order.dispatchAt) })}</p>}
      {order.cancellationRequested && <p className="portal-error">{order.isSandbox ? t('العميل طلب إلغاء الطلب بالكامل، فالتجهيز متوقف لحد ما الإدارة تراجعه. ده مش تأكيد استرداد فلوس.') : t('الطلب ده بيتلغى. وقّف التجهيز.')}</p>}
      <ul>{orderLines(order.items).map(line => <li key={line.id} className={line.gone ? 'line-removed' : undefined}><span>{line.replaces !== null && <Badge tone="info">{line.replaces ? t('بديل «{name}»', { name: line.replaces }) : t('بديل')}</Badge>} {line.gone ? <del>{line.name}{line.options && ` (${line.options})`} × {line.qty}</del> : <>{line.name}{line.options && <small> ({line.options})</small>} <strong>× {line.remaining}</strong>{line.removedQty > 0 && <> <del aria-label={t('اتشال {count}', { count: line.removedQty })}>× {line.qty}</del></>}</>}{line.gone && <> • {t('اتشال')}</>}</span><bdi>{money(line.lineTotalPiasters)}</bdi></li>)}</ul>
      <p className="case-total"><span>{t('إجمالي منتجات الفرع')}</span><bdi>{money(order.itemTotalPiasters)}</bdi></p>
      {!order.isSandbox && <LiveCash session={session} vendorOrderId={order.id} revision={['CANCELLED', 'RETURNED', 'DELIVERED'].includes(order.status) ? 0 : parentReadRevision} expired={expired} changed={refresh} />}
      <div className="order-actions">
        {next[order.status] && !order.cancellationRequested && <button className="primary" disabled={busy || !!error} onClick={() => void run(async () => { await session.request(`vendor-orders/${encodeURIComponent(order.id)}/status`, { method: 'PATCH', key: crypto.randomUUID(), body: { status: next[order.status], expectedVersion: order.version, reason: 'Merchant preparation from authorized portal' } }); await refresh(); })}>{t(actions[next[order.status]])}</button>}
        {!['CANCELLED', 'RETURNED'].includes(order.status) && <MerchantChat session={session} id={order.id} expired={expired} unread={unread[order.id]} />}
        {!order.isSandbox && ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].includes(order.status) && !order.cancellationRequested && <button disabled={busy || !!error} onClick={() => { const reason = window.prompt(t('ليه مش هتقدر تجهّز الطلب ده؟ البضاعة هترجع للمخزون.')); if (reason) void run(async () => { await session.request(`vendor-orders/${encodeURIComponent(order.id)}/status`, { method: 'PATCH', key: crypto.randomUUID(), body: { status: 'CANCELLED', expectedVersion: order.version, reason } }); await refresh(); }); }}>{t('مش هقدر أجهّزه')}</button>}
      </div>
      {['PENDING', 'ACCEPTED', 'PREPARING'].includes(order.status) && !order.cancellationRequested && <details open={false}><summary>{t('منتج ناقص أو محتاج بديل')}</summary><Substitutions session={session} vendorOrderId={order.id} expired={expired} changed={refresh} /></details>}
      {order.isSandbox && <details open={order.status === 'READY'}><summary>{t('الفلوس وتسليم المندوب')}</summary><div className="order-tools">{custody && <MerchantCustody session={session} vendorOrderId={order.id} orderVersion={order.version} parentReadRevision={parentReadRevision} cancellationRequested={order.cancellationRequested} expired={expired} />}<FundingClaims session={session} expired={expired} vendorOrderId={order.id} /><BeneficiaryReceipts session={session} expired={expired} vendorOrderId={order.id} /></div></details>}
    </article>;
  return <><PageHead greeting={t('أهلاً {name} • {day}', { name: actor?.displayName ?? '', day: date(Date.now(), { dateStyle: 'full' }) })} title={t('طلبات فروعك')} actions={<button disabled={busy} onClick={() => { setAsked(value => value + 1); void run(refresh); }}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('كل فرع بيشوف طلباته بس. لو العميل لغى الطلب بالكامل، التجهيز بيقف لوحده.')}</PageHead>
    <Today session={session} expired={expired} counts={counts} asked={asked} />
    <div className="filter-row"><Segments<Filter> label={t('عرض الطلبات')} value={filter} disabled={busy} onChange={value => { setOrders([]); setCursor(null); setFilter(value); }} options={[{ value: 'ACTIVE', label: filter === 'ACTIVE' ? t('شغالة دلوقتي ({count})', { count: orders.length }) : t('شغالة دلوقتي') }, { value: 'SCHEDULED', label: t('مجدولة') }, { value: 'REST', label: t('جاهزة أو خلصت') }, { value: 'ALL', label: t('كل المعروض') }]} /></div>
    <div className="status-area"><p className="visually-hidden" role="status">{busy ? t('جاري التحديث…') : ''}</p>{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{t(error)}</p>}</div>
    {busy && !orders.length && <Skeleton />}
    {!busy && !error && !shown.length && <Empty title={filter === 'ACTIVE' ? t('مفيش طلبات شغالة دلوقتي') : filter === 'SCHEDULED' ? t('مفيش طلبات مجدولة محتاجة تجهيز') : t('مفيش طلبات في القسم ده')}>{filter === 'ACTIVE' ? t('الصفحة بتتحدث لوحدها كل نص دقيقة.') : undefined}</Empty>}
    {filter === 'ACTIVE' ? !!shown.length && <>
        <div className="board-tabs" role="group" aria-label={t('مراحل الطلبات')}>{columns.map(column => <button key={column.key} data-tone={column.tone} aria-pressed={openLane === column.key} onClick={() => setLane(column.key)}><span>{t(column.label)}</span><strong>{inColumn(column.key).length}</strong></button>)}</div>
        <div className="merchant-orders board">{columns.map(column => { const rows = inColumn(column.key); return <section key={column.key} className="board-column" data-tone={column.tone} data-open={openLane === column.key || undefined} aria-labelledby={`board-${column.key}`}>
          <h3 id={`board-${column.key}`}><Icon name={column.icon} />{t(column.label)}<span className="board-count">{rows.length}</span></h3>
          <div className="board-list">{rows.map(card)}{!rows.length && <p className="board-empty">{t('مفيش طلبات هنا')}</p>}</div></section>; })}</div></>
      : <section className="merchant-orders" aria-label={t('الطلبات')}>{shown.map(card)}</section>}
    {cursor && <button disabled={busy} onClick={() => void run(async () => { const page = await session.request<Page>(`vendor-orders?limit=20&cursor=${encodeURIComponent(cursor)}`); setOrders(rows => [...rows, ...page.items]); setCursor(page.pageInfo.nextCursor); })}>{t('طلبات أقدم')}</button>}
    <section className="screen-part" aria-labelledby="shop-settings"><h2 id="shop-settings">{t('مواعيد الفرع واستقبال الطلبات')}</h2>
      <div className="shop-tools"><Opening session={session} expired={expired} /><Hours session={session} expired={expired} /></div></section>
    <MerchantSummary session={session} expired={expired}><Notifications session={session} expired={expired} /></MerchantSummary></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('بوابة المحلات')} roles={['MERCHANT']}>{(session, expired) => <MerchantOrders session={session} expired={expired} />}</SessionGate>; }
