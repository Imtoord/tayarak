'use client';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, type FormValues, limitText, parseLogistics, type Policy, policyFields, policyFrom, policyGroups, type StoredTariff, type Tariff, tariffExample, tariffFrom, unscaled, vehicleKinds } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, PageHead, Refresh, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';
import HistoryPreview from './history-preview';
import { priceBreakdown, tripMeters, tripShops } from '../price-preview.mjs';

const trips = [{ vendors: 1, km: 3 }, { vendors: 4, km: 6 }, { vendors: 30, km: 12 }];
function Examples({ tariff }: { tariff: Tariff }) {
  const { t, money } = useI18n();
  return <div className="table-scroll fit" role="region" aria-label={t('أمثلة على الرسوم')} tabIndex={0}><table><caption>{t('رسوم توصيل محسوبة بالسعر ده')}</caption><thead><tr><th scope="col">{t('الرحلة')}</th><th scope="col">{t('العميل يدفع')}</th><th scope="col">{t('للمندوب')}</th><th scope="col">{t('لطيارك')}</th></tr></thead>
    <tbody>{trips.map(trip => { const result = tariffExample(tariff, trip.vendors, trip.km); return <tr key={trip.vendors}><th scope="row">{t('{shops} • {km} كم', { shops: trip.vendors === 1 ? t('محل واحد') : trip.vendors === 4 ? t('4 محلات') : t('30 محل'), km: trip.km })}</th><td>{money(result.fee)}</td><td>{money(result.rider)}</td><td>{money(result.commission)}</td></tr>; })}</tbody></table></div>;
}
/** «جرّب السعر»: one trip priced with the tariff in the form (or the current one), the same rule as the service. */
function TryPrice({ tariff, editing }: { tariff: Tariff; editing: boolean }) {
  const { t, money } = useI18n();
  const [km, setKm] = useState('3'), [shops, setShops] = useState('1');
  const meters = tripMeters(km), count = tripShops(shops), result = meters === null || count === null ? null : priceBreakdown(tariff, meters, count);
  return <section className="price-try" aria-labelledby="price-try"><h3 id="price-try">{t('جرّب السعر')}</h3><p>{editing ? t('بالأرقام اللي بتكتبها دلوقتي، قبل ما تحفظ.') : t('بالسعر الشغال دلوقتي.')}</p>
    <div className="field-pair"><label>{t('المسافة بالكيلو')}<input value={km} onChange={event => setKm(event.target.value)} inputMode="decimal" dir="ltr" maxLength={7} /></label><label>{t('عدد المحلات')}<input value={shops} onChange={event => setShops(event.target.value)} inputMode="numeric" dir="ltr" maxLength={2} /></label></div>
    {!result ? <p role="status">{t('اكتب مسافة لحد 200 كيلو وعدد محلات من 1 لـ 30.')}</p> : <>
      <strong className="price-total" aria-live="polite"><bdi>{money(result.fee)}</bdi></strong>
      <dl className="finance-balances"><div><dt>{t('فتح العداد')}</dt><dd>{money(result.base)}</dd></div><div><dt>{t('{km} كيلو × {price}', { km: result.billedKm, price: money(tariff.perStartedKmPiasters) })}</dt><dd>{money(result.distance)}</dd></div>
        {result.extraShops > 0 && <div><dt>{t('{count} محل بعد الأول × {price}', { count: result.extraShops, price: money(tariff.extraPickupPiasters) })}</dt><dd>{money(result.extra)}</dd></div>}
        {result.minimumApplied && <div><dt>{t('أقل رسوم بدل {raw}', { raw: money(result.raw) })}</dt><dd>{money(result.fee)}</dd></div>}
        <div className="grand"><dt>{t('للمندوب')}</dt><dd>{money(result.rider)}</dd></div><div><dt>{t('عمولة طيارك')}</dt><dd>{money(result.commission)}</dd></div></dl></>}
  </section>;
}
function Pricing({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, money, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [data, setData] = useState<{ policies: Policy[]; tariffs: StoredTariff[] } | null>(null), [kind, setKind] = useState('MOTORCYCLE'), [open, setOpen] = useState(''), [draft, setDraft] = useState<Tariff | null>(null);
  const path = `admin/regions/${encodeURIComponent(region)}`;
  const load = useCallback(async () => { setData(null); setOpen(''); setDraft(null); setData(parseLogistics(await session.request(`${path}/logistics`))); }, [session, path]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const history = data?.tariffs.filter(row => row.vehicleType === kind).sort((a, b) => b.version - a.version) ?? [], current = history[0], policy = data?.policies.find(row => row.vehicleType === kind) ?? null;
  const preview = (values: FormValues) => { try { setDraft(tariffFrom(values, '')); } catch { setDraft(null); } };
  return <><Refresh busy={desk.busy} onClick={() => read(load)} />
    <PageHead title={t('الأسعار وحدود التشغيل لكل مركبة')}>{t('السعر الجديد للطلبات الجديدة بس. الطلب اللي اتعمل بيفضل على سعره.')}</PageHead>
    <div className="filter-row"><Segments label={t('المركبة')} value={kind} disabled={locked} onChange={value => { setKind(value); setOpen(''); setDraft(null); }} options={Object.entries(vehicleKinds).map(([value, label]) => ({ value, label }))} /></div>
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && <div className="statement-layout"><article className="case-card"><header><div><h3>{t('سعر التوصيل')}</h3><p>{current ? t('نسخة {version} • من {value}', { version: current.version, value: date(current.effectiveFrom, 'dateTime') }) : t('المركبة دي لسه ملهاش سعر')}</p></div><Badge tone={current ? 'success' : 'warning'}>{current ? t('شغال') : t('مقفولة للعملاء')}</Badge></header>
      {current && <dl className="finance-balances"><div><dt>{t('فتح العداد')}</dt><dd>{money(current.basePiasters)}</dd></div><div><dt>{t('كل كيلو يبدأ')}</dt><dd>{money(current.perStartedKmPiasters)}</dd></div><div><dt>{t('كل محل بعد الأول')}</dt><dd>{money(current.extraPickupPiasters)}</dd></div><div><dt>{t('أقل رسوم')}</dt><dd>{money(current.minPiasters)}</dd></div><div><dt>{t('عمولة طيارك')}</dt><dd>{current.commissionBps / 100}%</dd></div></dl>}
      {open === 'tariff' ? <EditForm submit={t('حفظ نسخة جديدة')} busy={locked} onCancel={() => { setOpen(''); setDraft(null); }} onChange={preview} onSave={(values, reason) => desk.send(`${path}/vehicles/${kind}/tariffs`, tariffFrom(values, reason), t('السعر الجديد اشتغل على العروض الجديدة.'), load)}>
        <Field name="base" label={t('فتح العداد بالجنيه')} value={unscaled(current?.basePiasters, 100)} /><Field name="perKm" label={t('الكيلو بالجنيه')} value={unscaled(current?.perStartedKmPiasters, 100)} /><Field name="extraPickup" label={t('كل محل بعد الأول')} value={unscaled(current?.extraPickupPiasters, 100)} /><Field name="min" label={t('أقل رسوم بالجنيه')} value={unscaled(current?.minPiasters, 100)} /><Field name="commission" label={t('عمولة طيارك %')} value={unscaled(current?.commissionBps, 100)} /></EditForm> : <button className="primary" disabled={locked} onClick={() => setOpen('tariff')}>{current ? t('تغيير السعر') : t('إضافة سعر')}</button>}
      {(draft ?? current) && <TryPrice tariff={(draft ?? current)!} editing={!!draft} />}
      {(draft ?? current) && <Examples tariff={(draft ?? current)!} />}
      {open === 'tariff' && <HistoryPreview session={session} expired={expired} path={path} kind={kind} draft={draft} />}
      {history.length > 1 && <details><summary>{t('النسخ القديمة ({count})', { count: history.length - 1 })}</summary><ul className="line-items">{history.slice(1).map(row => <li key={row.id}><span>{t('نسخة {version} • {when}', { version: row.version, when: date(row.effectiveFrom, 'dateTime') })}</span><bdi>{t('{base} + {perKm}/كم • {commission}%', { base: money(row.basePiasters), perKm: money(row.perStartedKmPiasters), commission: row.commissionBps / 100 })}</bdi></li>)}</ul></details>}</article>
      <article className="case-card"><header><div><h3>{t('حدود التشغيل')}</h3><p>{policy ? t('نسخة {version}', { version: policy.version }) : t('من غير حدود محفوظة، المركبة مش بتاخد طلبات')}</p></div></header>
        {open === 'policy' ? <EditForm submit={t('حفظ حدود التشغيل')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send(`${path}/vehicles/${kind}/policy`, policyFrom(policy, values, reason), t('حدود التشغيل اتحفظت.'), load, 'PUT')}>{policyGroups.map(group => <fieldset className="wide limit-fields" key={group.label}><legend>{t(group.label)}</legend>{policyFields.filter(field => field.group === group.key).map(field => <Field key={field.name} name={field.name} label={`${t(field.label)} (${t(field.unit)})`} value={unscaled(policy?.[field.name], field.scale)} />)}</fieldset>)}</EditForm>
          : <>{policy ? <div className="limit-groups">{policyGroups.map(group => <section key={group.label}><h4>{t(group.label)}</h4><dl className="finance-balances">{policyFields.filter(field => field.group === group.key).map(field => { const limit = limitText(field, Number(policy[field.name])); return <div key={field.name}><dt>{t(field.label)}</dt><dd>{limit.value} {t(limit.unit)}</dd></div>; })}</dl></section>)}</div> : <Empty title={t('مفيش حدود للمركبة دي')} />}<button disabled={locked} onClick={() => setOpen('policy')}>{policy ? t('تعديل الحدود') : t('إضافة حدود')}</button></>}</article></div>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('الأسعار والحدود')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Pricing session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
