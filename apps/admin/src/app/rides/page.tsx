'use client';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, type FormValues, readRiders, unscaled, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import { cancelledBy, eventLabel, offerStates, parseRideDetail, parseRides, parseRideTariffs, type RideDetail, type RidePage, rideFareExample, rideFilters, rideLine, rideStages, type RideTariff, rideTariffFrom, type StaffRide } from '../rides.mjs';
import SessionGate from '../session-gate';
import { useSharedSession } from '../session-provider';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { egp, type WebSession } from '../web-session.mjs';

/** Personal rides (مشوار شخصي): what is happening now, one ride's whole story, and the ride fare. */
const cairo = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' });
const clock = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', timeStyle: 'short' });
const km = (meters: number | null) => meters === null ? '—' : `${(meters / 1000).toFixed(1)} كم`;
type Filter = 'OPEN' | StaffRide['stage'];
type FreeRider = { id: string; displayName: string; vehicleType: string; online: boolean; locationFresh: boolean; activeMasterOrderCount: number; status: string };

function RideCard({ ride, session, region, canAct, busy, send, onChanged }: { ride: StaffRide; session: WebSession; region: string; canAct: boolean; busy: boolean; send: ReturnType<typeof useRecovery>['send']; onChanged: () => Promise<void> }) {
  const [detail, setDetail] = useState<RideDetail | null>(null), [open, setOpen] = useState(false), [mode, setMode] = useState<'' | 'cancel' | 'offer'>(''), [riders, setRiders] = useState<FreeRider[] | null>(null);
  const [reason, setReason] = useState(''), [rider, setRider] = useState(''), [error, setError] = useState('');
  const state = rideStages[ride.stage], openRide = !['COMPLETED', 'CANCELLED'].includes(ride.stage);
  const show = async () => { setError(''); try { setDetail(parseRideDetail(await session.request(`admin/rides/${encodeURIComponent(ride.id)}`))); setOpen(true); } catch { setError('تعذّر تحميل تفاصيل المشوار.'); } };
  const pickRider = async () => { setMode('offer'); setRider(''); setReason(''); try { setRiders((await readRiders<FreeRider>(session, region)).filter(r => r.vehicleType === ride.vehicleType && r.status === 'ACTIVE' && r.online && r.locationFresh && r.activeMasterOrderCount === 0)); } catch { setRiders([]); } };
  return <article className="case-card">
    <header><div><h3>مشوار #{ride.code} • {vehicleKinds[ride.vehicleType as keyof typeof vehicleKinds] ?? ride.vehicleType}</h3><p>{cairo.format(new Date(ride.createdAt))} • العميل {ride.customerName}</p></div><Badge tone={ride.needsStaff ? 'danger' : state.tone}>{ride.needsStaff ? 'محتاج تدخل' : state.label}</Badge></header>
    <ul className="line-items"><li><span>من</span><bdi>{ride.pickup.text}</bdi></li><li><span>إلى</span><bdi>{ride.destination.text}</bdi></li>
      <li><span>الأجرة كاش • المسافة</span><bdi>{egp(ride.farePiasters)} • {km(ride.routeMeters)}</bdi></li><li><span>للمندوب • لطيارك</span><bdi>{egp(ride.farePiasters - ride.commissionPiasters)} • {egp(ride.commissionPiasters)}</bdi></li></ul>
    <p>{rideLine(ride)}</p>
    {error && <p role="alert" className="portal-error">{error}</p>}
    <div className="button-row">
      <button disabled={busy} onClick={() => open ? setOpen(false) : void show()} aria-expanded={open}>{open ? 'إخفاء التفاصيل' : 'التفاصيل والسجل'}</button>
      {canAct && ride.stage === 'SEARCHING' && <button className={ride.needsStaff ? 'primary' : undefined} disabled={busy} onClick={() => void pickRider()}>اعرضه على مندوب</button>}
      {canAct && openRide && <button disabled={busy} onClick={() => { setMode('cancel'); setReason(''); }}>إلغاء المشوار</button>}
    </div>
    {mode === 'cancel' && <form className="edit-form" role="alertdialog" aria-labelledby={`cancel-${ride.id}`} onSubmit={event => { event.preventDefault(); send(`admin/rides/${encodeURIComponent(ride.id)}/cancel`, { reason: reason.trim() }, 'المشوار اتلغى والعميل والمندوب اتبلغوا.', onChanged); setMode(''); }}>
      <p id={`cancel-${ride.id}`}><strong>تلغي المشوار؟</strong> {ride.stage === 'STARTED' ? 'المشوار بدأ فعلًا: مفيش فلوس بتتسجل أو بترجع من هنا، وأي أجرة اتدفعت بإيد تتحل مع خدمة العملاء.' : 'من غير أي رسوم على العميل. المندوب لو معاه المشوار هيتفك منه.'}</p>
      <label>السبب<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
      <div className="button-row"><button className="primary" disabled={busy || !reason.trim()}>أيوه، الغي المشوار</button><button type="button" disabled={busy} onClick={() => setMode('')}>رجوع</button></div></form>}
    {mode === 'offer' && <form className="edit-form" onSubmit={event => { event.preventDefault(); send(`admin/rides/${encodeURIComponent(ride.id)}/offers`, { riderId: rider, reason: reason.trim() }, 'المشوار اتعرض على المندوب. لازم هو يقبله.', onChanged); setMode(''); }}>
      <p className="small-note">بيظهر هنا بس المندوبين الفاضيين المتصلين بموقع حديث وبنفس المركبة. المندوب لازم يقبل بنفسه.</p>
      {riders === null ? <Skeleton rows={1} /> : riders.length === 0 ? <p className="small-note" role="note">مفيش مندوب فاضي دلوقتي بالمركبة دي.</p> :
        <label>المندوب<select value={rider} onChange={event => setRider(event.target.value)} required><option value="">اختار مندوب</option>{riders.map(r => <option key={r.id} value={r.id}>{r.displayName}</option>)}</select></label>}
      <label>السبب<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
      <div className="button-row"><button className="primary" disabled={busy || !rider || !reason.trim()}>اعرض المشوار</button><button type="button" disabled={busy} onClick={() => setMode('')}>رجوع</button></div></form>}
    {open && detail && <div className="report">
      <h4>العروض</h4>{!detail.offers.length ? <p className="small-note">لسه ماتعرضش على حد.</p> :
        <div className="table-scroll" role="region" aria-label="عروض المشوار" tabIndex={0}><table><thead><tr><th scope="col">المندوب</th><th scope="col">الحالة</th><th scope="col">بعده عن الركوب</th><th scope="col">الوقت</th></tr></thead>
          <tbody>{detail.offers.map(o => <tr key={o.id}><th scope="row">{o.riderName}{o.byStaff ? ' (من الإدارة)' : ''}</th><td>{offerStates[o.state]}</td><td>{km(o.pickupMeters)}</td><td>{clock.format(new Date(o.createdAt))}</td></tr>)}</tbody></table></div>}
      <h4>السجل</h4><ol className="line-items">{detail.events.map(e => <li key={e.id}><span>{clock.format(new Date(e.createdAt))}</span><bdi>{eventLabel(e.action)}</bdi></li>)}</ol>
      {detail.cancelledBy && <p className="small-note">لغاه: {cancelledBy[detail.cancelledBy]}</p>}
    </div>}
  </article>;
}

