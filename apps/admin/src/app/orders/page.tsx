'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { Fragment, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { type MasterOrder, orderStates, parseOrders, paymentLabels, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import { optionsText } from '../product-options.mjs';
import SessionGate from '../session-gate';
import { shopsText } from '../settlements.mjs';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../ui';
import { orderCode } from '../payments.mjs';
import { useRecovery } from '../use-recovery';
import { type WebSession } from '../web-session.mjs';
import { Select } from '../select';

type Detail = { id: string; status?: string; productsTotalPiasters?: number; deliveryFeePiasters: number | null; vendorOrders: { id: string; branchLabel: string; status: string; itemTotalPiasters: number; items: { productNameSnapshot: string; optionsSnapshot?: unknown; qty: number; totalPiasters: number }[] }[] };
const branchStates: Record<string, string> = { PENDING: msg('جديد'), ACCEPTED: msg('اتقبل'), PREPARING: msg('بيتجهز'), READY: msg('جاهز'), PICKED_UP: msg('مع المندوب'), DELIVERED: msg('اتسلم'), RETURN_REQUESTED: msg('راجع للفرع'), RETURNED: msg('رجع'), CANCELLED: msg('اتلغى'), DISPUTED: msg('نزاع') };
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
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('id'); read(async () => { await load(''); if (id) setFound(await session.request<Detail>(`orders/${encodeURIComponent(id)}`)); }); }, [load]);
  return <><PageHead title={t('كل طلبات مناطقك')} actions={<button disabled={desk.busy} onClick={() => read(() => load(status))}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('الصفحة دي للمتابعة. التوزيع من العمليات، والإلغاء والمرتجعات من القسم بتاعهم.')}</PageHead>
    <div className="portal-controls"><label>{t('حالة الطلب')}<Select value={status} disabled={desk.busy} onChange={event => { const next = event.target.value; setStatus(next); read(() => load(next)); }}><option value="">{t('كل الحالات')}</option>{Object.entries(orderStates).map(([value, state]) => <option key={value} value={value}>{t(state.label)}</option>)}</Select></label></div>
    <RecoveryStatus {...desk} />
    {found && <article className="case-card" aria-label={t('الطلب اللي اتفتح من البحث')}><header><div><h3>{t('طلب {code}', { code: orderCode(found.id) })}</h3></div>{found.status && orderStates[found.status] && <Badge tone={orderStates[found.status].tone}>{t(orderStates[found.status].label)}</Badge>}</header>
      {found.productsTotalPiasters !== undefined && <p className="case-total"><span>{t('قيمة المنتجات')}</span><bdi>{money(found.productsTotalPiasters)}</bdi></p>}
      <ul className="line-items">{found.vendorOrders.map(v => <li key={v.id}><span>{v.branchLabel} • {v.items.map(i => `${i.productNameSnapshot}${optionsText(i.optionsSnapshot) && ` (${optionsText(i.optionsSnapshot)})`} × ${i.qty}`).join(t('، '))}</span><bdi>{money(v.itemTotalPiasters)}</bdi></li>)}</ul>
      <button onClick={() => setFound(null)}>{t('قفل')}</button></article>}
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title={t('مفيش طلبات هنا')} />}
    {!!rows?.length && <div className="table-card"><table className="data-table stack"><thead><tr><th scope="col">{t('الطلب')}</th><th scope="col">{t('المحلات')}</th><th scope="col">{t('قيمة المنتجات')}</th><th scope="col">{t('الدفع')}</th><th scope="col">{t('الحالة')}</th><th scope="col">{t('الوقت')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
      <tbody>{rows.map(row => { const state = orderStates[row.status], opened = detail?.id === row.id ? detail : null; return <Fragment key={row.id}><tr>
        <td><strong>{row.kind === 'PARCEL' ? t('طرد {code}', { code: orderCode(row.id) }) : t('طلب {code}', { code: orderCode(row.id) })}</strong></td>
        <td>{row.kind === 'PARCEL' ? t('توصيل طرد من عنوان لعنوان') : t(shopsText(row.vendorOrderCount))}</td>
        <td><bdi>{row.kind === 'PARCEL' ? '—' : money(row.productsTotalPiasters)}</bdi></td>
        <td>{row.fulfilment === 'PICKUP' ? <Badge tone="warning">{t('استلام من المحل')}</Badge> : <>{paymentLabels[row.paymentMethod] ? t(paymentLabels[row.paymentMethod]) : t('طريقة دفع محتاجة مراجعة')}{row.chosenVehicleType && <small>{t(vehicleKinds[row.chosenVehicleType])}</small>}</>}</td>
        <td><Badge tone={state.tone}>{t(state.label)}</Badge></td>
        <td className="muted">{date(row.createdAt, 'dateTime')}</td>
        <td className="cell-actions">{row.kind === 'PARCEL' ? <Link className="button" href="/parcels">{t('الطرود')}</Link> : <button disabled={desk.busy} aria-expanded={!!opened} aria-label={opened ? t('إخفاء محلات طلب {code}', { code: orderCode(row.id) }) : t('محلات ومنتجات طلب {code}', { code: orderCode(row.id) })} onClick={() => opened ? setDetail(null) : read(async () => { setDetail(null); setDetail(await session.request<Detail>(`orders/${encodeURIComponent(row.id)}`)); })}>{opened ? t('إخفاء المحلات') : t('عرض المحلات والمنتجات')}</button>}</td></tr>
        {opened && <tr className="row-detail"><td colSpan={7}>{row.fulfilment === 'PICKUP' && <p className="small-note">{t('العميل بيستلم من المحل ويدفع للمحل. مفيش مندوب ولا توصيل.')}</p>}
          {opened.deliveryFeePiasters !== null && <p className="case-total"><span>{t('رسوم التوصيل')}</span><bdi>{money(opened.deliveryFeePiasters)}</bdi></p>}
          <ul className="branch-list">{opened.vendorOrders.map(child => <li key={child.id}><div><strong>{child.branchLabel}</strong><span>{child.items.map(item => `${item.productNameSnapshot}${optionsText(item.optionsSnapshot) && ` (${optionsText(item.optionsSnapshot)})`} × ${item.qty}`).join(t('، '))}</span></div><Badge>{t(branchStates[child.status] ?? child.status)}</Badge><bdi>{money(child.itemTotalPiasters)}</bdi></li>)}</ul></td></tr>}</Fragment>; })}</tbody></table></div>}
    {cursor && <button disabled={desk.busy} onClick={() => read(() => load(status, cursor))}>{t('طلبات أقدم')}</button>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('الطلبات')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Orders session={session} expired={expired} />}</SessionGate>; }
