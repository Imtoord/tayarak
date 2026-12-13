'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { type MasterOrder, orderStates, parseOrders, paymentLabels, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import { optionsText } from '../product-options.mjs';
import SessionGate from '../session-gate';
import { Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { orderCode } from '../payments.mjs';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

type Detail = { id: string; status?: string; productsTotalPiasters?: number; deliveryFeePiasters: number | null; vendorOrders: { id: string; branchLabel: string; status: string; itemTotalPiasters: number; items: { productNameSnapshot: string; optionsSnapshot?: unknown; qty: number; totalPiasters: number }[] }[] };
const branchStates: Record<string, string> = { PENDING: msg('جديد'), ACCEPTED: msg('اتقبل'), PREPARING: msg('بيتجهز'), READY: msg('جاهز'), PICKED_UP: msg('مع المندوب'), DELIVERED: msg('اتسلم'), RETURN_REQUESTED: msg('راجع للفرع'), RETURNED: msg('رجع'), CANCELLED: msg('اتلغى'), DISPUTED: msg('نزاع') };

/**
 * The poster's chip row, in his order. His row opens and closes with «الكل», which a filter cannot do, so the second
 * one is a drawing artifact and the row is five chips. Each one sends the platform's own state for that word; the
 * list query takes a single status, so «قيد التجهيز» is CONFIRMED, the state a shop sets once it accepts.
 */
type Chip = 'ALL' | 'UNPREPARED' | 'PREPARING' | 'ON_WAY' | 'DELIVERED';
const chips: { value: Chip; label: string; status?: string }[] = [
  { value: 'ALL', label: msg('الكل') },
  { value: 'UNPREPARED', label: msg('لم يتم التجهيز'), status: 'PENDING_CONFIRMATION' },
  { value: 'PREPARING', label: msg('قيد التجهيز'), status: 'CONFIRMED' },
  { value: 'ON_WAY', label: msg('قيد التوصيل'), status: 'OUT_FOR_DELIVERY' },
  { value: 'DELIVERED', label: msg('تم التسليم'), status: 'DELIVERED' },
];
/** His rows: amber while the order is still moving, green once it landed. The rest keep the console's own tones. */
/** The table's state column speaks the chips' words, so a row reads as the chip that found it. */
const posterState: Record<string, string> = { PENDING_CONFIRMATION: msg('لم يتم التجهيز'), CONFIRMED: msg('قيد التجهيز'), OUT_FOR_DELIVERY: msg('قيد التوصيل'), DELIVERED: msg('تم التسليم') };
const chipTone: Record<string, 'warning' | 'success' | 'danger' | undefined> = { PENDING_CONFIRMATION: 'warning', CONFIRMED: 'warning', PICKING_UP: 'warning', OUT_FOR_DELIVERY: 'warning', DELIVERED: 'success', CANCELLATION_REQUESTED: 'danger', CANCELLED: 'danger', DISPUTED: 'danger' };

function Orders({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, date } = useI18n();
  const desk = useRecovery(session, expired), { read } = desk;
  const [chip, setChip] = useState<Chip>('ALL'), [rows, setRows] = useState<MasterOrder[] | null>(null), [cursor, setCursor] = useState<string | null>(null), [detail, setDetail] = useState<Detail | null>(null);
  const [find, setFind] = useState('');
  const load = useCallback(async (next: Chip, from?: string | null) => {
    const status = chips.find(row => row.value === next)?.status;
    if (!from) { setRows(null); setDetail(null); setCursor(null); }
    const page = parseOrders(await session.request(`orders?limit=20${status ? `&status=${status}` : ''}${from ? `&cursor=${encodeURIComponent(from)}` : ''}`));
    setRows(old => from && old ? [...old, ...page.items] : page.items); setCursor(page.nextCursor);
  }, [session]);
  // A link from the search page (/orders?id=…) opens that order on top, whatever page of the list it is on.
  const [found, setFound] = useState<Detail | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('id'); read(async () => { await load('ALL'); if (id) setFound(await session.request<Detail>(`orders/${encodeURIComponent(id)}`)); }); }, [load]);
  const code = (id: string) => `#TY-${orderCode(id)}`;
  const typed = find.trim().toUpperCase();
  const shown = rows?.filter(row => !typed || code(row.id).toUpperCase().includes(typed) || row.id.toUpperCase().includes(typed));
  const opened = (row: MasterOrder) => detail?.id === row.id;
  return <>
    <PageHead title={t('الطلبات')} actions={<div className="orders-head-actions">
      <label className="catalog-search"><Icon name="search" /><input type="search" value={find} placeholder={t('بحث بطلب')} aria-label={t('بحث بطلب')} onChange={event => setFind(event.target.value)} /></label>
      <button disabled={desk.busy} onClick={() => read(() => load(chip))}><Icon name="refresh" />{t('تحديث')}</button>
    </div>}>
      {t('متابعة طلبات المنطقة. التوزيع من العمليات، والإلغاء والمرتجعات من القسم بتاعهم.')}
    </PageHead>
    <RecoveryStatus {...desk} />
    <div className="order-tabs"><Segments<Chip> label={t('حالة الطلب')} value={chip} disabled={desk.busy} onChange={next => { setChip(next); read(() => load(next)); }} options={chips.map(row => ({ value: row.value, label: row.label }))} /></div>
    {found && <article className="case-card" aria-label={t('الطلب اللي اتفتح من البحث')}><header><div><h3>{t('طلب {code}', { code: orderCode(found.id) })}</h3></div>{found.status && orderStates[found.status] && <span className="status-chip" data-tone={chipTone[found.status]}>{t(orderStates[found.status].label)}</span>}</header>
      {found.productsTotalPiasters !== undefined && <p className="case-total"><span>{t('قيمة المنتجات')}</span><bdi>{money(found.productsTotalPiasters)}</bdi></p>}
      <ul className="line-items">{found.vendorOrders.map(v => <li key={v.id}><span>{v.branchLabel} • {v.items.map(i => `${i.productNameSnapshot}${optionsText(i.optionsSnapshot) && ` (${optionsText(i.optionsSnapshot)})`} × ${i.qty}`).join(t('، '))}</span><bdi>{money(v.itemTotalPiasters)}</bdi></li>)}</ul>
      <button onClick={() => setFound(null)}>{t('قفل')}</button></article>}
    {!rows && desk.busy && <Skeleton />}
    {rows && !rows.length && <Empty title={t('مفيش طلبات هنا')}>{chip === 'ALL' ? t('أول ما يوصل طلب للمنطقة هيظهر هنا.') : t('مفيش طلبات في الحالة دي دلوقتي.')}</Empty>}
    {rows && !!rows.length && !shown?.length && <Empty title={t('مالقيناش طلب بالرقم ده في الصفحة دي')}>{t('البحث بيدوّر في الطلبات المحمّلة. البحث في كل الطلبات من صفحة «بحث».')}</Empty>}
    {!!shown?.length && <div className="table-scroll"><table className="catalog-table orders-table">
      <thead><tr><th scope="col">{t('رقم الطلب')}</th><th scope="col">{t('الطيار')}</th><th scope="col">{t('نوع الطيار')}</th><th scope="col">{t('الطلبات')}</th><th scope="col">{t('المبلغ')}</th><th scope="col">{t('الحالة')}</th><th scope="col" aria-label={t('إجراءات')}>…</th></tr></thead>
      <tbody>{shown.map(row => { const state = orderStates[row.status], isOpen = opened(row); return <tr key={row.id} data-open={isOpen || undefined}>
        <td className="catalog-name"><span className="avatar" aria-hidden="true"><Icon name="people" /></span><span><strong><bdi dir="ltr">{code(row.id)}</bdi></strong><small><bdi>{date(row.createdAt, 'dateTime')}</bdi></small></span></td>
        {/* The list query carries no rider, so the column stands empty and says so rather than guess one. */}
        <td className="orders-gap"><span aria-label={t('مش متاح')}>—</span></td>
        <td>{row.chosenVehicleType && vehicleKinds[row.chosenVehicleType] ? t(vehicleKinds[row.chosenVehicleType]) : <span className="orders-gap">—</span>}</td>
        {/* The poster's «الطلبات» is the rider's own order count, which the list does not carry, so it stands empty like الطيار. */}
        <td className="orders-gap"><span aria-label={t('مش متاح')}>—</span></td>
        <td className="orders-money"><bdi>{money(row.productsTotalPiasters)}</bdi></td>
        <td><span className="status-chip" data-tone={chipTone[row.status]}>{t(posterState[row.status] ?? state.label)}</span></td>
        <td className="catalog-actions"><button aria-expanded={isOpen} aria-label={t('تفاصيل الطلب')} title={t('تفاصيل الطلب')} disabled={desk.busy} onClick={() => isOpen ? setDetail(null) : read(async () => { setDetail(null); setDetail(await session.request<Detail>(`orders/${encodeURIComponent(row.id)}`)); })}>{isOpen ? t('إخفاء') : '…'}</button></td>
      </tr>; })}</tbody>
    </table></div>}
    {detail && <section className="panel" aria-label={t('محلات الطلب')}><h3>{t('طلب {code}', { code: orderCode(detail.id) })}</h3>
      <p className="small-note">{detail.vendorOrders.map(v => v.items.map(i => `${i.productNameSnapshot} × ${i.qty}`).join(t('، '))).join(t(' • '))}</p>
      <ul className="branch-list">{detail.vendorOrders.map(child => <li key={child.id}><div><strong>{child.branchLabel}</strong><span>{child.items.map(item => `${item.productNameSnapshot}${optionsText(item.optionsSnapshot) && ` (${optionsText(item.optionsSnapshot)})`} × ${item.qty}`).join(t('، '))}</span></div><span className="status-chip">{t(branchStates[child.status] ?? child.status)}</span><bdi>{money(child.itemTotalPiasters)}</bdi></li>)}</ul>
      {detail.deliveryFeePiasters !== null && <p className="case-total"><span>{t('رسوم التوصيل')}</span><bdi>{money(detail.deliveryFeePiasters)}</bdi></p>}
      <p className="small-note">{paymentLabels[rows?.find(row => row.id === detail.id)?.paymentMethod ?? ''] ? t(paymentLabels[rows!.find(row => row.id === detail.id)!.paymentMethod]) : t('طريقة الدفع مش ظاهرة في القايمة.')}</p>
      <button onClick={() => setDetail(null)}>{t('قفل')}</button></section>}
    {cursor && <button disabled={desk.busy} onClick={() => read(() => load(chip, cursor))}>{t('طلبات أقدم')}</button>}
    <p className="small-note">{t('الطيار وعدد طلباته مش في رد الخدمة للقايمة، وعشان كده العمودين دول فاضيين. عدد الطلبات في كل حالة كمان مش في ردها، فالشيبس من غير أرقام. البحث بيدوّر في الصفحة المحمّلة، والبحث في كل الطلبات من صفحة «بحث».')}</p>
  </>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('الطلبات')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Orders session={session} expired={expired} />}</SessionGate>;
}
