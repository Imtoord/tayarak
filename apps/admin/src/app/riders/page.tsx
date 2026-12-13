'use client';
import { useI18n, useT } from '../../l10n/provider';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, newRider, parseNewRiders, parseRiders, readRiders, riderChanges, type RiderProfile, riderStates, unscaled, vehicleKinds } from '../management.mjs';
import { Waiting } from '../product-picture';
import RecoveryStatus from '../recovery-status';
import RiderPerformancePanel from '../rider-performance-panel';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';
import RiderPhoto from '../rider-photo';

type Filter = 'ALL' | 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';

/**
 * The poster's إدارة الطيارين: the rider with his photo, his state, his orders and his rating, under a red «إضافة
 * طيار». The list response carries no order count and no rating, so those two columns stand empty and say so; the
 * real rating is in the performance panel behind «…», which is also where the profile, the photo and the editing live.
 */
function Riders({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, money, number } = useI18n();
  const router = useRouter();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [fresh, setFresh] = useState<{ id: string; displayName: string }[]>([]), [rows, setRows] = useState<RiderProfile[] | null>(null), [open, setOpen] = useState(''), [shownPerformance, setShownPerformance] = useState(''), [filter, setFilter] = useState<Filter>('ALL');
  const load = useCallback(async () => { setRows(null); setOpen(''); setShownPerformance(''); const scope = `regionId=${encodeURIComponent(region)}`; setFresh(parseNewRiders(await session.request(`admin/riders/without-profile?${scope}`))); setRows(parseRiders(await readRiders(session, region))); }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const shown = rows?.filter(row => filter === 'ALL' || row.status === filter);
  return <>
    <PageHead title={rows ? t('الطيارين ({count})', { count: number(rows.length) }) : t('الطيارين')} actions={<div className="orders-head-actions">
      <button className="primary" onClick={() => router.push('/accounts')}><span aria-hidden="true">+</span>{t('إضافة طيار')}</button>
      <button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" />{t('تحديث')}</button>
    </div>}>
      {t('المندوب المتوقف بيكمل رحلته ومش بياخد عروض جديدة. الموقوف من الإدارة بيقف فورًا، حتى لو معاه طلبات.')}
    </PageHead>
    <RecoveryStatus {...desk} />
    <div className="filter-row"><Segments<Filter> label={t('حالة المندوب')} value={filter} onChange={setFilter} options={[{ value: 'ALL', label: t('الكل') }, ...Object.entries(riderStates).map(([value, state]) => ({ value: value as Filter, label: t(state.label) }))]} /></div>
    {rows && fresh.length > 0 && <section className="panel"><h3>{t('حسابات جديدة محتاجة ملف')}</h3><p>{t('المندوب مش هياخد عروض غير لما تحدد مركبته وحدوده.')}</p>{fresh.map(person => <div className="branch-list" key={person.id}>{open === person.id ? <EditForm submit={t('حفظ ملف {displayName}', { displayName: person.displayName })} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send('admin/riders', riderChanges(newRider(person.id, region), values, reason), t('ملف المندوب اتعمل.'), load, 'PUT')}>
      <label>{t('الحالة')}<select name="status" defaultValue="ACTIVE">{Object.entries(riderStates).map(([value, state]) => <option key={value} value={value}>{t(state.label)}</option>)}</select></label>
      <label>{t('المركبة')}<select name="vehicleType" required defaultValue=""><option value="" disabled>{t('اختار المركبة')}</option>{Object.entries(vehicleKinds).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
      <label>{t('كشف العمولة')}<select name="settlementCycle" defaultValue="WEEKLY"><option value="WEEKLY">{t('أسبوعي')}</option><option value="MONTHLY">{t('شهري')}</option></select></label>
      <Field name="weight" label={t('أقصى وزن بالكيلو')} /><Field name="volume" label={t('أقصى حجم باللتر')} /><Field name="cash" label={t('حد الكاش بالجنيه')} hint={t('أقصى بضاعة يدفعها من معاه')} /><Field name="maxOrders" label={t('أقصى طلبات (اختياري)')} required={false} hint={t('فاضي يعني حد المنطقة')} /></EditForm> : <button disabled={locked} onClick={() => setOpen(person.id)}>{t('عمل ملف لـ {displayName}', { displayName: person.displayName })}</button>}</div>)}</section>}
    {!rows && desk.busy && <Skeleton />}
    {shown && !shown.length && <Empty title={rows?.length ? t('مفيش مندوبين بالحالة دي') : t('المنطقة لسه مفيهاش مندوبين')}>{rows?.length ? undefined : t('اعمل حساب المندوب الأول، وبعدها كمّل ملفه من هنا.')}</Empty>}
    {!!shown?.length && <div className="table-scroll"><table className="catalog-table riders-table">
      <thead><tr><th scope="col">{t('الطيار')}</th><th scope="col">{t('الحالة')}</th><th scope="col">{t('الطلبات')}</th><th scope="col">{t('التقييم')}</th><th scope="col" aria-label={t('إجراءات')}>…</th></tr></thead>
      <tbody>{shown.map(row => { const isOpen = open === row.id, name = row.displayName ?? t('المندوب'); return <tr key={`${row.id}:${row.operationVersion}`} data-open={isOpen || undefined}>
        <td className="catalog-name"><span className="avatar" aria-hidden="true">{row.hasPhoto ? <Waiting session={session} path={`admin/riders/${encodeURIComponent(row.id)}/photo`} alt="" width={36} height={36} /> : [...name.trim()][0] ?? ''}</span><span><strong>{name}</strong>{row.status !== 'ACTIVE' && <small>{t(riderStates[row.status].label)}</small>}</span></td>
        <td><span className="status-chip" data-tone={row.online ? 'success' : undefined}>{row.online ? t('متصل') : t('مش متصل')}</span></td>
        {/* The list response carries neither the rider's order count nor his rating, so both stand empty rather than guess. */}
        <td className="orders-gap"><span aria-label={t('مش متاح')}>—</span></td>
        <td className="orders-gap"><span aria-label={t('مش متاح')}>—</span></td>
        <td className="catalog-actions"><button aria-expanded={isOpen} aria-label={t('ملف {name}', { name })} title={t('ملف {name}', { name })} disabled={desk.busy} onClick={() => { setOpen(isOpen ? '' : row.id); setShownPerformance(''); }}>{isOpen ? t('إخفاء') : '…'}</button></td>
      </tr>; })}</tbody>
    </table></div>}
    {(() => { const row = rows?.find(r => r.id === open); if (!row) return null; const name = row.displayName ?? t('المندوب'); return <section className="panel" aria-label={t('ملف {name}', { name })}><h3>{name}</h3>
      <p className="small-note">{t('{vehicle} • {online}', { vehicle: vehicleKinds[row.vehicleType], online: row.online ? t('متصل') : t('مش متصل') })}</p>
      <RiderPhoto session={session} rider={row} desk={desk} reload={load} />
      <dl className="finance-balances"><div><dt>{t('طلبات معاه دلوقتي')}</dt><dd>{row.activeMasterOrderCount}</dd></div><div><dt>{t('الحمولة')}</dt><dd>{t('{weight} كجم • {volume} لتر', { weight: unscaled(row.capacityWeightGrams, 1000) || '—', volume: unscaled(row.capacityVolumeCm3, 1000) || '—' })}</dd></div><div><dt>{t('حد الكاش')}</dt><dd>{row.cashLimitPiasters === null ? '—' : money(row.cashLimitPiasters)}</dd></div><div><dt>{t('كشف العمولة')}</dt><dd>{row.settlementCycle === 'MONTHLY' ? t('شهري') : t('أسبوعي')}</dd></div></dl>
      <EditForm submit={t('حفظ الملف')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send('admin/riders', riderChanges(row, values, reason), t('ملف المندوب اتحفظ.'), load, 'PUT')}>
        <label>{t('الحالة')}<select name="status" defaultValue={row.status}>{Object.entries(riderStates).map(([value, state]) => <option key={value} value={value}>{t(state.label)}</option>)}</select></label>
        <label>{t('المركبة')}<select name="vehicleType" defaultValue={row.vehicleType}>{Object.entries(vehicleKinds).map(([value, label]) => <option key={value} value={value} disabled={row.activeMasterOrderCount > 0 && value !== row.vehicleType}>{t(label)}</option>)}</select>{row.activeMasterOrderCount > 0 && <small>{t('المركبة مش بتتغير ومعاه طلبات.')}</small>}</label>
        <label>{t('كشف العمولة')}<select name="settlementCycle" defaultValue={row.settlementCycle}><option value="WEEKLY">{t('أسبوعي')}</option><option value="MONTHLY">{t('شهري')}</option></select></label>
        <Field name="weight" label={t('أقصى وزن بالكيلو')} value={unscaled(row.capacityWeightGrams, 1000)} /><Field name="volume" label={t('أقصى حجم باللتر')} value={unscaled(row.capacityVolumeCm3, 1000)} /><Field name="cash" label={t('حد الكاش بالجنيه')} value={unscaled(row.cashLimitPiasters, 100)} hint={t('أقصى بضاعة يدفعها من معاه')} /><Field name="maxOrders" label={t('أقصى طلبات (اختياري)')} value={unscaled(row.maxOrdersOverride, 1)} required={false} hint={t('فاضي يعني حد المنطقة')} />
      </EditForm>
      <button aria-expanded={shownPerformance === row.id} onClick={() => setShownPerformance(shownPerformance === row.id ? '' : row.id)}>{shownPerformance === row.id ? t('إخفاء الأداء') : t('الأداء والتقييم')}</button>
      {shownPerformance === row.id && <RiderPerformancePanel session={session} region={region} riderId={row.id} expired={expired} />}
    </section>; })()}
    <p className="small-note">{t('عدد طلبات الطيار وتقييمه مش في رد قايمة الطيارين، وعشان كده العمودين فاضيين. التقييم الحقيقي في لوحة «الأداء والتقييم» جوه «…»، والصورة هي اللي الخدمة راجعاها للطيار، ولو مفيش صورة بيظهر أول حرف من اسمه.')}</p>
  </>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('الطيارين')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Riders session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>;
}
