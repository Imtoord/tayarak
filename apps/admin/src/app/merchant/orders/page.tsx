'use client';
import { msg } from '../../../l10n/text.mjs';
import { useI18n, useT } from '../../../l10n/provider';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import FundingClaims from '../../funding-claims';
import MerchantCustody from '../../merchant-custody-panel';
import { merchantCustodyCapabilities } from '../../merchant-custody.mjs';
import BeneficiaryReceipts from '../../beneficiary-receipts-panel';
import SessionGate from '../../session-gate';
import MerchantChat from '../chat';
import LiveCash from '../live-cash';
import Substitutions from '../substitutions';
import { orderLines } from '../../substitutions.mjs';
import { unreadByShopOrder } from '../../chat.mjs';
import { ApiError, WebSession } from '../../web-session.mjs';
import { usePortalTask } from '../../portal-task';
import { useSharedSession } from '../../session-provider';
import { Badge, Empty, Icon, Segments, Skeleton } from '../../ui';
import type { Tone } from '../../recovery.mjs';
import { clockWaiting, scheduledBadge, slotText } from '../../scheduled.mjs';
type VendorOrder = { masterStatus?: string; createdAt: string; scheduledFor?: string | null; dispatchAt?: string | null; id: string; orderCode: string; branchLabel: string; status: string; version: number; isSandbox: boolean; cancellationRequested: boolean; itemTotalPiasters: number; items: { id: string; productNameSnapshot: string; qty: number; removedQty?: number; unitPricePiasters: number; totalPiasters: number; replacesItemId?: string | null }[] };
type Page = { items: VendorOrder[]; pageInfo: { nextCursor: string | null } };
const next: Record<string, string> = { PENDING: 'ACCEPTED', ACCEPTED: 'PREPARING', PREPARING: 'READY' };
const tones: Record<string, Tone> = { PENDING: 'danger', ACCEPTED: 'warning', PREPARING: 'warning', READY: 'info', PICKED_UP: 'info', DELIVERED: 'success', RETURN_REQUESTED: 'warning', DISPUTED: 'danger' };
const labels: Record<string, string> = { DELIVERED: msg('مكتمل'), PENDING: msg('طلب جديد'), ACCEPTED: msg('تم قبول الطلب'), PREPARING: msg('قيد التجهيز'), READY: msg('مستني المندوب'), PICKED_UP: msg('في الطريق'), RETURN_REQUESTED: msg('طلب إرجاع'), RETURNED: msg('تم الإرجاع'), CANCELLED: msg('تم الإلغاء'), DISPUTED: msg('قيد حل نزاع') };
const actions: Record<string, string> = { ACCEPTED: msg('قبول الطلب'), PREPARING: msg('بدء التجهيز'), READY: msg('جاهز للاستلام') };
/**
 * Sheet 1's orders panel: a tab per state with its count, then one card per order carrying its code, what it is, when it
 * came, its state and its money. The card keeps the shop's moves (accept, prepare, ready) and opens onto the order
 * itself: the lines, the chat, a substitute, the cash and the custody.
 */
