'use client';
import { type I18n, useI18n, useT } from '../../l10n/provider';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { anythingFigures, anythingFilters, anythingStates, type AnythingRow, canAssign, canCancel, cancelledByLabels, cancelWarning, eligibleRiders, eventLabels, itemsLine, parseAnything, parseAnythingList, toPay } from '../anything.mjs';
import { readRiders, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { AskForm, useAsk } from '../inline-ask';
import { Badge, Empty, PageHead, Refresh, RowOpen, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { type WebSession } from '../web-session.mjs';
import { Select } from '../select';

type Rider = { id: string; displayName?: string; vehicleType: string; status: string; online: boolean };
const when = (date: I18n['date'], iso: string | null) => (iso && Number.isFinite(Date.parse(iso)) ? date(iso, 'dateTime') : '');

/** The receipt photo is private: read with the session, shown from memory. */
function Receipt({ session, id }: { session: WebSession; id: string }) {
  const t = useT();
  const [url, setUrl] = useState(''), [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true, made = '';
    session.request<Blob>(`anything/orders/${encodeURIComponent(id)}/receipt-image`, { asPicture: true }).then(blob => { if (live) { made = URL.createObjectURL(blob); setUrl(made); } }, () => { if (live) setFailed(true); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [session, id]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <a href={url} target="_blank" rel="noreferrer"><img className="receipt-photo" src={url} alt={t('صورة فاتورة المندوب')} /></a> : <p className="small-note">{failed ? t('الصورة مش متاحة.') : t('جاري تحميل الصورة…')}</p>;
}

function Detail({ session, row, role, desk, reload, regionId, assign }: { session: WebSession; row: AnythingRow; role: string; desk: ReturnType<typeof useRecovery>; reload: () => Promise<void>; regionId: string; assign?: boolean }) {
  const { t, money, date } = useI18n();
  const [riders, setRiders] = useState<Rider[] | null>(null), [rider, setRider] = useState(''), [reason, setReason] = useState(''), [mode, setMode] = useState<'' | 'assign' | 'cancel' | 'refusal'>(''), [ticket, setTicket] = useState('');
  const locked = desk.busy || desk.uncertain, pay = toPay(row);
  const openAssign = () => { setMode('assign'); setReason(''); desk.read(async () => setRiders(eligibleRiders(await readRiders<Rider>(session, regionId), row))); };
  // Opened from «عيّن مندوب» on the row: the Riders are read here, as the desk is still finishing the row's own read.
  useEffect(() => {
    if (!assign || !canAssign(row, role)) return;
    let live = true; setMode('assign'); setReason('');
    readRiders<Rider>(session, regionId).then(list => { if (live) setRiders(eligibleRiders(list, row)); }, () => { if (live) setRiders([]); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div className="anything-detail">
    <ul className="line-items" aria-label={t('الطلب')}>{row.items.map((line, index) => <li key={index}><span className={line.unavailable ? 'struck' : ''}>{line.text} × {line.qty}</span>{line.unavailable && <Badge tone="warning">{t('مكانش موجود')}</Badge>}</li>)}</ul>
    {row.notes && <p><strong>{t('ملاحظة العميل:')}</strong> {row.notes}</p>}
    <dl className="facts">
      <div><dt>{t('منين')}</dt><dd>{row.storeName ?? (row.storePinned ? t('محل متحدد على الخريطة') : t('أي محل قريب'))}</dd></div>
      <div><dt>{t('لفين')}</dt><dd>{row.destination}</dd></div>
      <div><dt>{t('العميل')}</dt><dd>{row.customerName ?? '—'}</dd></div>
      <div><dt>{t('المندوب')}</dt><dd>{row.rider?.name ? t(row.rider.name) : t('لسه')}</dd></div>
      <div><dt>{t('المركبة والمسافة')}</dt><dd>{t('{vehicle} • {km} كم', { vehicle: vehicleKinds[row.vehicleType] ?? row.vehicleType, km: (row.routeMeters / 1000).toFixed(1) })}</dd></div>
    </dl>
    <ul className="line-items" aria-label={t('الفلوس')}>
      <li><span>{t('رسوم التوصيل (ثابتة)')}</span><bdi>{money(row.feePiasters)}</bdi></li>
      {row.commissionPiasters !== null && <li><span>{t('منها عمولة المنصة')}</span><bdi>{money(row.commissionPiasters)}</bdi></li>}
      <li><span>{t('حد المشتريات')}</span><bdi>{money(row.maxGoodsPiasters)}</bdi></li>
      {row.requestedGoodsPiasters !== null && <li><span>{t('المندوب طالب يزوّده لـ')}</span><bdi>{money(row.requestedGoodsPiasters)}</bdi></li>}
      {row.receiptPiasters !== null && <li><span>{t('الفاتورة')}</span><bdi>{money(row.receiptPiasters)}</bdi></li>}
      <li><strong>{pay.exact ? t('العميل يدفع كاش') : t('أقصى ما يدفعه العميل')}</strong><bdi><strong>{money(pay.piasters)}</strong></bdi></li>
    </ul>
    {row.hasReceiptImage && (row.receiptImageDeletedAt ? <p className="small-note">{t('صورة الفاتورة اتمسحت بعد انتهاء مدة حفظها. المبلغ متسجل زي ما هو.')}</p> : <Receipt session={session} id={row.id} />)}
    {row.cancelledBy && <p className="warn-text">{t(cancelledByLabels[row.cancelledBy] ?? row.cancelledBy)}{row.cancelReason && `: ${row.cancelReason}`}</p>}
    {!!row.events.length && <ol className="anything-history" aria-label={t('اللي حصل')}>{row.events.map((e, index) => <li key={index}><span>{t(eventLabels[e.kind] ?? e.kind)}</span><small>{when(date, e.createdAt)}</small></li>)}</ol>}
    {mode === 'assign' && <form className="edit-form" onSubmit={event => { event.preventDefault(); desk.send(`anything/orders/${encodeURIComponent(row.id)}/assign`, { riderId: rider, reason: reason.trim(), expectedVersion: row.version }, t('المندوب اتعيّن واتبلغ.'), reload); setMode(''); }}>
      <label>{t('المندوب')}<Select value={rider} onChange={event => setRider(event.target.value)} required><option value="">{riders === null ? t('جاري التحميل…') : riders.length ? t('اختار مندوب متصل بنفس المركبة') : t('مفيش مندوب متصل بنفس المركبة')}</option>{riders?.map(r => <option key={r.id} value={r.id}>{r.displayName ?? t('مندوب')}</option>)}</Select></label>
      <label>{t('السبب')}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
      <div className="button-row"><button className="primary" disabled={locked || !rider || !reason.trim()}>{t('عيّن المندوب')}</button><button type="button" onClick={() => setMode('')}>{t('رجوع')}</button></div></form>}
    {mode === 'cancel' && <form className="edit-form" onSubmit={event => { event.preventDefault(); desk.send(`anything/orders/${encodeURIComponent(row.id)}/cancel`, { reason: reason.trim() }, t('الطلب اتلغى، والعميل والمندوب اتبلغوا.'), reload); setMode(''); }}>
      {cancelWarning(row) && <p className="warn-text">{t(cancelWarning(row))}</p>}
      <label>{t('سبب الإلغاء (العميل بيشوفه)')}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
      <div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>{t('ألغي الطلب')}</button><button type="button" onClick={() => setMode('')}>{t('رجوع')}</button></div></form>}
    {row.refusedAt && <p className="warn-text">{t('الدعم أكد إن العميل رفض المشتريات. المالية بترجّع للمندوب قيمة الفاتورة، وطلبات العميل الجديدة متوقفة لحد ما الدعم يفكها.')}</p>}
    {mode === 'refusal' && <form className="edit-form" onSubmit={event => { event.preventDefault(); desk.send(`anything/orders/${encodeURIComponent(row.id)}/refusal`, { note: reason.trim(), supportTicketId: ticket.trim() || null }, t('اتسجل إن العميل رفض المشتريات، والطلب اتلغى، وطلبات العميل الجديدة اتوقفت.'), reload); setMode(''); }}>
      <p className="warn-text">{t('بعد مراجعة الدعم بس: العميل رفض الحاجات اللي المندوب اشتراها. الطلب هيتلغي لو لسه مفتوح، وحساب العميل هيتوقف عن الطلبات الجديدة، وموظف مالية تاني يرجّع للمندوب قيمة الفاتورة.')}</p>
      <label>{t('قرار الدعم (اللي اتراجع)')}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={1000} autoComplete="off" /></label>
      <label>{t('رقم طلب الدعم (اختياري)')}<input value={ticket} onChange={event => setTicket(event.target.value)} maxLength={64} dir="ltr" autoComplete="off" /></label>
      <div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>{t('أكّد إن العميل رفض')}</button><button type="button" onClick={() => setMode('')}>{t('رجوع')}</button></div></form>}
    {!mode && <div className="button-row">
      {canAssign(row, role) && <button disabled={locked} onClick={openAssign}>{t('عيّن مندوب')}</button>}
      {row.canConfirmRefusal && role !== 'FINANCE' && <button disabled={locked} onClick={() => { setMode('refusal'); setReason(''); setTicket(''); }}>{t('العميل رفض المشتريات')}</button>}
      {canCancel(row) && <button disabled={locked} onClick={() => { setMode('cancel'); setReason(''); }}>{t('إلغاء الطلب')}</button>}
    </div>}
  </div>;
}

function Requests({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { t, money, date } = useI18n();
  const desk = useRecovery(session, expired), { read } = desk;
  const [status, setStatus] = useState(''), [rows, setRows] = useState<AnythingRow[] | null>(null), [all, setAll] = useState<AnythingRow[] | null>(null), [open, setOpen] = useState<AnythingRow | null>(null), [closed, setClosed] = useState(false), [assigning, setAssigning] = useState('');
  const role = session.actor?.role ?? '';
  const load = useCallback(async (next = status) => {
    const list = parseAnythingList(await session.request(`anything/regions/${encodeURIComponent(regionId)}/orders${next ? `?status=${next}` : ''}`));
    // The tiles count the list of every state; a filtered list leaves them as they were.
    setRows(list); if (!next) setAll(list);
    setClosed(false);
  }, [session, regionId, status]);
  const detail = useCallback(async (id: string) => setOpen(parseAnything(await session.request(`anything/orders/${encodeURIComponent(id)}`))), [session]);
  const reload = useCallback(async () => { await load(); if (open) await detail(open.id); }, [load, detail, open]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load('')); }, [regionId]);
  useEffect(() => { const timer = setInterval(() => { if (document.visibilityState === 'visible' && !desk.busy) void load().catch(() => setClosed(true)); }, 60000); return () => clearInterval(timer); }, [load, desk.busy]);
  const figures = all && anythingFigures(all);
  return <><Refresh busy={desk.busy} onClick={() => read(reload)} />
    {figures && <section className="kpis" aria-label={t('أرقام اطلب أي حاجة')}>
      <article className="kpi" data-hot={figures.waiting > 0 || undefined}><span>{t('مستنية مندوب')}</span><strong>{figures.waiting}</strong></article>
      <article className="kpi"><span>{t('المندوب بيشتري')}</span><strong>{figures.buying}</strong></article>
      <article className="kpi"><span>{t('اتشرت وفي الطريق')}</span><strong>{figures.onTheWay}</strong></article>
      <article className="kpi"><span>{t('نزاع')}</span><strong>{figures.disputed}</strong></article></section>}
    <div className="filter-row"><Segments label={t('حالة الطلب')} value={status} disabled={desk.busy} options={anythingFilters} onChange={next => { setStatus(next); setOpen(null); read(() => load(next)); }} /></div>
    <RecoveryStatus {...desk} />
    {closed && <p className="small-note">{t('آخر تحديث تلقائي مانجحش؛ البيانات ممكن تكون قديمة.')}</p>}
    {!rows && desk.busy && <Skeleton />}
    {rows && !rows.length && <Empty icon="box" title={t('مفيش طلبات هنا')}>{t('الطلبات بتظهر هنا لما العميل يأكّد، والخدمة مفتوحة بس في المناطق اللي المالك فعّلها.')}</Empty>}
    {!!rows?.length && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('طلبات «اطلب أي حاجة»')}</caption><thead><tr><th scope="col">{t('الطلب')}</th><th scope="col">{t('العميل')}</th><th scope="col">{t('عايز إيه')}</th><th scope="col">{t('منين')}</th><th scope="col">{t('المندوب')}</th><th scope="col">{t('الفاتورة')}</th><th scope="col">{t('الحالة')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
      <tbody>{rows.map(row => { const state = anythingStates[row.status] ?? { label: row.status, tone: 'neutral' as const }, opened = open?.id === row.id ? open : null, pay = toPay(row), assignable = row.status === 'OPEN' && canAssign(row, role);
        return <Fragment key={row.id}><tr data-current={!!opened || undefined}>
          <td><strong>{t('طلب')} <bdi>{row.code}</bdi></strong><small>{when(date, row.createdAt)}</small></td>
          <td data-label={t('العميل')}>{row.customerName ?? '—'}</td>
          <td className="cell-wide">{t(itemsLine(row))}</td>
          <td data-label={t('منين')}>{row.storeName ?? (row.storePinned ? t('محل متحدد على الخريطة') : t('أي محل قريب'))}</td>
          <td data-label={t('المندوب')}>{row.rider ? t(row.rider.name) : '—'}</td>
          <td data-label={t('الفاتورة')}>{row.receiptPiasters !== null ? <bdi>{t('{receipt} من {max}', { receipt: money(row.receiptPiasters), max: money(row.maxGoodsPiasters) })}</bdi> : '—'}<small>{pay.exact ? t('العميل يدفع') : t('لحد')} <bdi>{money(pay.piasters)}</bdi></small></td>
          <td><Badge tone={state.tone}>{t(state.label)}</Badge>{row.requestedGoodsPiasters !== null && <small><Badge tone="warning">{t('مستني رد العميل على زيادة الحد')}</Badge></small>}{row.refusedAt && <small><Badge tone="warning">{t('العميل رفض المشتريات')}</Badge></small>}</td>
          <td className="cell-actions">{assignable && !opened && <button className="primary" disabled={desk.busy} aria-label={t('عيّن مندوب لطلب {code}', { code: row.code })} onClick={() => { setAssigning(row.id); read(() => detail(row.id)); }}>{t('عيّن مندوب')}</button>}
            <RowOpen open={!!opened} disabled={desk.busy} label={opened ? t('إخفاء التفاصيل') : t('التفاصيل والفاتورة') + ' • ' + row.code} onClick={() => { setAssigning(''); if (opened) setOpen(null); else read(() => detail(row.id)); }} /></td></tr>
          {opened && <tr className="row-detail"><td colSpan={8}><Detail key={`${opened.id}:${assigning === row.id}`} session={session} row={opened} role={role} desk={desk} reload={reload} regionId={regionId} assign={assigning === row.id} /></td></tr>}</Fragment>; })}</tbody></table></div>}
    <PausedCustomers session={session} desk={desk} regionId={regionId} />
  </>;
}

/** D19: customers whose new orders are paused after a confirmed refusal; support lifts the pause with a reason (audited). */
function PausedCustomers({ session, desk, regionId }: { session: WebSession; desk: ReturnType<typeof useRecovery>; regionId: string }) {
  const { t, date } = useI18n(), asking = useAsk();
  const [rows, setRows] = useState<{ id: string; displayName: string; orderingPausedAt: string; orderingPausedReason: string }[] | null>(null);
  const load = useCallback(async () => setRows(await session.request(`live/regions/${encodeURIComponent(regionId)}/paused-customers`)), [session, regionId]);
  // Read on its own, not through the desk: a child's effect runs first, and the desk takes one read at a time, so this
  // read used to take the slot of the requests list and the list stayed empty until the next refresh.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load().catch(() => {}); }, [regionId]);
  if (!rows?.length) return null;
  return <section className="stops-card"><h2>{t('عملاء طلباتهم الجديدة متوقفة')}</h2>
    <ul className="line-items asked">{rows.map(c => <li key={c.id}><span><strong>{c.displayName}</strong><small>{when(date, c.orderingPausedAt)}</small></span>
      <button disabled={desk.busy || desk.uncertain} onClick={() => asking.open({ id: c.id, field: 'note', label: t('ليه هتفك الإيقاف؟ (هيتسجل في سجل التعديلات)'), submit: t('فك الإيقاف'), send: reason => desk.send(`live/customers/${encodeURIComponent(c.id)}/unpause`, { reason }, t('العميل يقدر يطلب تاني.'), load) })}>{t('فك الإيقاف')}</button>
      <AskForm asking={asking} id={c.id} busy={desk.busy || desk.uncertain} /></li>)}</ul>
  </section>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('اطلب أي حاجة')} roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <>
    <PageHead title={t('طلبات «اطلب أي حاجة»')} more={<><p>{t('المندوب بيشتري بفلوسه. التوصيل سعره ثابت، والمشتريات حسب الفاتورة وفي حدود اللي العميل حدده.')}</p><p>{t('الطلب اللي فيه حاجة ممنوعة المندوب بيرفضه ويبلّغ، وبيظهر هنا ملغي بالسبب.')}</p></>}>{t('العميل بيكتب اللي محتاجه، والمندوب بيشتريه ويصوّر الفاتورة.')}</PageHead>
    <RegionScope session={session} expired={expired}>{regionId => <Requests session={session} expired={expired} regionId={regionId} />}</RegionScope>
  </>}</SessionGate>;
}