function Tariffs({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [data, setData] = useState<{ open: boolean; tariffs: RideTariff[] } | null>(null), [kind, setKind] = useState('MOTORCYCLE'), [editing, setEditing] = useState(false), [draft, setDraft] = useState<RideTariff | null>(null);
  const path = `admin/regions/${encodeURIComponent(region)}`;
  const load = useCallback(async () => { setEditing(false); setDraft(null); setData(parseRideTariffs(await session.request(`${path}/ride-tariffs`))); }, [session, path]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const history = data?.tariffs.filter(t => t.vehicleType === kind).sort((a, b) => b.version - a.version) ?? [], current = history[0];
  const preview = (values: FormValues) => { try { const body = rideTariffFrom(values, ''); setDraft({ ...body, id: 'draft', vehicleType: kind, version: 0, effectiveFrom: '' }); } catch { setDraft(null); } };
  const shown = draft ?? current;
  return <>
    <p className="small-note">أجرة المشوار منفصلة عن رسوم التوصيل. أي مشوار اتطلب بيفضل على أجرته. المركبة من غير أجرة مش بتظهر للعملاء في المشاوير. الأرقام دي قرار صاحب المشروع (D18).</p>
    {data && !data.open && <p className="portal-error" role="note">المشاوير مقفولة في المنطقة دي (LIVE_RIDE_REGIONS). تقدر تجهّز الأجرة من دلوقتي، ومش هتظهر لحد ما الخدمة تتفتح.</p>}
    <div className="filter-row"><Segments label="المركبة" value={kind} disabled={locked} onChange={value => { setKind(value); setEditing(false); setDraft(null); }} options={Object.entries(vehicleKinds).map(([value, label]) => ({ value, label }))} /></div>
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && <article className="case-card"><header><div><h3>أجرة المشوار</h3><p>{current ? `نسخة ${current.version} • من ${cairo.format(new Date(current.effectiveFrom))}` : 'المركبة دي لسه ملهاش أجرة مشاوير'}</p></div><Badge tone={current ? 'success' : 'warning'}>{current ? 'محددة' : 'مقفولة للعملاء'}</Badge></header>
      {current && <dl className="finance-balances"><div><dt>فتح العداد</dt><dd>{egp(current.basePiasters)}</dd></div><div><dt>كل كيلو يبدأ</dt><dd>{egp(current.perStartedKmPiasters)}</dd></div><div><dt>أقل أجرة</dt><dd>{egp(current.minPiasters)}</dd></div><div><dt>عمولة طيارك</dt><dd>{current.commissionBps / 100}%</dd></div></dl>}
      {editing ? <EditForm submit="حفظ نسخة جديدة" busy={locked} onCancel={() => { setEditing(false); setDraft(null); }} onChange={preview} onSave={(values, reason) => desk.send(`${path}/vehicles/${kind}/ride-tariffs`, rideTariffFrom(values, reason), 'الأجرة الجديدة هتمشي على المشاوير الجديدة.', load)}>
        <Field name="base" label="فتح العداد بالجنيه" value={unscaled(current?.basePiasters, 100)} /><Field name="perKm" label="الكيلو بالجنيه" value={unscaled(current?.perStartedKmPiasters, 100)} /><Field name="min" label="أقل أجرة بالجنيه" value={unscaled(current?.minPiasters, 100)} /><Field name="commission" label="عمولة طيارك %" value={unscaled(current?.commissionBps, 100)} /></EditForm>
        : <button className="primary" disabled={locked} onClick={() => setEditing(true)}>{current ? 'تغيير الأجرة' : 'إضافة أجرة'}</button>}
      {shown && <div className="table-scroll" role="region" aria-label="أمثلة على أجرة المشوار" tabIndex={0}><table><caption>{draft ? 'أمثلة بالأجرة الجديدة (لسه ما اتحفظتش)' : 'أمثلة بالأجرة الحالية'}</caption><thead><tr><th scope="col">المشوار</th><th scope="col">العميل يدفع</th><th scope="col">للمندوب</th><th scope="col">لطيارك</th></tr></thead>
        <tbody>{[2000, 5000, 12000].map(m => { const r = rideFareExample(shown, m); return <tr key={m}><th scope="row">{m / 1000} كم</th><td>{egp(r.fare)}</td><td>{egp(r.rider)}</td><td>{egp(r.commission)}</td></tr>; })}</tbody></table></div>}
      {history.length > 1 && <details><summary>النسخ القديمة ({history.length - 1})</summary><ul className="line-items">{history.slice(1).map(row => <li key={row.id}><span>نسخة {row.version} • {cairo.format(new Date(row.effectiveFrom))}</span><bdi>{egp(row.basePiasters)} + {egp(row.perStartedKmPiasters)}/كم • أقل {egp(row.minPiasters)} • {row.commissionBps / 100}%</bdi></li>)}</ul></details>}
    </article>}</>;
}

function Rides({ session, expired, region, canAct }: { session: WebSession; expired: () => void; region: string; canAct: boolean }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [view, setView] = useState<'RIDES' | 'TARIFF'>('RIDES'), [filter, setFilter] = useState<Filter>('OPEN'), [page, setPage] = useState<RidePage | null>(null), [more, setMore] = useState<StaffRide[]>([]);
  const path = `admin/regions/${encodeURIComponent(region)}/rides`;
  const load = useCallback(async () => { setMore([]); setPage(parseRides(await session.request(`${path}?stage=${filter}`))); }, [session, path, filter]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (view === 'RIDES') read(load); }, [load, view]);
  const older = async () => { const last = more.at(-1)?.id ?? page?.nextBefore; if (!last) return; const next = parseRides(await session.request(`${path}?stage=${filter}&before=${encodeURIComponent(last)}`)); setMore(rows => [...rows, ...next.items]); setPage(p => p && { ...p, nextBefore: next.nextBefore }); };
  const rows = [...(page?.items ?? []), ...more];
  return <><PageHead title="المشاوير" actions={view === 'RIDES' && <>{canAct && <button disabled={locked} onClick={() => desk.send(`${path}/tick`, {}, 'اتعمل بحث جديد عن مندوبين.', load)}>دوّر على مندوبين دلوقتي</button>}<button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" />تحديث</button></>}>
      المشوار الشخصي: العميل بيطلب مندوب يوصّله من مكان لمكان، وبيدفع الأجرة كاش في الآخر. الأجرة والعمولة بيتسجلوا في دفتر الكاش زي رسوم التوصيل.</PageHead>
    <div className="filter-row"><Segments label="العرض" value={view} disabled={locked} onChange={setView} options={[{ value: 'RIDES', label: 'المشاوير' }, ...(canAct ? [{ value: 'TARIFF' as const, label: 'أجرة المشاوير' }] : [])]} /></div>
    {view === 'TARIFF' ? <Tariffs session={session} expired={expired} region={region} /> : <>
      {page && !page.open && <p className="portal-error" role="note">المشاوير مقفولة في المنطقة دي: العملاء شايفين «الخدمة لسه مش متاحة». بتتفتح بقرار صاحب المشروع (D18) من إعداد LIVE_RIDE_REGIONS.</p>}
      {page && page.open && !page.dispatchEnabled && <p className="portal-error" role="note">توزيع الطلبات مقفول (LOGISTICS_DISPATCH_ENABLED)، فمفيش مشاوير جديدة بتتعرض على المندوبين.</p>}
      {page && <dl className="finance-balances" aria-label="ملخص"><div><dt>بتدوّر على مندوب</dt><dd>{page.counts.searching}</dd></div><div><dt>محتاجة تدخل</dt><dd>{page.counts.needsStaff}</dd></div><div><dt>مع مندوب دلوقتي</dt><dd>{page.counts.inHand}</dd></div></dl>}
      <div className="filter-row"><Segments label="الحالة" value={filter} disabled={locked} onChange={setFilter} options={rideFilters} /></div>
      <RecoveryStatus {...desk} />{!page && desk.busy && <Skeleton />}
      {page && !rows.length && <Empty title="مفيش مشاوير هنا" />}
      <section className="statement-layout" aria-label="المشاوير">{rows.map(ride => <RideCard key={`${ride.id}:${ride.version}`} ride={ride} session={session} region={region} canAct={canAct} busy={locked} send={desk.send} onChanged={load} />)}</section>
      {page?.nextBefore && <button disabled={desk.busy} onClick={() => read(older)}>مشاوير أقدم</button>}</>}</>;
}

function WithActor({ session, expired }: { session: WebSession; expired: () => void }) {
  const { actor } = useSharedSession(), canAct = ['ADMIN', 'SUPER_ADMIN'].includes(actor?.role ?? '');
  return <RegionScope session={session} expired={expired}>{region => <Rides session={session} expired={expired} region={region} canAct={canAct} />}</RegionScope>;
}
export default function Page() { return <SessionGate title="المشاوير" roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <WithActor session={session} expired={expired} />}</SessionGate>; }
