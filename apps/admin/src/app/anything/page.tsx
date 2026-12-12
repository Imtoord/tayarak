'use client';
import { useCallback, useEffect, useState } from 'react';
import { anythingFilters, anythingStates, type AnythingRow, canAssign, canCancel, cancelledByLabels, cancelWarning, eligibleRiders, eventLabels, itemsLine, parseAnything, parseAnythingList, toPay } from '../anything.mjs';
import { readRiders, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { egp, type WebSession } from '../web-session.mjs';

type Rider = { id: string; displayName?: string; vehicleType: string; status: string; online: boolean };
const cairo = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' });
const when = (iso: string | null) => (iso && Number.isFinite(Date.parse(iso)) ? cairo.format(new Date(iso)) : '');

/** The receipt photo is private: read with the session, shown from memory. */
function Receipt({ session, id }: { session: WebSession; id: string }) {
  const [url, setUrl] = useState(''), [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true, made = '';
    session.request<Blob>(`anything/orders/${encodeURIComponent(id)}/receipt-image`, { asPicture: true }).then(blob => { if (live) { made = URL.createObjectURL(blob); setUrl(made); } }, () => { if (live) setFailed(true); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [session, id]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <a href={url} target="_blank" rel="noreferrer"><img className="receipt-photo" src={url} alt="صورة فاتورة المندوب" /></a> : <p className="small-note">{failed ? 'الصورة مش متاحة.' : 'جاري تحميل الصورة…'}</p>;
}

function Detail({ session, row, role, desk, reload, regionId }: { session: WebSession; row: AnythingRow; role: string; desk: ReturnType<typeof useRecovery>; reload: () => Promise<void>; regionId: string }) {
  const [riders, setRiders] = useState<Rider[] | null>(null), [rider, setRider] = useState(''), [reason, setReason] = useState(''), [mode, setMode] = useState<'' | 'assign' | 'cancel'>('');
  const locked = desk.busy || desk.uncertain, pay = toPay(row);
  const openAssign = () => { setMode('assign'); setReason(''); desk.read(async () => setRiders(eligibleRiders(await readRiders<Rider>(session, regionId), row))); };
  return <div className="anything-detail">
    <ul className="line-items" aria-label="الطلب">{row.items.map((line, index) => <li key={index}><span className={line.unavailable ? 'struck' : ''}>{line.text} × {line.qty}</span>{line.unavailable && <Badge tone="warning">مكانش موجود</Badge>}</li>)}</ul>
    {row.notes && <p><strong>ملاحظة العميل:</strong> {row.notes}</p>}
    <dl className="facts">
      <div><dt>منين</dt><dd>{row.storeName ?? (row.storePinned ? 'محل متحدد على الخريطة' : 'أي محل قريب')}</dd></div>
      <div><dt>لفين</dt><dd>{row.destination}</dd></div>
      <div><dt>العميل</dt><dd>{row.customerName ?? '—'}</dd></div>
      <div><dt>المندوب</dt><dd>{row.rider?.name ?? 'لسه'}</dd></div>
      <div><dt>المركبة والمسافة</dt><dd>{vehicleKinds[row.vehicleType] ?? row.vehicleType} • <bdi>{(row.routeMeters / 1000).toFixed(1)}</bdi> كم</dd></div>
    </dl>
    <ul className="line-items" aria-label="الفلوس">
      <li><span>رسوم التوصيل (ثابتة)</span><bdi>{egp(row.feePiasters)}</bdi></li>
      {row.commissionPiasters !== null && <li><span>منها عمولة المنصة</span><bdi>{egp(row.commissionPiasters)}</bdi></li>}
      <li><span>حد المشتريات</span><bdi>{egp(row.maxGoodsPiasters)}</bdi></li>
      {row.requestedGoodsPiasters !== null && <li><span>المندوب طالب يزوّده لـ</span><bdi>{egp(row.requestedGoodsPiasters)}</bdi></li>}
      {row.receiptPiasters !== null && <li><span>الفاتورة</span><bdi>{egp(row.receiptPiasters)}</bdi></li>}
      <li><strong>{pay.exact ? 'العميل يدفع كاش' : 'أقصى ما يدفعه العميل'}</strong><bdi><strong>{egp(pay.piasters)}</strong></bdi></li>
    </ul>
    {row.hasReceiptImage && (row.receiptImageDeletedAt ? <p className="small-note">صورة الفاتورة اتمسحت بعد انتهاء مدة حفظها. المبلغ متسجل زي ما هو.</p> : <Receipt session={session} id={row.id} />)}
    {row.cancelledBy && <p className="warn-text">{cancelledByLabels[row.cancelledBy] ?? row.cancelledBy}{row.cancelReason && `: ${row.cancelReason}`}</p>}
    {!!row.events.length && <ol className="anything-history" aria-label="اللي حصل">{row.events.map((e, index) => <li key={index}><span>{eventLabels[e.kind] ?? e.kind}</span><small>{when(e.createdAt)}</small></li>)}</ol>}
    {mode === 'assign' && <form className="edit-form" onSubmit={event => { event.preventDefault(); desk.send(`anything/orders/${encodeURIComponent(row.id)}/assign`, { riderId: rider, reason: reason.trim(), expectedVersion: row.version }, 'المندوب اتعيّن واتبلغ.', reload); setMode(''); }}>
      <label>المندوب<select value={rider} onChange={event => setRider(event.target.value)} required><option value="">{riders === null ? 'جاري التحميل…' : riders.length ? 'اختار مندوب متصل بنفس المركبة' : 'مفيش مندوب متصل بنفس المركبة'}</option>{riders?.map(r => <option key={r.id} value={r.id}>{r.displayName ?? 'مندوب'}</option>)}</select></label>
      <label>السبب<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
      <div className="button-row"><button className="primary" disabled={locked || !rider || !reason.trim()}>عيّن المندوب</button><button type="button" onClick={() => setMode('')}>رجوع</button></div></form>}
    {mode === 'cancel' && <form className="edit-form" onSubmit={event => { event.preventDefault(); desk.send(`anything/orders/${encodeURIComponent(row.id)}/cancel`, { reason: reason.trim() }, 'الطلب اتلغى، والعميل والمندوب اتبلغوا.', reload); setMode(''); }}>
      {cancelWarning(row) && <p className="warn-text">{cancelWarning(row)}</p>}
      <label>سبب الإلغاء (العميل بيشوفه)<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
      <div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>ألغي الطلب</button><button type="button" onClick={() => setMode('')}>رجوع</button></div></form>}
    {!mode && <div className="button-row">
      {canAssign(row, role) && <button disabled={locked} onClick={openAssign}>عيّن مندوب</button>}
      {canCancel(row) && <button disabled={locked} onClick={() => { setMode('cancel'); setReason(''); }}>إلغاء الطلب</button>}
    </div>}
  </div>;
}

function Requests({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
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
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible' && !desk.busy) void load().catch(() => setClosed(true)); }, 60000); return () => clearInterval(t); }, [load, desk.busy]);
  return <>
    <div className="portal-controls"><Segments label="حالة الطلب" value={status} disabled={desk.busy} options={anythingFilters} onChange={next => { setStatus(next); setOpen(null); read(() => load(next)); }} /><button disabled={desk.busy} onClick={() => read(reload)}><Icon name="refresh" />تحديث</button></div>
    <RecoveryStatus {...desk} />
    {closed && <p className="small-note">آخر تحديث تلقائي مانجحش؛ البيانات ممكن تكون قديمة.</p>}
    {!rows && desk.busy && <Skeleton />}
    {rows && !rows.length && <Empty title="مفيش طلبات هنا">الطلبات بتظهر هنا لما العميل يأكّد، والخدمة مفتوحة بس في المناطق اللي المالك فعّلها.</Empty>}
    <div className="case-grid">{rows?.map(row => { const state = anythingStates[row.status] ?? { label: row.status, tone: 'neutral' as const }, opened = open?.id === row.id ? open : null, pay = toPay(row);
      return <article className="case-card" key={row.id}>
        <header><div><h3>طلب <bdi>{row.code}</bdi></h3><p>{when(row.createdAt)}{row.rider && ` • ${row.rider.name}`}</p></div><Badge tone={state.tone}>{state.label}</Badge></header>
        <p>{itemsLine(row)}</p>
        <p className="case-total"><span>{pay.exact ? 'العميل يدفع' : 'لحد'}</span><bdi>{egp(pay.piasters)}</bdi></p>
        {row.requestedGoodsPiasters !== null && <Badge tone="warning">مستني رد العميل على زيادة الحد</Badge>}
        {opened && <Detail session={session} row={opened} role={role} desk={desk} reload={reload} regionId={regionId} />}
        <button disabled={desk.busy} aria-expanded={!!opened} onClick={() => opened ? setOpen(null) : read(() => detail(row.id))}>{opened ? 'إخفاء التفاصيل' : 'التفاصيل والفاتورة'}</button>
      </article>; })}</div>
  </>;
}

export default function Page() {
  return <SessionGate title="اطلب أي حاجة" roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <>
    <PageHead title="طلبات «اطلب أي حاجة»">العميل بيكتب اللي محتاجه، والمندوب بيشتريه بفلوسه ويصوّر الفاتورة. التوصيل سعره ثابت، والمشتريات حسب الفاتورة وفي حدود اللي العميل حدده.</PageHead>
    <RegionScope session={session} expired={expired}>{regionId => <Requests session={session} expired={expired} regionId={regionId} />}</RegionScope>
  </>}</SessionGate>;
}
