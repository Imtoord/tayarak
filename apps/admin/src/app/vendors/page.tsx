'use client';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, type Branch, parseVendors, preparationSeconds, scaled, type Vendor, vendorCategories } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import ShopPicture from '../shop-picture';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

const place = (region: string, values: Record<string, unknown>) => ({ regionId: region, label: String(values.label).trim(), addressText: String(values.address).trim(), readyInSeconds: preparationSeconds(values.ready), latitude: scaled(values.latitude, 1e6, 'خط العرض', { max: 90e6 }) / 1e6, longitude: scaled(values.longitude, 1e6, 'خط الطول', { max: 180e6 }) / 1e6 });
const Ready = ({ value }: { value?: string }) => <Field name="ready" label="وقت التجهيز بالدقايق" value={value} hint="من قبول الطلب لحد ما يبقى جاهز" />;
const PlaceFields = () => <><Field name="label" label="اسم الفرع" decimal={false} /><Field name="address" label="العنوان" decimal={false} /><Ready value="15" /><Field name="latitude" label="خط العرض" hint="زي 30.0444" /><Field name="longitude" label="خط الطول" hint="زي 31.2357" /></>;
function Vendors({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [rows, setRows] = useState<Vendor[] | null>(null), [more, setMore] = useState(false), [open, setOpen] = useState('');
  const load = useCallback(async (cursor?: string) => {
    if (!cursor) { setRows(null); setOpen(''); }
    const page = parseVendors(await session.request(`vendors?regionId=${encodeURIComponent(region)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`));
    setRows(old => cursor && old ? [...old, ...page] : page); setMore(page.length === 50);
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const edit = (branch: Branch, values: Record<string, unknown>, reason: string) => desk.send(`branches/${branch.id}`, { label: String(values.label).trim(), addressText: String(values.address).trim(), ...(values.isActive === branch.isActive ? {} : { isActive: values.isActive === true }), readyInSeconds: preparationSeconds(values.ready), reason }, 'بيانات الفرع اتحفظت.', () => load(), 'PATCH');
  return <><PageHead title="المحلات وفروعها" actions={<><button disabled={desk.busy} onClick={() => read(() => load())}><Icon name="refresh" />تحديث</button><button className="primary" disabled={locked} aria-expanded={open === 'new'} onClick={() => setOpen(open === 'new' ? '' : 'new')}>إضافة محل</button></>}>الفرع المقفول مش بيظهر للعملاء، وطلباته اللي المندوب لسه مااستلمهاش بتقف لحد ما يفتح.</PageHead>
    <RecoveryStatus {...desk} />
    {open === 'new' && <section className="panel"><h3>محل جديد بأول فرع</h3><EditForm submit="حفظ المحل" busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send('vendors', { name: String(values.name).trim(), category: values.category, branch: place(region, values), reason }, 'المحل اتضاف. ضيف منتجاته من صفحة المنتجات.', () => load())}>
      <Field name="name" label="اسم المحل" decimal={false} /><label>النوع<select name="category" required defaultValue=""><option value="" disabled>اختار النوع</option>{Object.entries(vendorCategories).map(([value, label]) => <option key={value} value={value}>{label}{value === 'PHARMACY' && ' • مش بيظهر للعملاء'}</option>)}</select></label><PlaceFields /></EditForm></section>}
    {!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title="المنطقة لسه مفيهاش محلات">ابدأ بإضافة أول محل.</Empty>}
    <div className="case-grid">{rows?.map(vendor => <article className="case-card" key={vendor.id}><header><div><h3>{vendor.name}</h3><p>{vendorCategories[vendor.category]}{vendor.category === 'PHARMACY' && ' • مش بيظهر للعملاء لحد ما التراخيص تتراجع'}</p></div><Badge tone={vendor.isActive ? 'success' : 'neutral'}>{vendor.isActive ? 'شغال' : 'متوقف'}</Badge></header>
      <div className="shop-pictures">{(['logo', 'cover'] as const).map(kind => <ShopPicture key={kind} session={session} vendor={vendor} kind={kind} state={vendor.pictures?.[kind]} staff desk={desk} reload={() => load()} />)}</div>
      <ul className="branch-list">{vendor.branches.map(branch => <li key={branch.id}><div><strong>{branch.label}</strong><span>{branch.addressText}</span>{branch.readyInSeconds === null ? <span className="warn-text">محدش هيعرف يطلب من الفرع لحد ما تكتب وقت التجهيز.</span> : <span>بيجهز في {Math.ceil(branch.readyInSeconds / 60)} دقيقة</span>}</div><Badge tone={branch.isActive ? 'success' : 'neutral'}>{branch.isActive ? 'فاتح' : branch.closedByStaff ? 'قفلته الإدارة' : 'قافل بنفسه'}</Badge>
        {open === branch.id ? <EditForm submit="حفظ الفرع" busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => edit(branch, values, reason)}><Field name="label" label="اسم الفرع" value={branch.label} decimal={false} /><Field name="address" label="العنوان" value={branch.addressText} decimal={false} /><Ready value={branch.readyInSeconds === null ? undefined : String(Math.ceil(branch.readyInSeconds / 60))} /><label className="check"><input type="checkbox" name="isActive" defaultChecked={branch.isActive} />الفرع فاتح وبيستقبل طلبات</label><p className="small-note">راجع طلبات الفرع قبل ما تقفله: اللي لسه عنده هيقف.</p></EditForm> : <button disabled={locked} onClick={() => setOpen(branch.id)}>{`تعديل ${branch.label}`}</button>}</li>)}</ul>
      {open === `add:${vendor.id}` ? <EditForm submit="حفظ الفرع الجديد" busy={locked} onCancel={() => setOpen('')} onSave={(values, reason) => desk.send(`vendors/${vendor.id}/branches`, { branch: place(region, values), reason }, 'الفرع اتضاف.', () => load())}><PlaceFields /></EditForm> : <button disabled={locked} onClick={() => setOpen(`add:${vendor.id}`)}>{`إضافة فرع لـ ${vendor.name}`}</button>}</article>)}</div>
    {more && rows && <button disabled={desk.busy} onClick={() => read(() => load(rows[rows.length - 1].id))}>محلات أكتر</button>}</>;
}
export default function Page() { return <SessionGate title="المحلات" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Vendors session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
