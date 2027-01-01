'use client';
import { fill } from '../../l10n/text.mjs';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { Fragment, useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, type FormValues, readRiders, unscaled, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import { cancelledBy, eventFare, eventLabel, offerStates, parseRideDetail, parseRides, parseRideTariffs, type RideDetail, type RidePage, rideFareExample, rideFilters, rideLine, rideStages, type RideTariff, rideTariffFrom, type StaffRide } from '../rides.mjs';
import SessionGate from '../session-gate';
import { useSharedSession } from '../session-provider';
import { Badge, Empty, Icon, PageHead, RowOpen, Segments, Skeleton, TopBar } from '../ui';
import { useRecovery } from '../use-recovery';
import { type WebSession } from '../web-session.mjs';
import { Select } from '../select';

/** Personal rides (مشوار شخصي): what is happening now, one ride's whole story, and the ride fare. */
const km = (meters: number | null) => meters === null ? '—' : fill('{km} كم', { km: (meters / 1000).toFixed(1) });
type Filter = 'OPEN' | StaffRide['stage'];
type FreeRider = { id: string; displayName: string; vehicleType: string; online: boolean; locationFresh: boolean; activeMasterOrderCount: number; holdsAnything: boolean; status: string };

function RideCard({ ride, session, region, canAct, busy, send, onChanged }: { ride: StaffRide; session: WebSession; region: string; canAct: boolean; busy: boolean; send: ReturnType<typeof useRecovery>['send']; onChanged: () => Promise<void> }) {
  const { t, money, date } = useI18n();
  const [detail, setDetail] = useState<RideDetail | null>(null), [open, setOpen] = useState(false), [mode, setMode] = useState<'' | 'cancel' | 'offer'>(''), [riders, setRiders] = useState<FreeRider[] | null>(null);
  const [reason, setReason] = useState(''), [rider, setRider] = useState(''), [error, setError] = useState('');
  const state = rideStages[ride.stage], openRide = !['COMPLETED', 'CANCELLED'].includes(ride.stage);
  const show = async () => { setError(''); try { setDetail(parseRideDetail(await session.request(`admin/rides/${encodeURIComponent(ride.id)}`))); setOpen(true); } catch { setError(msg('تعذّر تحميل تفاصيل المشوار.')); } };
  const pickRider = async () => { setMode('offer'); setRider(''); setReason(''); try { setRiders((await readRiders<FreeRider>(session, region)).filter(r => r.vehicleType === ride.vehicleType && r.status === 'ACTIVE' && r.online && r.locationFresh && r.activeMasterOrderCount === 0 && !r.holdsAnything)); } catch { setRiders([]); } };
  return <article className="case-card">
    <header><div><h3>{t('مشوار #{code} • {vehicle}', { code: ride.code, vehicle: vehicleKinds[ride.vehicleType as keyof typeof vehicleKinds] ?? ride.vehicleType })}</h3><p>{t('{at} • العميل {name}', { at: date(ride.createdAt, 'dateTime'), name: ride.customerName })}</p></div><Badge tone={ride.needsStaff ? 'danger' : state.tone}>{ride.needsStaff ? t('محتاج تدخل') : t(state.label)}</Badge></header>
    <ul className="line-items"><li><span>{t('من')}</span><bdi>{ride.pickup.text}</bdi></li><li><span>{t('إلى')}</span><bdi>{ride.destination.text}</bdi></li>
      <li><span>{t('الأجرة كاش • المسافة')}</span><bdi>{money(ride.farePiasters)} • {t(km(ride.routeMeters))}</bdi></li>{ride.suggestedFarePiasters !== undefined && ride.suggestedFarePiasters !== ride.farePiasters && <li><span>{t('السعر المقترح')}</span><bdi>{money(ride.suggestedFarePiasters)}</bdi></li>}<li><span>{t('للمندوب • لطيارك')}</span><bdi>{money(ride.farePiasters - ride.commissionPiasters)} • {money(ride.commissionPiasters)}</bdi></li></ul>
    <p>{t(rideLine(ride))}</p>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    <div className="button-row">
      <button disabled={busy} onClick={() => open ? setOpen(false) : void show()} aria-expanded={open}>{open ? t('إخفاء التفاصيل') : t('التفاصيل والسجل')}</button>
      {canAct && ride.stage === 'SEARCHING' && <button className={ride.needsStaff ? 'primary' : undefined} disabled={busy} onClick={() => void pickRider()}>{t('اعرضه على مندوب')}</button>}
      {canAct && openRide && <button disabled={busy} onClick={() => { setMode('cancel'); setReason(''); }}>{t('إلغاء المشوار')}</button>}
    </div>
    {mode === 'cancel' && <form className="edit-form" role="alertdialog" aria-labelledby={`cancel-${ride.id}`} onSubmit={event => { event.preventDefault(); send(`admin/rides/${encodeURIComponent(ride.id)}/cancel`, { reason: reason.trim() }, t('المشوار اتلغى والعميل والمندوب اتبلغوا.'), onChanged); setMode(''); }}>
      <p id={`cancel-${ride.id}`}><strong>{t('تلغي المشوار؟')}</strong> {ride.stage === 'STARTED' ? t('المشوار بدأ فعلًا: مفيش فلوس بتتسجل أو بترجع من هنا، وأي أجرة اتدفعت بإيد تتحل مع خدمة العملاء.') : t('من غير أي رسوم على العميل. المندوب لو معاه المشوار هيتفك منه.')}</p>
      <label>{t('السبب')}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
      <div className="button-row"><button className="primary" disabled={busy || !reason.trim()}>{t('أيوه، الغي المشوار')}</button><button type="button" disabled={busy} onClick={() => setMode('')}>{t('رجوع')}</button></div></form>}
    {mode === 'offer' && <form className="edit-form" onSubmit={event => { event.preventDefault(); send(`admin/rides/${encodeURIComponent(ride.id)}/offers`, { riderId: rider, reason: reason.trim() }, t('المشوار اتعرض على المندوب. لازم هو يقبله.'), onChanged); setMode(''); }}>
      <p className="small-note">{t('بيظهر هنا بس المندوبين الفاضيين المتصلين بموقع حديث وبنفس المركبة. المندوب لازم يقبل بنفسه.')}</p>
      {riders === null ? <Skeleton rows={1} /> : riders.length === 0 ? <p className="small-note" role="note">{t('مفيش مندوب فاضي دلوقتي بالمركبة دي.')}</p> :
        <label>{t('المندوب')}<Select value={rider} onChange={event => setRider(event.target.value)} required><option value="">{t('اختار مندوب')}</option>{riders.map(r => <option key={r.id} value={r.id}>{r.displayName}</option>)}</Select></label>}
      <label>{t('السبب')}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
      <div className="button-row"><button className="primary" disabled={busy || !rider || !reason.trim()}>{t('اعرض المشوار')}</button><button type="button" disabled={busy} onClick={() => setMode('')}>{t('رجوع')}</button></div></form>}
    {open && detail && <div className="report">
      <h4>{t('عروض المشوار')}</h4>{!detail.offers.length ? <p className="small-note">{t('لسه ماتعرضش على حد.')}</p> :
        <div className="table-scroll" role="region" aria-label={t('عروض المشوار')} tabIndex={0}><table><thead><tr><th scope="col">{t('المندوب')}</th><th scope="col">{t('الحالة')}</th><th scope="col">{t('السعر اللي طلبه')}</th><th scope="col">{t('بعده عن الركوب')}</th><th scope="col">{t('الوقت')}</th></tr></thead>
          <tbody>{detail.offers.map(o => <tr key={o.id}><th scope="row">{o.riderName}{o.byStaff ? t(' (من الإدارة)') : ''}</th><td>{t(offerStates[o.state])}</td><td>{o.proposedPiasters ? <bdi>{money(o.proposedPiasters)}</bdi> : '—'}</td><td>{t(km(o.pickupMeters))}</td><td>{date(o.createdAt, 'time')}</td></tr>)}</tbody></table></div>}
      <h4>{t('السجل')}</h4><ol className="line-items">{detail.events.map(e => <li key={e.id}><span>{date(e.createdAt, 'time')}</span><bdi>{t(eventLabel(e.action))}{eventFare(e) !== null && ` • ${money(eventFare(e)!)}`}</bdi></li>)}</ol>
      {detail.cancelledBy && <p className="small-note">{t('لغاه: {by}', { by: cancelledBy[detail.cancelledBy] })}</p>}
    </div>}
  </article>;
}

function Tariffs({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, money, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [data, setData] = useState<{ open: boolean; tariffs: RideTariff[] } | null>(null), [kind, setKind] = useState('MOTORCYCLE'), [editing, setEditing] = useState(false), [draft, setDraft] = useState<RideTariff | null>(null);
  const path = `admin/regions/${encodeURIComponent(region)}`;
  const load = useCallback(async () => { setEditing(false); setDraft(null); setData(parseRideTariffs(await session.request(`${path}/ride-tariffs`))); }, [session, path]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const history = data?.tariffs.filter(tariff => tariff.vehicleType === kind).sort((a, b) => b.version - a.version) ?? [], current = history[0];
  const preview = (values: FormValues) => { try { const body = rideTariffFrom(values, ''); setDraft({ ...body, id: 'draft', vehicleType: kind, version: 0, effectiveFrom: '' }); } catch { setDraft(null); } };
  const shown = draft ?? current;
  return <>
    <p className="small-note">{t('أجرة المشوار منفصلة عن رسوم التوصيل، والمركبة من غير أجرة مش بتظهر للعملاء.')}</p>
    {data && !data.open && <p className="info-note" role="note">{t('المشاوير مقفولة في المنطقة دي. جهّز الأجرة من دلوقتي، وهتظهر لما الخدمة تتفتح.')}</p>}
    <div className="filter-row"><Segments label={t('المركبة')} value={kind} disabled={locked} onChange={value => { setKind(value); setEditing(false); setDraft(null); }} options={Object.entries(vehicleKinds).map(([value, label]) => ({ value, label }))} /></div>
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && <article className="case-card"><header><div><h3>{t('أجرة المشوار')}</h3><p>{current ? t('نسخة {version} • من {at}', { version: current.version, at: date(current.effectiveFrom, 'dateTime') }) : t('المركبة دي لسه ملهاش أجرة مشاوير')}</p></div><Badge tone={current ? 'success' : 'warning'}>{current ? t('محددة') : t('مقفولة للعملاء')}</Badge></header>
      {current && <dl className="finance-balances"><div><dt>{t('فتح العداد')}</dt><dd>{money(current.basePiasters)}</dd></div><div><dt>{t('كل كيلو يبدأ')}</dt><dd>{money(current.perStartedKmPiasters)}</dd></div><div><dt>{t('أقل أجرة')}</dt><dd>{money(current.minPiasters)}</dd></div><div><dt>{t('عمولة طيارك')}</dt><dd>{current.commissionBps / 100}%</dd></div></dl>}
      {editing ? <EditForm submit={t('حفظ نسخة جديدة')} busy={locked} onCancel={() => { setEditing(false); setDraft(null); }} onChange={preview} onSave={(values, reason) => desk.send(`${path}/vehicles/${kind}/ride-tariffs`, rideTariffFrom(values, reason), t('الأجرة الجديدة هتمشي على المشاوير الجديدة.'), load)}>
        <Field name="base" label={t('فتح العداد بالجنيه')} value={unscaled(current?.basePiasters, 100)} /><Field name="perKm" label={t('الكيلو بالجنيه')} value={unscaled(current?.perStartedKmPiasters, 100)} /><Field name="min" label={t('أقل أجرة بالجنيه')} value={unscaled(current?.minPiasters, 100)} /><Field name="commission" label={t('عمولة طيارك %')} value={unscaled(current?.commissionBps, 100)} /></EditForm>
        : <button className="primary" disabled={locked} onClick={() => setEditing(true)}>{current ? t('تغيير الأجرة') : t('إضافة أجرة')}</button>}
      {shown && <div className="table-scroll" role="region" aria-label={t('أمثلة على أجرة المشوار')} tabIndex={0}><table><caption>{draft ? t('أمثلة بالأجرة الجديدة (لسه ما اتحفظتش)') : t('أمثلة بالأجرة الحالية')}</caption><thead><tr><th scope="col">{t('المشوار')}</th><th scope="col">{t('العميل يدفع')}</th><th scope="col">{t('للمندوب')}</th><th scope="col">{t('لطيارك')}</th></tr></thead>
        <tbody>{[2000, 5000, 12000].map(m => { const r = rideFareExample(shown, m); return <tr key={m}><th scope="row">{t('{km} كم', { km: m / 1000 })}</th><td>{money(r.fare)}</td><td>{money(r.rider)}</td><td>{money(r.commission)}</td></tr>; })}</tbody></table></div>}
      {history.length > 1 && <details><summary>{t('النسخ القديمة ({count})', { count: history.length - 1 })}</summary><ul className="line-items">{history.slice(1).map(row => <li key={row.id}><span>{t('نسخة {version} • {at}', { version: row.version, at: date(row.effectiveFrom, 'dateTime') })}</span><bdi>{t('{base} + {perKm}/كم • أقل {min} • {percent}%', { base: money(row.basePiasters), perKm: money(row.perStartedKmPiasters), min: money(row.minPiasters), percent: row.commissionBps / 100 })}</bdi></li>)}</ul></details>}
    </article>}</>;
}

function Rides({ session, expired, region, canAct }: { session: WebSession; expired: () => void; region: string; canAct: boolean }) {
  const { t, money, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain, [opened, setOpened] = useState('');
  const [view, setView] = useState<'RIDES' | 'TARIFF'>('RIDES'), [filter, setFilter] = useState<Filter>('OPEN'), [page, setPage] = useState<RidePage | null>(null), [more, setMore] = useState<StaffRide[]>([]);
  const path = `admin/regions/${encodeURIComponent(region)}/rides`;
  const load = useCallback(async () => { setMore([]); setPage(parseRides(await session.request(`${path}?stage=${filter}`))); }, [session, path, filter]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (view === 'RIDES') read(load); }, [load, view]);
  const older = async () => { const last = more.at(-1)?.id ?? page?.nextBefore; if (!last) return; const next = parseRides(await session.request(`${path}?stage=${filter}&before=${encodeURIComponent(last)}`)); setMore(rows => [...rows, ...next.items]); setPage(p => p && { ...p, nextBefore: next.nextBefore }); };
  const rows = [...(page?.items ?? []), ...more];
  return <>{view === 'RIDES' && <TopBar><button className="icon-button" disabled={desk.busy} aria-label={t('تحديث')} onClick={() => read(load)}><Icon name="refresh" /></button>{canAct && <button disabled={locked} onClick={() => desk.send(`${path}/tick`, {}, t('اتعمل بحث جديد عن مندوبين.'), load)}>{t('دوّر على مندوبين دلوقتي')}</button>}</TopBar>}
    <PageHead title={t('المشاوير')} more={<><p>{t('الأجرة والعمولة بيتسجلوا في دفتر الكاش زي رسوم التوصيل.')}</p><p>{t('أي مشوار اتطلب بيفضل على أجرته. أرقام الأجرة وفتح الخدمة قرار صاحب المشروع، من إعداد {name} في السيرفر.', { name: 'LIVE_RIDE_REGIONS' })}</p></>}>{t('العميل بيطلب مندوب يوصّله، وبيدفع الأجرة كاش في الآخر.')}</PageHead>
    <div className="filter-row"><Segments label={t('العرض')} value={view} disabled={locked} onChange={setView} options={[{ value: 'RIDES', label: t('المشاوير') }, ...(canAct ? [{ value: 'TARIFF' as const, label: t('أجرة المشاوير') }] : [])]} /></div>
    {view === 'TARIFF' ? <Tariffs session={session} expired={expired} region={region} /> : <>
      {page && !page.open && <p className="info-note" role="note">{t('المشاوير مقفولة في المنطقة دي، والعملاء شايفين «الخدمة لسه مش متاحة».')}</p>}
      {page && page.open && !page.dispatchEnabled && <p className="info-note" role="note">{t('توزيع الطلبات مقفول من إعدادات السيرفر، فمفيش مشاوير جديدة بتتعرض على المندوبين.')}</p>}
      {page && <section className="kpis" aria-label={t('ملخص')}><article className="kpi"><span>{t('بتدوّر على مندوب')}</span><strong>{page.counts.searching}</strong></article><article className="kpi" data-hot={page.counts.needsStaff > 0 || undefined}><span>{t('محتاجة تدخل')}</span><strong>{page.counts.needsStaff}</strong></article><article className="kpi"><span>{t('مع مندوب دلوقتي')}</span><strong>{page.counts.inHand}</strong></article></section>}
      <div className="filter-row"><Segments label={t('الحالة')} value={filter} disabled={locked} onChange={setFilter} options={rideFilters} /></div>
      <RecoveryStatus {...desk} />{!page && desk.busy && <Skeleton />}
      {page && !rows.length && <Empty icon="rider" title={t('مفيش مشاوير هنا')} />}
      {rows.length > 0 && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('المشاوير')}</caption><thead><tr><th scope="col">{t('المشوار')}</th><th scope="col">{t('العميل')}</th><th scope="col">{t('من ولفين')}</th><th scope="col">{t('الأجرة')}</th><th scope="col">{t('الحالة')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
        <tbody>{rows.map(ride => { const state = rideStages[ride.stage], open = opened === ride.id; return <Fragment key={`${ride.id}:${ride.version}`}><tr data-current={open || undefined}>
          <td><strong>{t('مشوار #{code}', { code: ride.code })}</strong><small>{t(vehicleKinds[ride.vehicleType as keyof typeof vehicleKinds] ?? ride.vehicleType)} • {date(ride.createdAt, 'dateTime')}</small></td>
          <td data-label={t('العميل')}>{ride.customerName}</td>
          <td className="cell-wide cell-where">{ride.pickup.text}<small>{t('إلى')} {ride.destination.text}</small></td>
          <td data-label={t('الأجرة')}><bdi>{money(ride.farePiasters)}</bdi><small>{t(km(ride.routeMeters))}</small></td>
          <td><Badge tone={ride.needsStaff ? 'danger' : state.tone}>{ride.needsStaff ? t('محتاج تدخل') : t(state.label)}</Badge></td>
          <td className="cell-actions">{ride.needsStaff && !open ? <button className="primary" aria-expanded={false} aria-label={t('تفاصيل مشوار #{code}', { code: ride.code })} onClick={() => setOpened(ride.id)}>{t('افتح')}</button> : <RowOpen open={open} label={t('تفاصيل مشوار #{code}', { code: ride.code })} onClick={() => setOpened(open ? '' : ride.id)} />}</td></tr>
          {open && <tr className="row-detail"><td colSpan={6}><RideCard ride={ride} session={session} region={region} canAct={canAct} busy={locked} send={desk.send} onChanged={load} /></td></tr>}</Fragment>; })}</tbody></table>
        {page?.nextBefore && <div className="table-foot"><button disabled={desk.busy} onClick={() => read(older)}>{t('مشاوير أقدم')}</button></div>}</div>}</>}</>;
}

function WithActor({ session, expired }: { session: WebSession; expired: () => void }) {
  const { actor } = useSharedSession(), canAct = ['ADMIN', 'SUPER_ADMIN'].includes(actor?.role ?? '');
  return <RegionScope session={session} expired={expired}>{region => <Rides session={session} expired={expired} region={region} canAct={canAct} />}</RegionScope>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('المشاوير')} roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <WithActor session={session} expired={expired} />}</SessionGate>; }
