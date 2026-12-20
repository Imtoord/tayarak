'use client';
import { useI18n, useT } from '../../l10n/provider';
import { Fragment, useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, newRider, parseNewRiders, parseRiders, readRiders, riderChanges, type RiderProfile, riderStates, unscaled, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RiderPerformancePanel from '../rider-performance-panel';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';
import RiderPhoto from '../rider-photo';
import { Select } from '../select';

type Filter = 'ALL' | 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
function Riders({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, money } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [fresh, setFresh] = useState<{ id: string; displayName: string }[]>([]), [rows, setRows] = useState<RiderProfile[] | null>(null), [open, setOpen] = useState(''), [shownPerformance, setShownPerformance] = useState(''), [filter, setFilter] = useState<Filter>('ALL'), [detail, setDetail] = useState('');
  const load = useCallback(async () => { setRows(null); setOpen(''); setShownPerformance(''); const scope = `regionId=${encodeURIComponent(region)}`; setFresh(parseNewRiders(await session.request(`admin/riders/without-profile?${scope}`))); setRows(parseRiders(await readRiders(session, region))); }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const shown = rows?.filter(row => filter === 'ALL' || row.status === filter);
  return <><PageHead title={t('ملفات المندوبين')} actions={<button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('المندوب المتوقف بيكمل رحلته ومش بياخد عروض جديدة. الموقوف من الإدارة بيقف فورًا، حتى لو معاه طلبات.')}</PageHead>
    <div className="filter-row"><Segments<Filter> label={t('حالة المندوب')} value={filter} onChange={setFilter} options={[{ value: 'ALL', label: t('الكل') }, ...Object.entries(riderStates).map(([value, state]) => ({ value: value as Filter, label: t(state.label) }))]} /></div>
    <RecoveryStatus {...desk} />{!rows && desk.busy && <Skeleton />}{shown && !shown.length && <Empty title={rows?.length ? t('مفيش مندوبين بالحالة دي') : t('المنطقة لسه مفيهاش مندوبين')}>{rows?.length ? undefined : t('اعمل حساب المندوب الأول، وبعدها كمّل ملفه من هنا.')}</Empty>}
    {rows && fresh.length > 0 && <section className="panel"><h3>{t('حسابات جديدة محتاجة ملف')}</h3><p>{t('المندوب مش هياخد عروض غير لما تحدد مركبته وحدوده.')}</p>{fresh.map(person => <div className="branch-list" key={person.id}>{open === person.id ? <EditForm submit={t('حفظ ملف {displayName}', { displayName: person.displayName })} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send('admin/riders', riderChanges(newRider(person.id, region), values, reason), t('ملف المندوب اتعمل.'), load, 'PUT')}>
      <label>{t('الحالة')}<Select name="status" defaultValue="ACTIVE">{Object.entries(riderStates).map(([value, state]) => <option key={value} value={value}>{t(state.label)}</option>)}</Select></label>
      <label>{t('المركبة')}<Select name="vehicleType" required defaultValue=""><option value="" disabled>{t('اختار المركبة')}</option>{Object.entries(vehicleKinds).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</Select></label>
      <label>{t('كشف العمولة')}<Select name="settlementCycle" defaultValue="WEEKLY"><option value="WEEKLY">{t('أسبوعي')}</option><option value="MONTHLY">{t('شهري')}</option></Select></label>
      <Field name="weight" label={t('أقصى وزن بالكيلو')} /><Field name="volume" label={t('أقصى حجم باللتر')} /><Field name="cash" label={t('حد الكاش بالجنيه')} hint={t('أقصى بضاعة يدفعها من معاه')} /><Field name="maxOrders" label={t('أقصى طلبات (اختياري)')} required={false} hint={t('فاضي يعني حد المنطقة')} /></EditForm> : <button disabled={locked} onClick={() => setOpen(person.id)}>{t('عمل ملف لـ {displayName}', { displayName: person.displayName })}</button>}</div>)}</section>}
    {rows && rows.length > 0 && <section className="kpis" aria-label={t('أرقام المندوبين')}><article className="kpi"><span>{t('مندوبين شغالين')}</span><strong>{rows.filter(row => row.status === 'ACTIVE').length}</strong></article>
      <article className="kpi"><span>{t('متصلين دلوقتي')}</span><strong>{rows.filter(row => row.online).length}</strong></article>
      <article className="kpi" data-hot={rows.some(row => row.waitingPhotoId) || undefined}><span>{t('صور مستنية مراجعة')}</span><strong>{rows.filter(row => row.waitingPhotoId).length}</strong></article>
      <article className="kpi"><span>{t('معاهم طلبات دلوقتي')}</span><strong>{rows.filter(row => row.activeMasterOrderCount > 0).length}</strong></article></section>}
    {!!shown?.length && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('ملفات المندوبين')}</caption><thead><tr><th scope="col">{t('المندوب')}</th><th scope="col">{t('المركبة')}</th><th scope="col">{t('الحالة')}</th><th scope="col">{t('طلبات معاه دلوقتي')}</th><th scope="col">{t('حد الكاش')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
      <tbody>{shown.map(row => { const opened = detail === row.id; return <Fragment key={`${row.id}:${row.operationVersion}`}><tr data-current={opened || undefined}>
        <td className="cell-wide"><strong>{row.displayName ?? t('مندوب')}</strong>{row.waitingPhotoId && <Badge tone="warning">{t('صورة جديدة')}</Badge>}</td>
        <td>{t(vehicleKinds[row.vehicleType])}</td>
        <td><Badge tone={riderStates[row.status].tone}>{t(riderStates[row.status].label)}</Badge> <Badge tone={row.online ? 'success' : 'neutral'}>{row.online ? t('متصل') : t('مش متصل')}</Badge></td>
        <td>{row.activeMasterOrderCount}</td><td>{row.cashLimitPiasters === null ? '—' : <bdi>{money(row.cashLimitPiasters)}</bdi>}</td>
        <td className="cell-actions">{row.waitingPhotoId && !opened ? <button className="primary" onClick={() => setDetail(row.id)}>{t('راجع الصورة')}</button> : <button aria-expanded={opened} aria-label={t('تفاصيل {name}', { name: row.displayName ?? t('مندوب') })} onClick={() => setDetail(opened ? '' : row.id)}><Icon name="chevron" /></button>}</td></tr>
        {opened && <tr className="row-detail"><td colSpan={6}>{<article className="case-card" key={`${row.id}:${row.operationVersion}`}><header><div><h3>{row.displayName ?? t('مندوب')}</h3><p>{t('{vehicle} • {online}', { vehicle: vehicleKinds[row.vehicleType], online: row.online ? t('متصل') : t('مش متصل') })}</p></div><Badge tone={riderStates[row.status].tone}>{t(riderStates[row.status].label)}</Badge></header>
      <RiderPhoto session={session} rider={row} desk={desk} reload={load} />
      <dl className="finance-balances"><div><dt>{t('طلبات معاه دلوقتي')}</dt><dd>{row.activeMasterOrderCount}</dd></div><div><dt>{t('الحمولة')}</dt><dd>{t('{weight} كجم • {volume} لتر', { weight: unscaled(row.capacityWeightGrams, 1000) || '—', volume: unscaled(row.capacityVolumeCm3, 1000) || '—' })}</dd></div><div><dt>{t('حد الكاش')}</dt><dd>{row.cashLimitPiasters === null ? '—' : money(row.cashLimitPiasters)}</dd></div><div><dt>{t('كشف العمولة')}</dt><dd>{row.settlementCycle === 'MONTHLY' ? t('شهري') : t('أسبوعي')}</dd></div></dl>
      {open === row.id ? <EditForm submit={t('حفظ الملف')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send('admin/riders', riderChanges(row, values, reason), t('ملف المندوب اتحفظ.'), load, 'PUT')}>
        <label>{t('الحالة')}<Select name="status" defaultValue={row.status}>{Object.entries(riderStates).map(([value, state]) => <option key={value} value={value}>{t(state.label)}</option>)}</Select></label>
        <label>{t('المركبة')}<Select name="vehicleType" defaultValue={row.vehicleType}>{Object.entries(vehicleKinds).map(([value, label]) => <option key={value} value={value} disabled={row.activeMasterOrderCount > 0 && value !== row.vehicleType}>{t(label)}</option>)}</Select>{row.activeMasterOrderCount > 0 && <small>{t('المركبة مش بتتغير ومعاه طلبات.')}</small>}</label>
        <label>{t('كشف العمولة')}<Select name="settlementCycle" defaultValue={row.settlementCycle}><option value="WEEKLY">{t('أسبوعي')}</option><option value="MONTHLY">{t('شهري')}</option></Select></label>
        <Field name="weight" label={t('أقصى وزن بالكيلو')} value={unscaled(row.capacityWeightGrams, 1000)} /><Field name="volume" label={t('أقصى حجم باللتر')} value={unscaled(row.capacityVolumeCm3, 1000)} /><Field name="cash" label={t('حد الكاش بالجنيه')} value={unscaled(row.cashLimitPiasters, 100)} hint={t('أقصى بضاعة يدفعها من معاه')} /><Field name="maxOrders" label={t('أقصى طلبات (اختياري)')} value={unscaled(row.maxOrdersOverride, 1)} required={false} hint={t('فاضي يعني حد المنطقة')} /></EditForm> : <button disabled={locked} onClick={() => setOpen(row.id)}>{t('تعديل ملف {name}', { name: row.displayName ?? t('المندوب') })}</button>}
      <button aria-expanded={shownPerformance === row.id} onClick={() => setShownPerformance(shownPerformance === row.id ? '' : row.id)}>{shownPerformance === row.id ? t('إخفاء الأداء') : t('الأداء والتقييم')}</button>
      {shownPerformance === row.id && <RiderPerformancePanel session={session} region={region} riderId={row.id} expired={expired} />}</article>}</td></tr>}</Fragment>; })}</tbody></table></div>}
  </>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('المندوبين')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Riders session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
