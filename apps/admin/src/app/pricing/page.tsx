'use client';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, type FormValues, parseLogistics, type Policy, policyFields, policyFrom, type StoredTariff, type Tariff, tariffExample, tariffFrom, unscaled, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { egp, type WebSession } from '../web-session.mjs';
import HistoryPreview from './history-preview';

const trips = [{ vendors: 1, km: 3 }, { vendors: 4, km: 6 }, { vendors: 30, km: 12 }];
const cairo = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' });
function Examples({ tariff }: { tariff: Tariff }) {
  return <div className="table-scroll" role="region" aria-label="أمثلة على الرسوم" tabIndex={0}><table><caption>رسوم توصيل محسوبة بالسعر ده</caption><thead><tr><th scope="col">الرحلة</th><th scope="col">العميل يدفع</th><th scope="col">للمندوب</th><th scope="col">لطيارك</th></tr></thead>
    <tbody>{trips.map(trip => { const result = tariffExample(tariff, trip.vendors, trip.km); return <tr key={trip.vendors}><th scope="row">{trip.vendors === 1 ? 'محل واحد' : trip.vendors === 4 ? '4 محلات' : '30 محل'} • {trip.km} كم</th><td>{egp(result.fee)}</td><td>{egp(result.rider)}</td><td>{egp(result.commission)}</td></tr>; })}</tbody></table></div>;
}
function Pricing({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [data, setData] = useState<{ policies: Policy[]; tariffs: StoredTariff[] } | null>(null), [kind, setKind] = useState('MOTORCYCLE'), [open, setOpen] = useState(''), [draft, setDraft] = useState<Tariff | null>(null);
  const path = `admin/regions/${encodeURIComponent(region)}`;
  const load = useCallback(async () => { setData(null); setOpen(''); setDraft(null); setData(parseLogistics(await session.request(`${path}/logistics`))); }, [session, path]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const history = data?.tariffs.filter(row => row.vehicleType === kind).sort((a, b) => b.version - a.version) ?? [], current = history[0], policy = data?.policies.find(row => row.vehicleType === kind) ?? null;
  const preview = (values: FormValues) => { try { setDraft(tariffFrom(values, '')); } catch { setDraft(null); } };
  return <><PageHead title="الأسعار وحدود التشغيل لكل مركبة" actions={<button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" />تحديث</button>}>السعر الجديد بيمشي على العروض الجديدة بس. أي طلب اتعمل بيفضل على سعره وعمولته.</PageHead>
    <div className="filter-row"><Segments label="المركبة" value={kind} disabled={locked} onChange={value => { setKind(value); setOpen(''); setDraft(null); }} options={Object.entries(vehicleKinds).map(([value, label]) => ({ value, label }))} /></div>
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && <div className="statement-layout"><article className="case-card"><header><div><h3>سعر التوصيل</h3><p>{current ? `نسخة ${current.version} • من ${cairo.format(new Date(current.effectiveFrom))}` : 'المركبة دي لسه ملهاش سعر'}</p></div><Badge tone={current ? 'success' : 'warning'}>{current ? 'شغال' : 'مقفولة للعملاء'}</Badge></header>
      {current && <dl className="finance-balances"><div><dt>فتح العداد</dt><dd>{egp(current.basePiasters)}</dd></div><div><dt>كل كيلو يبدأ</dt><dd>{egp(current.perStartedKmPiasters)}</dd></div><div><dt>كل محل بعد الأول</dt><dd>{egp(current.extraPickupPiasters)}</dd></div><div><dt>أقل رسوم</dt><dd>{egp(current.minPiasters)}</dd></div><div><dt>عمولة طيارك</dt><dd>{current.commissionBps / 100}%</dd></div></dl>}
      {open === 'tariff' ? <EditForm submit="حفظ نسخة جديدة" busy={locked} onCancel={() => { setOpen(''); setDraft(null); }} onChange={preview} onSave={(values, reason) => desk.send(`${path}/vehicles/${kind}/tariffs`, tariffFrom(values, reason), 'السعر الجديد اشتغل على العروض الجديدة.', load)}>
        <Field name="base" label="فتح العداد بالجنيه" value={unscaled(current?.basePiasters, 100)} /><Field name="perKm" label="الكيلو بالجنيه" value={unscaled(current?.perStartedKmPiasters, 100)} /><Field name="extraPickup" label="كل محل بعد الأول" value={unscaled(current?.extraPickupPiasters, 100)} /><Field name="min" label="أقل رسوم بالجنيه" value={unscaled(current?.minPiasters, 100)} /><Field name="commission" label="عمولة طيارك %" value={unscaled(current?.commissionBps, 100)} /></EditForm> : <button className="primary" disabled={locked} onClick={() => setOpen('tariff')}>{current ? 'تغيير السعر' : 'إضافة سعر'}</button>}
      {(draft ?? current) && <Examples tariff={(draft ?? current)!} />}
      {open === 'tariff' && <HistoryPreview session={session} expired={expired} path={path} kind={kind} draft={draft} />}
      {history.length > 1 && <details><summary>النسخ القديمة ({history.length - 1})</summary><ul className="line-items">{history.slice(1).map(row => <li key={row.id}><span>نسخة {row.version} • {cairo.format(new Date(row.effectiveFrom))}</span><bdi>{egp(row.basePiasters)} + {egp(row.perStartedKmPiasters)}/كم • {row.commissionBps / 100}%</bdi></li>)}</ul></details>}</article>
      <article className="case-card"><header><div><h3>حدود التشغيل</h3><p>{policy ? `نسخة ${policy.version}` : 'من غير حدود محفوظة، المركبة مش بتاخد طلبات'}</p></div></header>
        {open === 'policy' ? <EditForm submit="حفظ الحدود" busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send(`${path}/vehicles/${kind}/policy`, policyFrom(policy, values, reason), 'حدود التشغيل اتحفظت.', load, 'PUT')}>{policyFields.map(field => <Field key={field.name} name={field.name} label={`${field.label} (${field.unit})`} value={unscaled(policy?.[field.name], field.scale)} />)}</EditForm>
          : <>{policy ? <dl className="finance-balances">{policyFields.map(field => <div key={field.name}><dt>{field.label}</dt><dd>{unscaled(policy[field.name], field.scale)} {field.unit}</dd></div>)}</dl> : <Empty title="مفيش حدود للمركبة دي" />}<button disabled={locked} onClick={() => setOpen('policy')}>{policy ? 'تعديل الحدود' : 'إضافة حدود'}</button></>}</article></div>}</>;
}
export default function Page() { return <SessionGate title="الأسعار والحدود" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Pricing session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