type Group = 'ALL' | 'NEW' | 'PREP' | 'ROAD' | 'DONE';
const groups: Record<Group, readonly string[]> = { ALL: [], NEW: ['PENDING'], PREP: ['ACCEPTED', 'PREPARING'], ROAD: ['READY', 'PICKED_UP'], DONE: ['DELIVERED'] };
const fetched = ['PENDING', 'ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP', 'DELIVERED'] as const;
function MerchantOrders({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, date, number, locale } = useI18n(), { actor } = useSharedSession();
  const { busy, error, run: baseRun } = usePortalTask(expired);
  const [custody, setCustody] = useState(false), [group, setGroup] = useState<Group>('ALL');
  const [parentReadRevision, setParentReadRevision] = useState(0);
  const [orders, setOrders] = useState<VendorOrder[]>([]), [selectedId, setSelectedId] = useState<string | null>(null);
  const [unread, setUnread] = useState<Record<string, { customer: number; rider: number }>>({});
  const run = useCallback((action: () => Promise<void>) => baseRun(async () => { try { await action(); } catch (e) { setOrders([]); setCustody(false); throw e; } }), [baseRun]);
  const refresh = useCallback(async () => {
    let enabled = false;
    try { enabled = merchantCustodyCapabilities(await session.request('custody-capabilities')).historyEnabled; } catch (e) { if (!(e instanceof ApiError) || ![404, 503].includes(e.status)) throw e; }
    // Every state the panel has a tab for, in one pass, so the counts and the list come from the same read.
    const pages = await Promise.all(fetched.map(status => session.request<Page>(`vendor-orders?limit=100&status=${status}`)));
    setOrders(pages.flatMap(page => page.items).sort((a, b) => a.createdAt < b.createdAt ? 1 : -1));
    try { setUnread(unreadByShopOrder(await session.request('chats'))); } catch (e) { if (!(e instanceof ApiError) || ![404, 503].includes(e.status)) throw e; setUnread({}); }
    setCustody(enabled); setParentReadRevision(value => value + 1);
  }, [session]);
  useEffect(() => { void run(refresh); const timer = setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.order-card details[open]:focus-within, .merchant-chat:focus-within')) void run(refresh); }, 30000); return () => clearInterval(timer); }, [run, refresh]);
  const shown = orders.filter(order => !groups[group].length || (groups[group] as readonly string[]).includes(order.status));
  const selected = shown.find(order => order.id === selectedId) ?? shown[0] ?? null;
  const countOf = (key: Group) => orders.filter(order => !groups[key].length || (groups[key] as readonly string[]).includes(order.status)).length;
  const since = (iso: string) => {
    const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60000);
    if (!Number.isFinite(minutes) || minutes < 0) return date(iso, 'time');
    if (minutes < 1) return t('دلوقتي');
    if (minutes < 60) return t('منذ {count} دقيقة', { count: number(minutes) });
    if (minutes < 1440) return t('منذ {count} ساعة', { count: number(Math.floor(minutes / 60)) });
    return date(iso, 'date');
  };
  const facts = (order: VendorOrder) => <dl className="order-facts">
      <dt>{t('الفرع')}</dt><dd>{order.branchLabel}</dd>
      <dt>{t('رقم الطلب')}</dt><dd><bdi>#{order.orderCode}</bdi></dd>
      <dt>{t('وقت الطلب')}</dt><dd><time dateTime={order.createdAt}>{date(order.createdAt, 'time')}</time></dd>
      <dt>{t('الموعد')}</dt><dd>{order.scheduledFor ? slotText(order.dispatchAt ?? order.scheduledFor) : t('دلوقتي، من غير موعد')}</dd>
      <dt>{t('حالة الطلب')}</dt><dd>{order.masterStatus && labels[order.masterStatus] ? t(labels[order.masterStatus]) : t('مش متاح')}</dd>
    </dl>;
  const lines = (order: VendorOrder) => <div className="order-detail">
      {order.scheduledFor && order.status === 'PENDING' && clockWaiting(order) && <p className="small-note">{t('ده طلب مجدول. تقدر تقبله من دلوقتي، ووقت الرد المطلوب منك بيبدأ {at}.', { at: slotText(order.dispatchAt) })}</p>}
      {order.cancellationRequested && <p className="portal-error">{t('العميل طلب إلغاء الطلب بالكامل، فالتجهيز متوقف لحد ما الإدارة تراجعه. ده مش تأكيد استرداد فلوس.')}</p>}
      <ul>{orderLines(order.items).map(line => <li key={line.id} className={line.gone ? 'line-removed' : undefined}><span>{line.replaces !== null && <Badge tone="info">{line.replaces ? t('بديل «{name}»', { name: line.replaces }) : t('بديل')}</Badge>} {line.gone ? <del>{line.name}{line.options && ` (${line.options})`} × {line.qty}</del> : <>{line.name}{line.options && <small> ({line.options})</small>} <strong>× {line.remaining}</strong>{line.removedQty > 0 && <> <del aria-label={t('اتشال {count}', { count: line.removedQty })}>× {line.qty}</del></>}</>}{line.gone && <> • {t('اتشال')}</>}</span><bdi>{money(line.lineTotalPiasters)}</bdi></li>)}</ul>
      <p className="case-total"><span>{t('إجمالي منتجات الفرع')}</span><bdi>{money(order.itemTotalPiasters)}</bdi></p>
      {['PENDING', 'ACCEPTED', 'PREPARING'].includes(order.status) && !order.cancellationRequested && <details open={false}><summary>{t('منتج ناقص أو محتاج بديل')}</summary><Substitutions session={session} vendorOrderId={order.id} expired={expired} changed={refresh} /></details>}
    </div>;
  const moneyAndCustody = (order: VendorOrder) => <div className="order-detail">
      {!order.isSandbox && <LiveCash session={session} vendorOrderId={order.id} revision={parentReadRevision} expired={expired} changed={refresh} />}
      {order.isSandbox && <details open={order.status === 'READY'}><summary>{t('الفلوس وتسليم المندوب')}</summary><div className="order-tools">{custody && <MerchantCustody session={session} vendorOrderId={order.id} orderVersion={order.version} parentReadRevision={parentReadRevision} cancellationRequested={order.cancellationRequested} expired={expired} />}<FundingClaims session={session} expired={expired} vendorOrderId={order.id} /><BeneficiaryReceipts session={session} expired={expired} vendorOrderId={order.id} /></div></details>}
    </div>;
  // The sheet's card is information: code, what it is, when it came, its state and its money. The one move the shop
  // owes on an order waiting for an answer stays on the card; everything else is in the panel beside it.
  const card = (order: VendorOrder) => <article className="order-card" key={order.id} data-selected={order.id === selected?.id || undefined}
      role="button" tabIndex={0} aria-pressed={order.id === selected?.id} onClick={() => setSelectedId(order.id)}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedId(order.id); } }}>
      <div className="order-card-head">
        <div className="order-card-who">
          <h3><bdi>#{order.orderCode}</bdi></h3>
          <p className="order-branch">{order.branchLabel}</p>
          <p className="order-meta">{t('{count} صنف', { count: number(orderLines(order.items).length) })} • {since(order.createdAt)}</p>
        </div>
        <div className="order-card-side">
          {order.scheduledFor && <Badge tone="info">{t(scheduledBadge(order.scheduledFor))}</Badge>}
          <Badge tone={tones[order.status]}>{labels[order.status] ? t(labels[order.status]) : t('الحالة محتاجة تحديث')}</Badge>
          <bdi className="order-amount">{money(order.itemTotalPiasters)}</bdi>
        </div>
      </div>
      {order.status === 'PENDING' && <button className="primary order-accept" disabled={busy || !!error || order.cancellationRequested} onClick={event => { event.stopPropagation(); void run(async () => { await session.request(`vendor-orders/${encodeURIComponent(order.id)}/status`, { method: 'PATCH', key: crypto.randomUUID(), body: { status: 'ACCEPTED', expectedVersion: order.version, reason: 'Merchant preparation from authorized portal' } }); await refresh(); }); }}>{t('قبول الطلب')}</button>}
    </article>;
  return <>
    <section className="card order-head" aria-label={t('الطلبات')}>
      <header className="order-head-row"><h2>{t('الطلبات')}{!!countOf('NEW') && <span className="order-count" aria-label={t('{count} طلب جديد', { count: number(countOf('NEW')) })}>{number(countOf('NEW'))}</span>}</h2><Link className="icon-button" href="/merchant/notifications" aria-label={t('الإشعارات')}><Icon name="bell" /></Link></header>
      <div className="order-tabs"><Segments<Group> label={t('حالة الطلبات')} value={group} disabled={busy} onChange={setGroup} options={[
        { value: 'ALL', label: t('الكل ({count})', { count: number(countOf('ALL')) }) },
        { value: 'NEW', tone: 'new', label: t('جديدة ({count})', { count: number(countOf('NEW')) }) },
        { value: 'PREP', label: t('قيد التجهيز ({count})', { count: number(countOf('PREP')) }) },
        { value: 'ROAD', label: t('في الطريق ({count})', { count: number(countOf('ROAD')) }) },
        { value: 'DONE', label: t('مكتملة ({count})', { count: number(countOf('DONE')) }) },
      ]} /></div>
    </section>
    <div className="status-area"><p className="visually-hidden" role="status">{busy ? t('جاري التحديث…') : ''}</p>{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{t(error)}</p>}</div>
    {busy && !orders.length && <Skeleton />}
    {!busy && !error && !shown.length && <Empty title={group === 'ALL' ? t('مفيش طلبات في القسم ده') : t('مفيش طلبات في الحالة دي')}>{group === 'ALL' ? t('الصفحة بتتحدث لوحدها كل نص دقيقة.') : undefined}</Empty>}
    <div className="orders-split">
      {!!shown.length && <div className="order-list">{shown.map(card)}</div>}
      <aside className="order-panel" aria-label={t('تفاصيل الطلب')} aria-live="polite">
        {!selected ? <p className="order-panel-empty">{t('اختار طلب من القايمة عشان تشوف تفاصيله.')}</p> : <>
          <header className="order-panel-head">
            <div><h3><bdi>#{selected.orderCode}</bdi></h3><p className="order-branch">{selected.branchLabel}</p><p className="order-meta">{t('{count} صنف', { count: number(orderLines(selected.items).length) })} • {since(selected.createdAt)}</p></div>
            <div className="order-card-side">{selected.scheduledFor && <Badge tone="info">{t(scheduledBadge(selected.scheduledFor))}</Badge>}<Badge tone={tones[selected.status]}>{labels[selected.status] ? t(labels[selected.status]) : t('الحالة محتاجة تحديث')}</Badge><bdi className="order-amount">{money(selected.itemTotalPiasters)}</bdi></div>
          </header>
          <section className="order-section"><h4>{t('الحركة')}</h4>
            <div className="order-panel-moves">
              {next[selected.status] && <button className="primary" disabled={busy || !!error || selected.cancellationRequested} onClick={() => void run(async () => { await session.request(`vendor-orders/${encodeURIComponent(selected.id)}/status`, { method: 'PATCH', key: crypto.randomUUID(), body: { status: next[selected.status], expectedVersion: selected.version, reason: 'Merchant preparation from authorized portal' } }); await refresh(); })}>{t(actions[next[selected.status]])}</button>}
              {!selected.isSandbox && ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].includes(selected.status) && <button disabled={busy || !!error} onClick={() => { const reason = window.prompt(t('ليه مش هتقدر تجهّز الطلب ده؟ البضاعة هترجع للمخزون.')); if (reason) void run(async () => { await session.request(`vendor-orders/${encodeURIComponent(selected.id)}/status`, { method: 'PATCH', key: crypto.randomUUID(), body: { status: 'CANCELLED', expectedVersion: selected.version, reason } }); await refresh(); }); }}>{t('مش هقدر أجهّزه')}</button>}
              {!next[selected.status] && <p className="order-quiet">{t('مفيش حركة مطلوبة من المحل في الطلب ده.')}</p>}
            </div>
          </section>
          <section className="order-section"><h4>{t('الطلب')}</h4>{lines(selected)}</section>
          <section className="order-section"><h4>{t('التوصيل')}</h4>{facts(selected)}<p className="order-quiet">{t('اسم العميل ورقمه وعنوان التوصيل مش بيوصلوا للمحل: المندوب هو اللي بيستلم الطلب.')}</p></section>
          <section className="order-section"><h4>{t('المحادثة')}</h4>{['CANCELLED', 'RETURNED'].includes(selected.status) ? <p className="order-quiet">{t('المحادثة مقفولة على طلب ملغي أو مرتجع.')}</p> : <MerchantChat session={session} id={selected.id} expired={expired} unread={unread[selected.id]} />}</section>
          <section className="order-section"><h4>{t('الفلوس والتسليم')}</h4>{moneyAndCustody(selected)}</section>
        </>}
      </aside>
    </div></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('طلبات الفروع')} roles={['MERCHANT']}>{(session, expired) => <MerchantOrders session={session} expired={expired} />}</SessionGate>;
}
