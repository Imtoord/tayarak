'use client';
import { type I18n, useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { anythingFilters, anythingStates, type AnythingRow, canAssign, canCancel, cancelledByLabels, cancelWarning, eligibleRiders, eventLabels, itemsLine, parseAnything, parseAnythingList, toPay } from '../anything.mjs';
import { readRiders, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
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

function Detail({ session, row, role, desk, reload, regionId }: { session: WebSession; row: AnythingRow; role: string; desk: ReturnType<typeof useRecovery>; reload: () => Promise<void>; regionId: string }) {
  const { t, money, date } = useI18n();
  const [riders, setRiders] = useState<Rider[] | null>(null), [rider, setRider] = useState(''), [reason, setReason] = useState(''), [mode, setMode] = useState<'' | 'assign' | 'cancel' | 'refusal'>(''), [ticket, setTicket] = useState('');
  const locked = desk.busy || desk.uncertain, pay = toPay(row);
  const openAssign = () => { setMode('assign'); setReason(''); desk.read(async () => setRiders(eligibleRiders(await readRiders<Rider>(session, regionId), row))); };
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
  const [status, setStatus] = useState(''), [rows, setRows] = useState<AnythingRow[] | null>(null), [open, setOpen] = useState<AnythingRow | null>(null), [closed, setClosed] = useState(false);
  const role = session.actor?.role ?? '';
  const load = useCallback(async (next = status) => {
    setRows(parseAnythingList(await session.request(`anything/regions/${encodeURIComponent(regionId)}/orders${next ? `?status=${next}` : ''}`)));
    setClosed(false);
  }, [session, regionId, status]);
  const detail = useCallback(async (id: string) => setOpen(parseAnything(await session.request(`anything/orders/${encodeURIComponent(id)}`))), [session]);
  const reload = useCallback(async () => { await load(); if (open) await detail(open.id); }, [load, detail, open]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load('')); }, [regionId]);
  useEffect(() => { const timer = setInterval(() => { if (document.visibilityState === 'visible' && !desk.busy) void load().catch(() => setClosed(true)); }, 60000); return () => clearInterval(timer); }, [load, desk.busy]);
  return <>
    <div className="portal-controls"><Segments label={t('حالة الطلب')} value={status} disabled={desk.busy} options={anythingFilters} onChange={next => { setStatus(next); setOpen(null); read(() => load(next)); }} /><button disabled={desk.busy} onClick={() => read(reload)}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button></div>
    <RecoveryStatus {...desk} />
    {closed && <p className="small-note">{t('آخر تحديث تلقائي مانجحش؛ البيانات ممكن تكون قديمة.')}</p>}
    {!rows && desk.busy && <Skeleton />}
    {rows && !rows.length && <Empty title={t('مفيش طلبات هنا')}>{t('الطلبات بتظهر هنا لما العميل يأكّد، والخدمة مفتوحة بس في المناطق اللي المالك فعّلها.')}</Empty>}
    <div className="case-grid">{rows?.map(row => { const state = anythingStates[row.status] ?? { label: row.status, tone: 'neutral' as const }, opened = open?.id === row.id ? open : null, pay = toPay(row);
      return <article className="case-card" key={row.id}>
        <header><div><h3>{t('طلب')} <bdi>{row.code}</bdi></h3><p>{when(date, row.createdAt)}{row.rider && ` • ${t(row.rider.name)}`}</p></div><Badge tone={state.tone}>{t(state.label)}</Badge></header>
        <p>{t(itemsLine(row))}</p>
        <p className="case-total"><span>{pay.exact ? t('العميل يدفع') : t('لحد')}</span><bdi>{money(pay.piasters)}</bdi></p>
        {row.requestedGoodsPiasters !== null && <Badge tone="warning">{t('مستني رد العميل على زيادة الحد')}</Badge>}
        {opened && <Detail session={session} row={opened} role={role} desk={desk} reload={reload} regionId={regionId} />}
        {row.refusedAt && <Badge tone="warning">{t('العميل رفض المشتريات')}</Badge>}
        <button disabled={desk.busy} aria-expanded={!!opened} onClick={() => opened ? setOpen(null) : read(() => detail(row.id))}>{opened ? t('إخفاء التفاصيل') : t('التفاصيل والفاتورة')}</button>
      </article>; })}</div>
    <PausedCustomers session={session} desk={desk} regionId={regionId} />
  </>;
}

/** D19: customers whose new orders are paused after a confirmed refusal; support lifts the pause with a reason (audited). */
function PausedCustomers({ session, desk, regionId }: { session: WebSession; desk: ReturnType<typeof useRecovery>; regionId: string }) {
  const { t, date } = useI18n();
  const [rows, setRows] = useState<{ id: string; displayName: string; orderingPausedAt: string; orderingPausedReason: string }[] | null>(null);
  const load = useCallback(async () => setRows(await session.request(`live/regions/${encodeURIComponent(regionId)}/paused-customers`)), [session, regionId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { desk.read(load); }, [regionId]);
  if (!rows?.length) return null;
  return <section className="stops-card"><h2>{t('عملاء طلباتهم الجديدة متوقفة')}</h2>
    <ul>{rows.map(c => <li key={c.id}><span>{c.displayName} • {when(date, c.orderingPausedAt)}</span>
      <button disabled={desk.busy || desk.uncertain} onClick={() => { const reason = window.prompt(t('ليه هتفك الإيقاف؟ (هيتسجل في سجل التعديلات)')); if (reason?.trim()) desk.send(`live/customers/${encodeURIComponent(c.id)}/unpause`, { reason: reason.trim() }, t('العميل يقدر يطلب تاني.'), load); }}>{t('فك الإيقاف')}</button></li>)}</ul>
  </section>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('اطلب أي حاجة')} roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <>
    <PageHead title={t('طلبات «اطلب أي حاجة»')}>{t('العميل بيكتب اللي محتاجه، والمندوب بيشتريه بفلوسه ويصوّر الفاتورة. التوصيل سعره ثابت، والمشتريات حسب الفاتورة وفي حدود اللي العميل حدده.')}</PageHead>
    <RegionScope session={session} expired={expired}>{regionId => <Requests session={session} expired={expired} regionId={regionId} />}</RegionScope>
  </>}</SessionGate>;
}
