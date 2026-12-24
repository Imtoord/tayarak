'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { Fragment, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { type MasterOrder, orderStates, parseOrders, paymentLabels, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import SessionGate from '../session-gate';
import { shopsText } from '../settlements.mjs';
import { type Line, type OrderItemRow, orderLines } from '../substitutions.mjs';
import { Badge, Empty, Icon, Rating, RowOpen, ShopNames, Skeleton, TopBar } from '../ui';
import { orderCode } from '../payments.mjs';
import { useRecovery } from '../use-recovery';
import { type WebSession } from '../web-session.mjs';
import { Select } from '../select';

type Detail = { id: string; status?: string; productsTotalPiasters?: number; goodsPiasters?: number; deliveryFeePiasters: number | null; vendorOrders: { id: string; branchId?: string; branchLabel: string; status: string; billed?: boolean; itemTotalPiasters: number; items: OrderItemRow[]; lines: Line[] }[] };
const branchStates: Record<string, string> = { PENDING: msg('جديد'), ACCEPTED: msg('اتقبل'), PREPARING: msg('بيتجهز'), READY: msg('جاهز'), PICKED_UP: msg('مع المندوب'), DELIVERED: msg('اتسلم'), RETURN_REQUESTED: msg('راجع للفرع'), RETURNED: msg('رجع'), CANCELLED: msg('اتلغى'), DISPUTED: msg('نزاع') };
/** The order with its lines as the shop's board shows them: what is left, what was taken off, and what stands for what. */
const readOrder = async (session: WebSession, id: string) => { const order = await session.request<Detail>(`orders/${encodeURIComponent(id)}`); return { ...order, vendorOrders: order.vendorOrders.map(child => ({ ...child, lines: orderLines(child.items) })) }; };
function Orders({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, date } = useI18n();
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
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('id'); read(async () => { await load(''); if (id) setFound(await readOrder(session, id)); }); }, [load]);
  // The open order sits in a panel beside the table (design v5), so the list keeps its place.
  const shown = found ?? detail, row = shown ? rows?.find(item => item.id === shown.id) : undefined, goods = shown?.goodsPiasters ?? shown?.productsTotalPiasters;
  const panel = shown && <aside className="side-panel" aria-labelledby="order-panel">
    <header><h2 id="order-panel"><bdi dir="ltr">{orderCode(shown.id)}</bdi></h2>{shown.status && orderStates[shown.status] && <Badge tone={orderStates[shown.status].tone}>{t(orderStates[shown.status].label)}</Badge>}<button className="icon-button" aria-label={t('قفل')} onClick={() => { setFound(null); setDetail(null); }}><Icon name="close" /></button></header>
    {row && <p className="small-note">{date(row.createdAt, 'dateTime')}{row.fulfilment === 'PICKUP' ? ` • ${t('العميل بيستلم من المحل ويدفع للمحل. مفيش مندوب ولا توصيل.')}` : paymentLabels[row.paymentMethod] ? ` • ${t(paymentLabels[row.paymentMethod])}` : ''}</p>}
    <ul className="panel-shops">{shown.vendorOrders.map(child => { const named = row?.shops?.find(shop => shop.branchId === child.branchId); return <li key={child.id}><div className="panel-shop-head"><Icon name="store" /><strong>{named?.name ?? child.branchLabel}</strong>{named && <Rating value={named.rating} />}<Badge>{t(branchStates[child.status] ?? child.status)}</Badge></div>
      <span>{child.branchLabel !== named?.name && named ? `${child.branchLabel} • ` : ''}{child.lines.map((line, index) => { const name = `${line.name}${line.options && ` (${line.options})`}`; return <Fragment key={line.id}>{index > 0 && t('، ')}{line.gone ? <del>{name} × {line.qty}</del> : <>{name} × {line.remaining}{line.removedQty > 0 && ` (${t('اتشال {count}', { count: line.removedQty })})`}</>}{line.replaces && ` (${t('بديل «{name}»', { name: line.replaces })})`}</Fragment>; })}</span><bdi>{child.billed === false ? <del>{money(child.itemTotalPiasters)}</del> : money(child.itemTotalPiasters)}</bdi></li>; })}</ul>
    <dl className="finance-balances">{goods !== undefined && <div><dt>{t('قيمة المنتجات')}</dt><dd>{money(goods)}</dd></div>}{shown.deliveryFeePiasters !== null && <div><dt>{t('رسوم التوصيل')}</dt><dd>{money(shown.deliveryFeePiasters)}</dd></div>}</dl>
    <p className="small-note">{t('الصفحة دي للمتابعة. التوزيع من العمليات، والإلغاء والمرتجعات من القسم بتاعهم.')}</p></aside>;
  const open = (id: string) => read(async () => { setFound(null); setDetail(null); setDetail(await readOrder(session, id)); });
  return <><TopBar><label className="topbar-select"><span className="visually-hidden">{t('حالة الطلب')}</span><Select value={status} disabled={desk.busy} onChange={event => { const next = event.target.value; setStatus(next); read(() => load(next)); }}><option value="">{t('كل الحالات')}</option>{Object.entries(orderStates).map(([value, state]) => <option key={value} value={value}>{t(state.label)}</option>)}</Select></label>
      <button className="icon-button" disabled={desk.busy} aria-label={t('تحديث')} onClick={() => read(() => load(status))}><Icon name="refresh" /></button></TopBar>
    <RecoveryStatus {...desk} />
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title={t('مفيش طلبات هنا')} />}
    <div className={panel ? 'with-panel' : undefined}>{!!rows?.length && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('كل طلبات مناطقك')}</caption><thead><tr><th scope="col">{t('الطلب')}</th><th scope="col">{t('المحل')}</th><th scope="col">{t('قيمة المنتجات')}</th><th scope="col">{t('الحالة')}</th><th scope="col">{t('الوقت')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
      <tbody>{rows.map(item => { const state = orderStates[item.status], current = shown?.id === item.id; return <tr key={item.id} data-current={current || undefined}>
        <td><strong>{item.kind === 'PARCEL' ? t('طرد {code}', { code: orderCode(item.id) }) : t('طلب {code}', { code: orderCode(item.id) })}</strong>{item.fulfilment === 'PICKUP' && <small>{t('استلام من المحل')}</small>}</td>
        <td>{item.kind === 'PARCEL' ? t('توصيل طرد من عنوان لعنوان') : <ShopNames shops={item.shops} fallback={t(shopsText(item.vendorOrderCount))} />}</td>
        <td className={item.kind === 'PARCEL' ? 'cell-none' : undefined}><bdi>{item.kind === 'PARCEL' ? '—' : money(item.goodsPiasters)}</bdi></td>
        <td><Badge tone={state.tone}>{t(state.label)}</Badge></td>
        <td className="muted">{date(item.createdAt, 'dateTime')}</td>
        <td className="cell-actions">{item.kind === 'PARCEL' ? <Link className="button" href="/parcels">{t('الطرود')}</Link> : <RowOpen open={current} disabled={desk.busy} label={t('تفاصيل طلب {code}', { code: orderCode(item.id) })} onClick={() => current ? (setDetail(null), setFound(null)) : open(item.id)} />}</td></tr>; })}</tbody></table>
      {cursor && <button disabled={desk.busy} onClick={() => read(() => load(status, cursor))}>{t('طلبات أقدم')}</button>}</div>}
      {panel}</div>
    {!rows?.length && panel}
  </>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('الطلبات')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Orders session={session} expired={expired} />}</SessionGate>; }
