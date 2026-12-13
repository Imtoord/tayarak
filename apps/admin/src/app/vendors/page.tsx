'use client';
import { msg } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, type Branch, parseVendors, preparationSeconds, scaled, type Vendor, vendorCategories } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { pictureSrc } from '../picture.mjs';
import ShopPicture from '../shop-picture';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

const place = (region: string, values: Record<string, unknown>) => ({ regionId: region, label: String(values.label).trim(), addressText: String(values.address).trim(), readyInSeconds: preparationSeconds(values.ready), latitude: scaled(values.latitude, 1e6, msg('خط العرض'), { max: 90e6 }) / 1e6, longitude: scaled(values.longitude, 1e6, msg('خط الطول'), { max: 180e6 }) / 1e6 });
const Ready = ({ value }: { value?: string }) => {
  const t = useT();
  return <Field name="ready" label={t('وقت التجهيز بالدقايق')} value={value} hint={t('من قبول الطلب لحد ما يبقى جاهز')} />;
};
const PlaceFields = () => {
  const t = useT();
  return <><Field name="label" label={t('اسم الفرع')} decimal={false} /><Field name="address" label={t('العنوان')} decimal={false} /><Ready value="15" /><Field name="latitude" label={t('خط العرض')} hint={t('زي 30.0444')} /><Field name="longitude" label={t('خط الطول')} hint={t('زي 31.2357')} /></>;
};
function Vendors({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const t = useT();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [rows, setRows] = useState<Vendor[] | null>(null), [more, setMore] = useState(false), [open, setOpen] = useState('');
  const load = useCallback(async (cursor?: string) => {
    if (!cursor) { setRows(null); setOpen(''); }
    const page = parseVendors(await session.request(`vendors?regionId=${encodeURIComponent(region)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`));
    setRows(old => cursor && old ? [...old, ...page] : page); setMore(page.length === 50);
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const edit = (branch: Branch, values: Record<string, unknown>, reason: string) => desk.send(`branches/${branch.id}`, { label: String(values.label).trim(), addressText: String(values.address).trim(), ...(values.isActive === branch.isActive ? {} : { isActive: values.isActive === true }), readyInSeconds: preparationSeconds(values.ready), reason }, t('بيانات الفرع اتحفظت.'), () => load(), 'PATCH');
  const [selected, setSelected] = useState(''), [find, setFind] = useState('');
  const shown = rows?.filter(vendor => vendor.name.includes(find.trim()));
  const chosen = rows?.find(vendor => vendor.id === selected);
  return <>
    <RecoveryStatus {...desk} />
    <div className="catalog-toolbar">
      <label className="catalog-search"><Icon name="search" /><input type="search" value={find} placeholder={t('يبحث عن محل...')} onChange={event => setFind(event.target.value)} /></label>
      <button className="primary" disabled={locked} aria-expanded={open === 'new'} onClick={() => setOpen(open === 'new' ? '' : 'new')}><span aria-hidden="true">+</span>{t('إضافة محل جديد')}</button>
      <button className="catalog-icon" disabled={desk.busy} aria-label={t('تحديث')} title={t('تحديث')} onClick={() => read(() => load())}><Icon name="refresh" /></button>
    </div>
    {open === 'new' && <section className="panel"><h3>{t('محل جديد بأول فرع')}</h3><EditForm submit={t('حفظ المحل')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send('vendors', { name: String(values.name).trim(), category: values.category, branch: place(region, values), reason }, t('المحل اتضاف. ضيف منتجاته من صفحة المنتجات.'), () => load())}>
      <Field name="name" label={t('اسم المحل')} decimal={false} /><label>{t('النوع')}<select name="category" required defaultValue=""><option value="" disabled>{t('اختار النوع')}</option>{Object.entries(vendorCategories).map(([value, label]) => <option key={value} value={value}>{value === 'PHARMACY' ? t('{category} • مش بيظهر للعملاء', { category: label }) : t(label)}</option>)}</select></label><PlaceFields /></EditForm></section>}
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title={t('المنطقة لسه مفيهاش محلات')}>{t('ابدأ بإضافة أول محل.')}</Empty>}
    {!!shown?.length && <div className="table-scroll"><table className="catalog-table">
      <thead><tr><th scope="col">{t('اسم المحل')}</th><th scope="col">{t('الفروع')}</th><th scope="col">{t('الحالة')}</th><th scope="col">{t('إجراءات')}</th></tr></thead>
      <tbody>{shown.map(vendor => <tr key={vendor.id} data-open={vendor.id === selected || undefined}>
        <td className="catalog-name"><span className="catalog-thumb">{(() => { const shown = vendor.pictures?.logo?.shown; const src = shown ? pictureSrc(shown.thumbUrl) ?? `/api/shop-images/${shown.imageId}?size=small` : null; return src ? <img src={src} alt="" width={40} height={40} loading="lazy" /> : <span className="no-picture"><Icon name="store" /></span>; })()}</span><span><strong>{vendor.name}</strong><small>{t(vendorCategories[vendor.category])}</small></span></td>
        <td>{vendor.branches.length}</td>
        <td><span className="status-chip" data-on={vendor.isActive || undefined}>{vendor.isActive ? t('مفتوح') : t('مقفول')}</span></td>
        <td className="catalog-actions"><button disabled={locked} aria-expanded={vendor.id === selected} onClick={() => setSelected(vendor.id === selected ? '' : vendor.id)}>{t('تعديل')}</button></td>
      </tr>)}</tbody>
    </table></div>}
    {chosen && <section className="panel" aria-label={t('تفاصيل {name}', { name: chosen.name })}><h3>{chosen.name}</h3>
      <div className="shop-pictures">{(['logo', 'cover'] as const).map(kind => <ShopPicture key={kind} session={session} vendor={chosen} kind={kind} state={chosen.pictures?.[kind]} staff desk={desk} reload={() => load()} />)}</div>
      <ul className="branch-list">{chosen.branches.map(branch => <li key={branch.id}><div><strong>{branch.label}</strong><span>{branch.addressText}</span>{branch.readyInSeconds === null ? <span className="warn-text">{t('محدش هيعرف يطلب من الفرع لحد ما تكتب وقت التجهيز.')}</span> : <span>{t('بيجهز في {minutes} دقيقة', { minutes: Math.ceil(branch.readyInSeconds / 60) })}</span>}</div><Badge tone={branch.isActive ? 'success' : 'neutral'}>{branch.isActive ? t('فاتح') : branch.closedByStaff ? t('قفلته الإدارة') : t('قافل بنفسه')}</Badge>
        {open === branch.id ? <EditForm submit={t('حفظ الفرع')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => edit(branch, values, reason)}><Field name="label" label={t('اسم الفرع')} value={branch.label} decimal={false} /><Field name="address" label={t('العنوان')} value={branch.addressText} decimal={false} /><Ready value={branch.readyInSeconds === null ? undefined : String(Math.ceil(branch.readyInSeconds / 60))} /><label className="check"><input type="checkbox" name="isActive" defaultChecked={branch.isActive} />{t('الفرع فاتح وبيستقبل طلبات')}</label><p className="small-note">{t('راجع طلبات الفرع قبل ما تقفله: اللي لسه عنده هيقف.')}</p></EditForm> : <button disabled={locked} onClick={() => setOpen(branch.id)}>{t('تعديل {label}', { label: branch.label })}</button>}</li>)}</ul>
      {open === `add:${chosen.id}` ? <EditForm submit={t('حفظ الفرع الجديد')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send(`vendors/${chosen.id}/branches`, { branch: place(region, values), reason }, t('الفرع اتضاف.'), () => load())}><PlaceFields /></EditForm> : <button disabled={locked} onClick={() => setOpen(`add:${chosen.id}`)}>{t('إضافة فرع لـ {name}', { name: chosen.name })}</button>}
    </section>}
    {more && rows && <button disabled={desk.busy} onClick={() => read(() => load(rows[rows.length - 1].id))}>{t('محلات أكتر')}</button>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('المتاجر')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Vendors session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
