'use client';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, newRider, parseNewRiders, parseRiders, readRiders, riderChanges, type RiderProfile, riderStates, unscaled, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RiderPerformancePanel from '../rider-performance-panel';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { egp, type WebSession } from '../web-session.mjs';
import RiderPhoto from '../rider-photo';

type Filter = 'ALL' | 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
function Riders({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [fresh, setFresh] = useState<{ id: string; displayName: string }[]>([]), [rows, setRows] = useState<RiderProfile[] | null>(null), [open, setOpen] = useState(''), [shownPerformance, setShownPerformance] = useState(''), [filter, setFilter] = useState<Filter>('ALL');
  const load = useCallback(async () => { setRows(null); setOpen(''); setShownPerformance(''); const scope = `regionId=${encodeURIComponent(region)}`; setFresh(parseNewRiders(await session.request(`admin/riders/without-profile?${scope}`))); setRows(parseRiders(await readRiders(session, region))); }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const shown = rows?.filter(row => filter === 'ALL' || row.status === filter);
  return <><PageHead title="ملفات المندوبين" actions={<button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" />تحديث</button>}>المندوب المتوقف بيكمل رحلته ومش بياخد عروض جديدة. الموقوف من الإدارة بيقف فورًا، حتى لو معاه طلبات.</PageHead>
    <div className="filter-row"><Segments<Filter> label="حالة المندوب" value={filter} onChange={setFilter} options={[{ value: 'ALL', label: 'الكل' }, ...Object.entries(riderStates).map(([value, state]) => ({ value: value as Filter, label: state.label }))]} /></div>
    <RecoveryStatus {...desk} />{!rows && desk.busy && <Skeleton />}{shown && !shown.length && <Empty title={rows?.length ? 'مفيش مندوبين بالحالة دي' : 'المنطقة لسه مفيهاش مندوبين'}>{rows?.length ? undefined : 'اعمل حساب المندوب الأول، وبعدها كمّل ملفه من هنا.'}</Empty>}
    {rows && fresh.length > 0 && <section className="panel"><h3>حسابات جديدة محتاجة ملف</h3><p>المندوب مش هياخد عروض غير لما تحدد مركبته وحدوده.</p>{fresh.map(person => <div className="branch-list" key={person.id}>{open === person.id ? <EditForm submit={`حفظ ملف ${person.displayName}`} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send('admin/riders', riderChanges(newRider(person.id, region), values, reason), 'ملف المندوب اتعمل.', load, 'PUT')}>
      <label>الحالة<select name="status" defaultValue="ACTIVE">{Object.entries(riderStates).map(([value, state]) => <option key={value} value={value}>{state.label}</option>)}</select></label>
      <label>المركبة<select name="vehicleType" required defaultValue=""><option value="" disabled>اختار المركبة</option>{Object.entries(vehicleKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>كشف العمولة<select name="settlementCycle" defaultValue="WEEKLY"><option value="WEEKLY">أسبوعي</option><option value="MONTHLY">شهري</option></select></label>
      <Field name="weight" label="أقصى وزن بالكيلو" /><Field name="volume" label="أقصى حجم باللتر" /><Field name="cash" label="حد الكاش بالجنيه" hint="أقصى بضاعة يدفعها من معاه" /><Field name="maxOrders" label="أقصى طلبات (اختياري)" required={false} hint="فاضي يعني حد المنطقة" /></EditForm> : <button disabled={locked} onClick={() => setOpen(person.id)}>{`عمل ملف لـ ${person.displayName}`}</button>}</div>)}</section>}
    <div className="case-grid">{shown?.map(row => <article className="case-card" key={`${row.id}:${row.operationVersion}`}><header><div><h3>{row.displayName ?? 'مندوب'}</h3><p>{vehicleKinds[row.vehicleType]} • {row.online ? 'متصل' : 'مش متصل'}</p></div><Badge tone={riderStates[row.status].tone}>{riderStates[row.status].label}</Badge></header>
      <RiderPhoto session={session} rider={row} desk={desk} reload={load} />
      <dl className="finance-balances"><div><dt>طلبات معاه دلوقتي</dt><dd>{row.activeMasterOrderCount}</dd></div><div><dt>الحمولة</dt><dd>{unscaled(row.capacityWeightGrams, 1000) || '—'} كجم • {unscaled(row.capacityVolumeCm3, 1000) || '—'} لتر</dd></div><div><dt>حد الكاش</dt><dd>{row.cashLimitPiasters === null ? '—' : egp(row.cashLimitPiasters)}</dd></div><div><dt>كشف العمولة</dt><dd>{row.settlementCycle === 'MONTHLY' ? 'شهري' : 'أسبوعي'}</dd></div></dl>
      {open === row.id ? <EditForm submit="حفظ الملف" busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send('admin/riders', riderChanges(row, values, reason), 'ملف المندوب اتحفظ.', load, 'PUT')}>
        <label>الحالة<select name="status" defaultValue={row.status}>{Object.entries(riderStates).map(([value, state]) => <option key={value} value={value}>{state.label}</option>)}</select></label>
        <label>المركبة<select name="vehicleType" defaultValue={row.vehicleType}>{Object.entries(vehicleKinds).map(([value, label]) => <option key={value} value={value} disabled={row.activeMasterOrderCount > 0 && value !== row.vehicleType}>{label}</option>)}</select>{row.activeMasterOrderCount > 0 && <small>المركبة مش بتتغير ومعاه طلبات.</small>}</label>
        <label>كشف العمولة<select name="settlementCycle" defaultValue={row.settlementCycle}><option value="WEEKLY">أسبوعي</option><option value="MONTHLY">شهري</option></select></label>
        <Field name="weight" label="أقصى وزن بالكيلو" value={unscaled(row.capacityWeightGrams, 1000)} /><Field name="volume" label="أقصى حجم باللتر" value={unscaled(row.capacityVolumeCm3, 1000)} /><Field name="cash" label="حد الكاش بالجنيه" value={unscaled(row.cashLimitPiasters, 100)} hint="أقصى بضاعة يدفعها من معاه" /><Field name="maxOrders" label="أقصى طلبات (اختياري)" value={unscaled(row.maxOrdersOverride, 1)} required={false} hint="فاضي يعني حد المنطقة" /></EditForm> : <button disabled={locked} onClick={() => setOpen(row.id)}>{`تعديل ملف ${row.displayName ?? 'المندوب'}`}</button>}
      <button aria-expanded={shownPerformance === row.id} onClick={() => setShownPerformance(shownPerformance === row.id ? '' : row.id)}>{shownPerformance === row.id ? 'إخفاء الأداء' : 'الأداء والتقييم'}</button>
      {shownPerformance === row.id && <RiderPerformancePanel session={session} region={region} riderId={row.id} expired={expired} />}</article>)}</div>
  </>;
}
export default function Page() { return <SessionGate title="المندوبين" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Riders session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
