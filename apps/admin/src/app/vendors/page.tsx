'use client';
import { keepArabic } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { cuisineLine } from '../cuisines.mjs';
import EditForm, { Field } from '../edit-form';
import { showOpened } from '../into-view';
import { minutesText } from '../lengths.mjs';
import { accepted, type Branch, parseVendors, preparationSeconds, takesOrders, type Vendor, vendorCategories } from '../management.mjs';
import { choiceOf, kindChoice, kindName, parseKinds, type ShopKind, shopKind } from '../shop-kinds.mjs';
import { type Place, placeFields } from '../place.mjs';
import PlacePicker from '../place-picker';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import ShopPicture from '../shop-picture';
import CuisinePicker from '../cuisine-picker';
import { branchName } from '../names.mjs';
import { Badge, Empty, Icon, PageHead, RowOpen, Segments, Skeleton, TopBar } from '../ui';
import { useRecovery } from '../use-recovery';
import { readAllPages, type WebSession } from '../web-session.mjs';
import { Select } from '../select';

const place = (region: string, values: Record<string, unknown>) => ({ regionId: region, label: String(values.label).trim(), addressText: String(values.address).trim(), readyInSeconds: preparationSeconds(values.ready), ...placeFields(values.place) });
const Ready = ({ value }: { value?: string }) => {
  const t = useT();
  return <Field name="ready" label={t('وقت التجهيز بالدقايق')} value={value} hint={t('من قبول الطلب لحد ما يبقى جاهز')} />;
};
const PlaceFields = ({ session, region, near }: { session: WebSession; region: string; near: Place | null }) => {
  const t = useT();
  return <><Field name="label" label={t('اسم الفرع')} hint={t('زي اسم الشارع أو الحي')} decimal={false} /><Field name="address" label={t('العنوان بالكلام')} hint={t('المندوب بيقراه: الشارع وعلامة قريبة')} decimal={false} /><Ready value="15" /><PlacePicker session={session} regionId={region} near={near} /></>;
};
function Vendors({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, locale } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [rows, setRows] = useState<Vendor[] | null>(null), [open, setOpen] = useState(''), [opened, setOpened] = useState(''), [kind, setKind] = useState(''), [find, setFind] = useState(''), [kinds, setKinds] = useState<ShopKind[]>([]);
  /** Every shop of the region: the search box and the numbers on top speak about all of them. */
  const load = useCallback(async () => {
    setRows(null); setOpen('');
    // The kinds the staff added are more choices in the form; without them the five fixed ones still work.
    void session.request('admin/shop-kinds').then(found => setKinds(parseKinds(found))).catch(() => {});
    setRows(parseVendors(await readAllPages(session, `vendors?regionId=${encodeURIComponent(region)}`)));
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  /** One shop read again in place (its food types changed), so the rest of the list and its open forms stay. */
  const refreshVendor = async (id: string) => {
    const index = rows?.findIndex(vendor => vendor.id === id) ?? -1, cursor = index > 0 ? rows![index - 1].id : '';
    const fresh = parseVendors(await session.request(`vendors?regionId=${encodeURIComponent(region)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)).find(vendor => vendor.id === id);
    setRows(old => old && fresh ? old.map(vendor => vendor.id === id ? fresh : vendor) : old);
  };
  const edit = (branch: Branch, values: Record<string, unknown>, reason: string) => desk.send(`branches/${branch.id}`, { label: String(values.label).trim(), addressText: String(values.address).trim(), ...placeFields(values.place), ...(values.isActive === branch.isActive ? {} : { isActive: values.isActive === true }), readyInSeconds: preparationSeconds(values.ready), reason }, t('بيانات الفرع اتحفظت.'), () => load(), 'PATCH');
  // Where the map of a new shop opens when the region has no outline: among the shops it already has.
  const known = rows?.flatMap(vendor => vendor.branches).map(branch => ({ lat: Number(branch.latitude), lng: Number(branch.longitude) })) ?? [], middle = (numbers: number[]) => [...numbers].sort((a, b) => a - b)[numbers.length >> 1];
  const near = known.length ? { lat: middle(known.map(one => one.lat)), lng: middle(known.map(one => one.lng)) } : null;
  // A column of dashes says nothing: the food types show once a shop has chosen one.
  const typed = !!rows?.some(vendor => vendor.cuisines?.length);
  const listed = rows?.filter(vendor => (!kind || choiceOf(vendor) === kind) && vendor.name.toLowerCase().includes(find.trim().toLowerCase())) ?? [];
  return <><TopBar><button className="icon-button" disabled={desk.busy} aria-label={t('تحديث')} onClick={() => read(() => load())}><Icon name="refresh" /></button><button className="primary" disabled={locked} aria-expanded={open === 'new'} onClick={() => setOpen(open === 'new' ? '' : 'new')}><Icon name="plus" />{t('إضافة محل')}</button></TopBar>
    <PageHead title={t('المحلات وفروعها')}>{t('الفرع المقفول مش بيظهر للعملاء، وطلباته اللي لسه عنده بتقف لحد ما يفتح.')}</PageHead>
    <RecoveryStatus {...desk} />
    {open === 'new' && <section ref={showOpened} className="panel"><h3>{t('محل جديد بأول فرع')}</h3><EditForm submit={t('حفظ المحل')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send('vendors', { name: String(values.name).trim(), ...kindChoice(values.category), branch: place(region, values), reason }, t('المحل اتضاف. ضيف منتجاته من صفحة المنتجات.'), { done: () => load() })} reason={keepArabic('محل جديد')}>
      <Field name="name" label={t('اسم المحل')} decimal={false} /><label>{t('النوع')}<Select name="category" required defaultValue=""><option value="" disabled>{t('اختار النوع')}</option>{Object.entries(vendorCategories).map(([value, label]) => <option key={value} value={value}>{value === 'PHARMACY' ? t('{category} • مش بيظهر للعملاء', { category: label }) : t(label)}</option>)}{kinds.map(row => <option key={row.id} value={`kind:${row.id}`}>{`${row.emoji} ${kindName(row, locale)}`}</option>)}</Select></label><PlaceFields session={session} region={region} near={near} /></EditForm></section>}
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty icon="store" title={t('المنطقة لسه مفيهاش محلات')}>{t('ابدأ بإضافة أول محل.')}</Empty>}
    {!!rows?.length && <><section className="kpis" aria-label={t('أرقام المحلات')}><article className="kpi"><span>{t('محلات شغالة')}</span><strong>{rows.filter(vendor => vendor.isActive).length}</strong></article>
      <article className="kpi"><span>{t('فروع فاتحة')}</span><strong>{rows.flatMap(vendor => vendor.branches).filter(takesOrders).length} <small>{t('من {total}', { total: rows.flatMap(vendor => vendor.branches).length })}</small></strong></article>
      <article className="kpi" data-hot={rows.some(vendor => vendor.branches.some(branch => branch.readyInSeconds === null)) || undefined}><span>{t('فروع من غير وقت تجهيز')}</span><strong>{rows.flatMap(vendor => vendor.branches).filter(branch => branch.readyInSeconds === null).length}</strong></article></section>
    <div className="filter-row"><label className="find"><Icon name="search" /><span className="visually-hidden">{t('اسم المحل')}</span><input type="search" value={find} onChange={event => setFind(event.target.value)} placeholder={t('اسم المحل…')} /></label><Segments label={t('نوع المحل')} value={kind} onChange={setKind} options={[{ value: '', label: t('الكل {count}', { count: rows.length }) }, ...[...Object.entries(vendorCategories).map(([value, label]) => ({ value, name: t(label) })), ...kinds.map(row => ({ value: `kind:${row.id}`, name: kindName(row, locale) }))].map(one => ({ ...one, count: rows.filter(vendor => choiceOf(vendor) === one.value).length })).filter(one => one.count).map(({ value, name, count }) => ({ value, label: t('{label} {count}', { label: name, count }) }))]} /></div>
    {!listed.length && <Empty icon="search" title={t('مفيش محل بالاسم ده')} />}
    {!!listed.length && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('المحلات وفروعها')}</caption><thead><tr><th scope="col">{t('المحل')}</th>{typed && <th scope="col">{t('أنواع الأكل')}</th>}<th scope="col">{t('الفروع')}</th><th scope="col">{t('الحالة')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
      <tbody>{listed.map(vendor => { const shown = opened === vendor.id; return <Fragment key={vendor.id}><tr data-current={shown || undefined}>
        <td className="cell-wide"><strong>{vendor.name}</strong><small>{shopKind(vendor, t, locale)}</small></td>
        {typed && <td className={vendor.cuisines?.length ? undefined : 'cell-none'}>{cuisineLine(vendor.cuisines, t) || <span className="muted">—</span>}</td>}
        <td>{vendor.branches.map(branch => branchName(vendor.name, branch.label) || branch.label).join(t('، '))}</td>
        <td><Badge tone={vendor.isActive && vendor.branches.some(takesOrders) ? 'success' : 'neutral'}>{!vendor.isActive ? t('متوقف') : vendor.branches.some(takesOrders) ? t('فاتح') : vendor.branches.some(branch => branch.isActive) ? t('مقفول دلوقتي') : t('مقفول')}</Badge></td>
        <td className="cell-actions"><RowOpen open={shown} label={t('تفاصيل {name}', { name: vendor.name })} onClick={() => setOpened(shown ? '' : vendor.id)} /></td></tr>
        {shown && <tr className="row-detail"><td colSpan={typed ? 5 : 4}>{(() => { const card = <article className="case-card" key={vendor.id}><header><div><h3>{vendor.name}</h3><p>{vendor.category === 'PHARMACY' ? t('{category} • مش بيظهر للعملاء لحد ما التراخيص تتراجع', { category: vendorCategories[vendor.category] }) : shopKind(vendor, t, locale)}</p></div><Badge tone={vendor.isActive ? 'success' : 'neutral'}>{vendor.isActive ? t('شغال') : t('متوقف')}</Badge></header>
      {vendor.category !== 'PHARMACY' && <CuisinePicker session={session} expired={expired} vendorId={vendor.id} saved={vendor.cuisines} reload={() => refreshVendor(vendor.id)} compact />}
      <div className="shop-pictures">{(['logo', 'cover'] as const).map(kind => <ShopPicture key={kind} session={session} vendor={vendor} kind={kind} state={vendor.pictures?.[kind]} staff desk={desk} reload={() => load()} />)}</div>
      <ul className="branch-list">{vendor.branches.map(branch => <li key={branch.id}><div><strong>{branch.label}</strong><span>{branch.addressText}</span>{branch.readyInSeconds === null ? <span className="warn-text">{t('محدش هيعرف يطلب من الفرع لحد ما تكتب وقت التجهيز.')}</span> : <span>{t('بيجهز في {time}', { time: minutesText(Math.ceil(branch.readyInSeconds / 60)) })}</span>}</div><Badge tone={takesOrders(branch) ? 'success' : 'neutral'}>{takesOrders(branch) ? t('فاتح') : branch.isActive ? t('مقفول دلوقتي') : branch.closedByStaff ? t('قفلته الإدارة') : t('قافل بنفسه')}</Badge>
        {open === branch.id ? <EditForm submit={t('حفظ الفرع')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => edit(branch, values, reason)}><Field name="label" label={t('اسم الفرع')} value={branch.label} decimal={false} /><Field name="address" label={t('العنوان')} value={branch.addressText} decimal={false} /><Ready value={branch.readyInSeconds === null ? undefined : String(Math.ceil(branch.readyInSeconds / 60))} /><label className="check"><input type="checkbox" name="isActive" defaultChecked={branch.isActive} />{t('الفرع فاتح وبيستقبل طلبات')}</label><PlacePicker session={session} regionId={branch.regionId} saved={{ lat: Number(branch.latitude), lng: Number(branch.longitude) }} /><p className="small-note">{t('راجع طلبات الفرع قبل ما تقفله: اللي لسه عنده هيقف.')}</p></EditForm> : <button disabled={locked} onClick={() => setOpen(branch.id)}>{t('تعديل {label}', { label: branch.label })}</button>}</li>)}</ul>
      {open === `add:${vendor.id}` ? <EditForm submit={t('حفظ الفرع الجديد')} busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send(`vendors/${vendor.id}/branches`, { branch: place(region, values), reason }, t('الفرع اتضاف.'), { done: () => load() })} reason={keepArabic('فرع جديد')}><PlaceFields session={session} region={region} near={near} /></EditForm> : <button disabled={locked} onClick={() => setOpen(`add:${vendor.id}`)}>{t('إضافة فرع لـ {name}', { name: vendor.name })}</button>}</article>; return card; })()}</td></tr>}</Fragment>; })}</tbody></table></div>}</>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('المحلات')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Vendors session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
