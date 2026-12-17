'use client';
import { msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { useEffect, useState } from 'react';
import RecoveryStatus from '../recovery-status';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';
import { Select } from '../select';

type Policy = { version: number; windowHours: number; changedMindCategories: string[] };
type Result = { regionId: string; policy: Policy | null };
const categories: Record<string, string> = { GROCERY: msg('بقالة'), BAKERY: msg('مخبوزات'), RESTAURANT: msg('مطاعم'), OTHER: msg('محلات تانية') };
export default function ReturnPolicy({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const desk = useRecovery(session, expired), { read } = desk;
  const [regions, setRegions] = useState<{ id: string; name: string }[]>([]), [region, setRegion] = useState(''), [current, setCurrent] = useState<Result | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(async () => setRegions(await session.request('regions'))); }, [session]);
  const load = async (id: string) => { setCurrent(null); setCurrent(await session.request<Result>(`admin/regions/${encodeURIComponent(id)}/return-policy`)); };
  return <section className="panel"><h3>{t('امتى العميل يقدر يبلّغ بعد التسليم؟')}</h3><p>{t('من غير سياسة محفوظة للمنطقة، البلاغات بعد التسليم مقفولة. الصيدليات مش داخلة هنا خالص.')}</p>
    <label>{t('المنطقة')}<Select value={region} disabled={desk.busy || desk.uncertain} onChange={event => { const id = event.target.value; setRegion(id); setCurrent(null); if (id) read(() => load(id)); }}><option value="">{t('اختار المنطقة')}</option>{regions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label>
    <RecoveryStatus {...desk} />
    {current && <form key={current.policy?.version ?? 0} onSubmit={event => {
      event.preventDefault(); const values = new FormData(event.currentTarget);
      desk.send(`admin/regions/${encodeURIComponent(current.regionId)}/return-policy`, { expectedVersion: current.policy?.version ?? 0, windowHours: Number(values.get('windowHours')), changedMindCategories: values.getAll('category').map(String), reason: String(values.get('reason')).trim() }, t('السياسة الجديدة اتحفظت.'), () => load(current.regionId), 'PUT');
    }}><p className="info-note">{current.policy ? t('السياسة الحالية: نسخة {version} • خلال {hours} ساعة من التسليم', { version: current.policy.version, hours: current.policy.windowHours }) : t('مفيش سياسة للمنطقة دي، والبلاغات بعد التسليم مقفولة.')}</p>
      <label>{t('المدة بالساعات بعد التسليم')}<input name="windowHours" type="number" inputMode="numeric" min={1} max={720} required defaultValue={current.policy?.windowHours} /></label>
      <fieldset><legend>{t('محلات بتقبل «غيّرت رأيي»')}</legend>{Object.entries(categories).map(([value, label]) => <label className="check" key={value}><input type="checkbox" name="category" value={value} defaultChecked={current.policy?.changedMindCategories.includes(value)} />{t(label)}</label>)}</fieldset>
      <label>{t('سبب التعديل')}<textarea name="reason" required maxLength={500} rows={2} /></label>
      <button className="primary" disabled={desk.busy || desk.uncertain}>{t('حفظ نسخة جديدة')}</button></form>}</section>;
}
