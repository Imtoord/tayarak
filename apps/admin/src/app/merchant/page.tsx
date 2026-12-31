'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { OrderedInvoice } from '../invoice-view';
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
import { Badge, Empty, Icon, Rating, Segments, Skeleton, TopBar, useNavCount } from '../ui';
import { ageText, answerText, boardColumns, columnOf, isLate, readyText } from '../board.mjs';
import type { Tone } from '../recovery.mjs';
import { clockWaiting, scheduledBadge, slotText } from '../scheduled.mjs';
type VendorOrder = { answerBy?: string | null; rider?: { name: string; rating?: { average: number | null; count: number } | null } | null; fulfilment?: string; expectedReadyAt?: string | null; branchId: string; createdAt: string; scheduledFor?: string | null; dispatchAt?: string | null; id: string; orderCode: string; branchLabel: string; status: string; version: number; isSandbox: boolean; cancellationRequested: boolean; itemTotalPiasters: number; items: { id: string; productNameSnapshot: string; qty: number; removedQty?: number; unitPricePiasters: number; totalPiasters: number; replacesItemId?: string | null; pharmacyInvoice?: { id: string; number: string } | null }[] };
type Page = { items: VendorOrder[]; pageInfo: { nextCursor: string | null } };
/** Two taps: take the order, which starts preparing it, then ready. A scheduled order taken early is only accepted. */
const next = (order: VendorOrder) => ({ PENDING: clockWaiting(order) ? 'ACCEPTED' : 'PREPARING', ACCEPTED: 'READY', PREPARING: 'READY' } as Record<string, string>)[order.status];
const toAnswer = ['PENDING', 'ACCEPTED', 'PREPARING'];
const tones: Record<string, Tone> = { PENDING: 'danger', ACCEPTED: 'warning', PREPARING: 'warning', READY: 'info', PICKED_UP: 'success', DELIVERED: 'success', RETURN_REQUESTED: 'warning', DISPUTED: 'danger' };
/** The shop's board (design v5): what to answer, what to prepare, and what is ready or already with the Rider. */
const columns = [
  { key: 'NEW', label: msg('جديد'), tab: msg('جديد') },
  { key: 'WORK', label: msg('بيتجهز'), tab: msg('بيتجهز') },
  { key: 'READY', label: msg('جاهز ومع المندوب'), tab: msg('مع المندوب') },
] as const;
const open = boardColumns.flatMap(column => column.statuses).filter(status => status !== 'PICKED_UP');
type Filter = 'ACTIVE' | 'SCHEDULED' | 'REST' | 'ALL';
type Column = typeof columns[number]['key'];
const labels: Record<string, string> = { DELIVERED: msg('اتسلم للعميل'), PENDING: msg('طلب جديد'), ACCEPTED: msg('تم قبول الطلب'), PREPARING: msg('جاري التجهيز'), READY: msg('جاهز للاستلام'), PICKED_UP: msg('تم الاستلام'), RETURN_REQUESTED: msg('طلب إرجاع'), RETURNED: msg('تم الإرجاع'), CANCELLED: msg('تم الإلغاء'), DISPUTED: msg('قيد حل نزاع') };
const actions: Record<string, string> = { ACCEPTED: msg('اقبل الطلب'), PREPARING: msg('اقبل الطلب'), READY: msg('الطلب جاهز') };
/** What a pharmacist says before a closed bag leaves. */
const bagChecks = [msg('راجعت الأدوية على الروشتة'), msg('الكيس مقفول وعليه رقم الفاتورة')];
function MerchantOrders({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, date } = useI18n(), asking = useAsk();
  const [branch, setBranch] = useState(''), [away, setAway] = useState<VendorOrder[]>([]);
  const { busy, error, run: baseRun } = usePortalTask(expired);
  const [custody, setCustody] = useState(false), [filter, setFilter] = useState<Filter>('ACTIVE');
  const [parentReadRevision,setParentReadRevision] = useState(0), [refusal, setRefusal] = useState('');
  const [orders, setOrders] = useState<VendorOrder[]>([]), [cursor, setCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState<Record<string, { customer: number; rider: number }>>({});
  // A phone shows one column at a time; the ready time a shop picks for a pickup order before it accepts.
  const [checked, setChecked] = useState<Record<string, string[]>>({});
  const [tab, setTab] = useState<Column>('NEW'), [readyIn, setReadyIn] = useState<Record<string, number>>({}), [now, setNow] = useState(() => Date.now());
  const run = useCallback((action:()=>Promise<void>)=>baseRun(async()=>{try{await action();}catch(e){setOrders([]);setAway([]);setCursor(null);setCustody(false);throw e;}}),[baseRun]);
  const refresh = useCallback(async () => { setRefusal(''); let enabled=false;try{enabled=merchantCustodyCapabilities(await session.request('custody-capabilities')).historyEnabled;}catch(e){if(!(e instanceof ApiError)||![404,503].includes(e.status))throw e;} if (filter === 'ACTIVE' || filter === 'SCHEDULED') {
      // Every waiting order, however many newer ones have already finished.
      const pages = await Promise.all(open.map(status => session.request<Page>(`vendor-orders?limit=100&status=${status}`)));
      setOrders(pages.flatMap(page => page.items).sort((a, b) => a.createdAt < b.createdAt ? -1 : 1)); setCursor(null);
      // What the Rider took a moment ago, so the shop can say that something is wrong.
      setAway((await session.request<Page>('vendor-orders?limit=20&status=PICKED_UP')).items.filter(order => !order.isSandbox));
    } else { const page = await session.request<Page>('vendor-orders?limit=20'); setOrders(page.items); setCursor(page.pageInfo.nextCursor); }
    // New messages on each order; chat may be off (503), which shows no counts.
    try { setUnread(unreadByShopOrder(await session.request('chats'))); } catch (e) { if (!(e instanceof ApiError) || ![404, 503].includes(e.status)) throw e; setUnread({}); }
    setCustody(enabled);setParentReadRevision(value=>value+1); setNow(Date.now()); }, [session, filter]);
  useEffect(() => { void run(refresh); const timer = setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.merchant-orders details[open]:focus-within, .merchant-chat:focus-within')) void run(refresh); }, 30000); return () => clearInterval(timer); }, [run, refresh]);
  // The ages on the cards ("من 3 دقايق") move on between refreshes.
  // A reply clock (answerBy) counts every second; otherwise the ages move on every 20 seconds.
  const clocked = orders.some(order => order.status === 'PENDING' && order.answerBy);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), clocked ? 1000 : 20000); return () => clearInterval(timer); }, [clocked]);
  // Scheduled orders (F10.7) arrive at once; the shop prepares them for their slot.
  const shown = orders.filter(order => !branch || order.branchId === branch).filter(order => filter === 'SCHEDULED' ? !!order.scheduledFor && toAnswer.includes(order.status) : filter === 'ACTIVE' ? open.includes(order.status) : filter === 'ALL' || !toAnswer.includes(order.status));
  const gone = away.filter(order => !branch || order.branchId === branch), manyBranches = new Set([...orders, ...away].map(order => order.branchId)).size > 1;
  const inColumn = (key: Column) => key === 'READY' ? [...shown.filter(order => columnOf(order.status) === key), ...gone] : shown.filter(order => columnOf(order.status) === key);
  const fresh = filter === 'ACTIVE' ? inColumn('NEW').length : null;
  useNavCount('/merchant', fresh);
  // A refused step is the answer about one order. The board is read again, so the others stay and can be answered, with the reason above them.
  const send = (order: VendorOrder, status: string, reason: string, extra: object = {}) => void run(async () => {
    let refused = '';
    try { await session.request(`vendor-orders/${encodeURIComponent(order.id)}/status`, { method: 'PATCH', key: crypto.randomUUID(), body: { status, expectedVersion: order.version, reason, ...extra } }); }
    catch (e) { if (!(e instanceof ApiError) || ![400, 404, 409, 429, 503].includes(e.status)) throw e; refused = e.message; }
    await refresh(); setRefusal(refused);
  });
  /** Code, how long ago (or against the promised time), and the total, on one line. */
  const top = (order: VendorOrder) => {
    const promise = ['ACCEPTED', 'PREPARING'].includes(order.status) ? readyText(order.expectedReadyAt, now) : '';
    const when = order.status === 'PICKED_UP' ? t('خرج مع المندوب') : order.status === 'READY' ? t('جاهز') : promise ? t(promise) : t(ageText(order.createdAt, now));
    return <header className="order-top"><h3><span className="visually-hidden">{t('طلب {code}', { code: '' })}</span><bdi dir="ltr">{order.orderCode}</bdi></h3>
      <span className="order-when" data-late={promise && isLate(order.expectedReadyAt, now) || undefined} title={date(order.createdAt, { hour: 'numeric', minute: '2-digit' })}>{when}</span>
      <strong className="order-total"><span className="visually-hidden">{t('إجمالي منتجات الفرع')}: </span><bdi>{money(order.itemTotalPiasters)}</bdi></strong></header>;
  };
  const tags = (order: VendorOrder, column: Column | null) => {
    const list = [order.items.some(item => item.pharmacyInvoice) && <Badge key="invoice" tone="info">{t('روشتة')}</Badge>, manyBranches && <Badge key="branch">{order.branchLabel}</Badge>, isPickup(order) && <Badge key="pickup" tone="warning">{t('استلام من المحل')}</Badge>, order.scheduledFor && <Badge key="slot" tone="info">{t(scheduledBadge(order.scheduledFor))}</Badge>,
      order.status === 'PICKED_UP' && <Badge key="rider" tone="success">{t('المندوب استلم الطلب')}</Badge>, !column && <Badge key="state" tone={tones[order.status]}>{labels[order.status] ? t(labels[order.status]) : t('الحالة محتاجة تحديث')}</Badge>].filter(Boolean);
    return list.length ? <div className="badge-row">{list}</div> : null;
  };
  /** The Rider carrying the order, by name and rating (the service gives no phone number to the shop). */
  const riderRow = (order: VendorOrder) => order.rider ? <p className="rider-strip carrier"><Icon name="rider" /><span><strong>{order.rider.name}</strong> <Rating value={order.rider.rating} /></span></p> : null;
  const clock = (order: VendorOrder) => { const answer = order.status === 'PENDING' ? answerText(order.answerBy, now) : null; return answer ? <p className="answer-clock" data-late={answer.late || undefined} role="timer" aria-live="off"><Icon name="timer" />{t(answer.text)}</p> : null; };
  const card = (order: VendorOrder) => {
    const column = filter === 'ACTIVE' ? columnOf(order.status) : null;
    if (order.status === 'PICKED_UP') return <article className="order-card" key={order.id} data-column="READY">{top(order)}{tags(order, column)}{riderRow(order)}<LiveCash session={session} vendorOrderId={order.id} revision={parentReadRevision} expired={expired} changed={refresh} /></article>;
    // «استلام من المحل»: accepted with a ready time; ready goods wait for the customer and end at the shop (PickupDesk).
    const pickup = isPickup(order), choosing = pickup && order.status === 'PENDING' && !order.cancellationRequested;
    const step = order.cancellationRequested ? undefined : next(order), news = (unread[order.id]?.customer ?? 0) + (unread[order.id]?.rider ?? 0);
    const chat = !['CANCELLED', 'RETURNED'].includes(order.status), refuse = !order.isSandbox && [...toAnswer, ...(pickup ? [] : ['READY'])].includes(order.status) && !order.cancellationRequested, change = toAnswer.includes(order.status) && !order.cancellationRequested && order.items.some(item => !item.pharmacyInvoice);
    // A new order says no at once, beside «اقبل الطلب»; later the same step waits in «⋯».
    const refuseNow = refuse && order.status === 'PENDING', ask = () => asking.open({ id: order.id, field: 'note', danger: true, label: t('ليه مش هتقدر تجهّز الطلب ده؟ البضاعة هترجع للمخزون.'), submit: t('مش هقدر أجهّزه'), send: reason => send(order, 'CANCELLED', reason) });
    const chosen = readyIn[order.id], lines = orderLines(order.items), invoices = lines.filter(line => line.invoice), goods = lines.filter(line => !line.invoice);
    // A prescription leaves only after both checks (docs/production/PHARMACY_INVOICES.md); they are the pharmacist's own, so nothing is stored.
    const toCheck = step === 'READY' && invoices.length > 0, done = checked[order.id] ?? [];
    return <article className="order-card" key={order.id} data-column={column ?? undefined} data-new={order.status === 'PENDING' && !order.cancellationRequested || undefined}>{top(order)}{tags(order, column)}
      {order.scheduledFor && order.status === 'PENDING' && clockWaiting(order) && <p className="small-note">{t('ده طلب مجدول. تقدر تقبله من دلوقتي، ووقت الرد المطلوب منك بيبدأ {at}.', { at: slotText(order.dispatchAt) })}</p>}
      {order.cancellationRequested && <p className="portal-error">{order.isSandbox ? t('العميل طلب إلغاء الطلب بالكامل، فالتجهيز متوقف لحد ما الإدارة تراجعه. ده مش تأكيد استرداد فلوس.') : t('الطلب ده بيتلغى. وقّف التجهيز.')}</p>}
      {invoices.map(line => <OrderedInvoice key={line.id} session={session} id={line.invoice!.id} number={line.invoice!.number} />)}
      {goods.length > 0 && <ul className="order-items">{goods.map(line => <li key={line.id} className={line.gone ? 'line-removed' : undefined}><span>{line.replaces !== null && <Badge tone="info">{line.replaces ? t('بديل «{name}»', { name: line.replaces }) : t('بديل')}</Badge>} {line.gone ? <del><b>{line.qty}×</b> {line.name}{line.options && ` (${line.options})`}</del> : <><b>{line.remaining}×</b> {line.name}{line.options && <small> — {line.options}</small>}{line.removedQty > 0 && <> <del aria-label={t('اتشال {count}', { count: line.removedQty })}>× {line.qty}</del></>}</>}{line.gone && <> • {t('اتشال')}</>}</span><bdi className="line-price">{money(line.lineTotalPiasters)}</bdi></li>)}</ul>}
      {clock(order)}{order.status === 'READY' && riderRow(order)}
      {pickup && pickupLine(order) && <p className="small-note">{t(pickupLine(order))}</p>}
      {choosing && <div className="ready-chips" role="group" aria-label={t('هيبقى جاهز بعد كام دقيقة؟')}><span>{t('يجهز في:')}</span>{pickupReadyMinutes.map(minutes => <button type="button" key={minutes} className="chip" aria-pressed={chosen === minutes} disabled={busy || !!error} onClick={() => setReadyIn(old => ({ ...old, [order.id]: minutes }))}>{t('{minutes} د', { minutes })}</button>)}</div>}
      {pickup && !order.isSandbox && <PickupDesk session={session} vendorOrderId={order.id} revision={['CANCELLED', 'RETURNED', 'DELIVERED'].includes(order.status) ? 0 : parentReadRevision} expired={expired} changed={refresh} />}
      {!pickup && !order.isSandbox && <LiveCash session={session} vendorOrderId={order.id} revision={['CANCELLED', 'RETURNED', 'DELIVERED'].includes(order.status) ? 0 : parentReadRevision} expired={expired} changed={refresh} />}
      {toCheck && <div className="bag-checks" role="group" aria-label={t('قبل ما تسلّم الكيس')}>{bagChecks.map(text => <label className="check" key={text}><input type="checkbox" checked={done.includes(text)} disabled={busy} onChange={event => { const on = event.target.checked; setChecked(old => ({ ...old, [order.id]: [...(old[order.id] ?? []).filter(one => one !== text), ...(on ? [text] : [])] })); }} />{t(text)}</label>)}</div>}
      {(step || refuseNow) && <div className="order-main">
        {step && order.status === 'PENDING' && <button className="primary order-step" disabled={busy || !!error || (choosing && !chosen)} onClick={() => choosing ? send(order, step, 'Merchant accepted a pickup order from authorized portal', { readyInMinutes: chosen }) : send(order, step, 'Merchant preparation from authorized portal')}>{t('اقبل الطلب')}</button>}
        {step && order.status !== 'PENDING' && <button className="outline order-step" disabled={busy || !!error || (toCheck && done.length < bagChecks.length)} onClick={() => send(order, step, 'Merchant preparation from authorized portal')}><Icon name="tick" />{t(actions[step])}</button>}
        {refuseNow && <button className="quiet" disabled={busy || !!error} aria-label={t('ارفض طلب {code}', { code: order.orderCode })} onClick={ask}>{t('ارفض')}</button>}</div>}
      {refuseNow && <AskForm asking={asking} id={order.id} busy={busy} />}
      {(chat || (refuse && !refuseNow) || change) && <details className="order-more"><summary aria-label={t('خيارات طلب {code}', { code: order.orderCode })}><span>{t('خيارات')}</span>{news > 0 && <span className="count-pill" aria-label={t('{total} رسايل جديدة', { total: news })}>{news}</span>}</summary><div className="order-tools">
        <div className="order-actions">{chat && <MerchantChat session={session} id={order.id} expired={expired} unread={unread[order.id]} />}
          {refuse && !refuseNow && <button disabled={busy || !!error} onClick={ask}>{t('مش هقدر أجهّزه')}</button>}</div>
        {!refuseNow && <AskForm asking={asking} id={order.id} busy={busy} />}
        {change && <details><summary>{t('منتج ناقص أو محتاج بديل')}</summary><Substitutions session={session} vendorOrderId={order.id} expired={expired} changed={refresh} /></details>}</div></details>}
      {order.isSandbox && <details open={order.status === 'READY'}><summary>{t('الفلوس وتسليم المندوب')}</summary><div className="order-tools">{custody && <MerchantCustody session={session} vendorOrderId={order.id} orderVersion={order.version} parentReadRevision={parentReadRevision} cancellationRequested={order.cancellationRequested} expired={expired} />}<FundingClaims session={session} expired={expired} vendorOrderId={order.id} /><BeneficiaryReceipts session={session} expired={expired} vendorOrderId={order.id} /></div></details>}
    </article>;
  };
  const counts = Object.fromEntries(columns.map(column => [column.key, inColumn(column.key).length])) as Record<Column, number>;
  return <><TopBar><Opening session={session} expired={expired} branch={branch} onBranch={setBranch} /><button className="icon-button" disabled={busy} aria-label={t('تحديث')} onClick={() => void run(refresh)}><Icon name="refresh" /></button></TopBar>
    <Notifications session={session} expired={expired} brief />
    <div className="filter-row"><Segments<Filter> label={t('عرض الطلبات')} value={filter} disabled={busy} onChange={value => { setOrders([]); setAway([]); setCursor(null); setFilter(value); }} options={[{ value: 'ACTIVE', label: t('شغالة') }, { value: 'SCHEDULED', label: t('مجدولة') }, { value: 'REST', label: t('جاهزة أو خلصت') }, { value: 'ALL', label: t('الكل') }]} /></div>
    <div className="status-area"><p className="visually-hidden" role="status">{busy ? t('جاري التحديث…') : ''}</p>{busy && <div className="progress" aria-hidden="true" />}{(error || refusal) && <p role="alert" className="portal-error">{t(error || refusal)}</p>}</div>
    {busy && !orders.length && <Skeleton />}
    {!busy && !error && !shown.length && !(filter === 'ACTIVE' && gone.length) && <Empty icon="orders" title={filter === 'ACTIVE' ? t('مفيش طلبات شغالة دلوقتي') : filter === 'SCHEDULED' ? t('مفيش طلبات مجدولة محتاجة تجهيز') : t('مفيش طلبات في القسم ده')}>{filter === 'ACTIVE' ? t('الصفحة بتتحدث لوحدها كل نص دقيقة.') : undefined}</Empty>}
    {filter === 'ACTIVE' ? (!!shown.length || !!gone.length) && <>
        <div className="board-tabs" role="group" aria-label={t('عمود الطلبات')}>{columns.map(column => <button type="button" key={column.key} aria-pressed={tab === column.key} onClick={() => setTab(column.key)}>{t(column.tab)} <span className="board-count" data-hot={column.key === 'NEW' && counts.NEW > 0 || undefined}>{counts[column.key]}</span></button>)}</div>
        <div className="merchant-orders board">{columns.map(column => { const rows = inColumn(column.key); return <section key={column.key} className="board-column" data-current={tab === column.key || undefined} aria-labelledby={`board-${column.key}`}>
          <h2 id={`board-${column.key}`}>{t(column.label)}<span className="board-count" data-hot={column.key === 'NEW' && rows.length > 0 || undefined}>{rows.length}</span></h2>
          <div className="board-list">{rows.map(card)}{!rows.length && <p className="board-empty">{t('مفيش طلبات هنا')}</p>}</div></section>; })}</div></>
      : <section className="merchant-orders" aria-label={t('الطلبات')}>{shown.map(card)}</section>}
    {cursor && <button disabled={busy} onClick={() => void run(async () => { const page = await session.request<Page>(`vendor-orders?limit=20&cursor=${encodeURIComponent(cursor)}`); setOrders(rows => [...rows, ...page.items]); setCursor(page.pageInfo.nextCursor); })}>{t('طلبات أقدم')}</button>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('طلبات النهارده')} roles={['MERCHANT']}>{(session, expired) => <MerchantOrders session={session} expired={expired} />}</SessionGate>; }
