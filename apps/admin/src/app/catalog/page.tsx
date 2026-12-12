'use client';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, needsReview, parseProducts, parseVendors, type Product, productChanges, unscaled, type Vendor } from '../management.mjs';
import ProductPicture from '../product-picture';
import ShopPicture from '../shop-picture';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import ReviewQueue from './review';
import ImportPanel from './import-panel';
import OptionsEditor from './options-editor';
import { optionsSummary, parseOptionGroups } from '../product-options.mjs';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { egp, type WebSession } from '../web-session.mjs';

function ProductFields({ product, staff }: { product: Product | null; staff: boolean }) {
  return <><Field name="name" label="اسم المنتج" value={product?.name} decimal={false} /><Field name="section" label="القسم (مثلًا: مشروبات)" value={product?.section ?? ''} decimal={false} required={false} hint="العميل بيشوف المنتجات متقسمة بالأقسام" />
    <label>وصف للعميل (اختياري)<textarea name="description" defaultValue={product?.description ?? ''} maxLength={1000} rows={3} /></label><Field name="price" label="السعر بالجنيه" value={product ? unscaled(product.pricePiasters, 100) : undefined} hint={product?.optionGroups?.some(g => g.kind === 'SIZE') ? 'المنتج ليه أحجام: سعر كل حجم هو اللي بيتحسب' : undefined} /><Field name="stock" label="الكمية المتاحة" value={product ? String(product.stockQuantity) : undefined} />
    <Field name="weight" label="الوزن بالكيلو" value={unscaled(product?.weightGrams, 1000)} required={!product} hint="بيحدد المركبة المناسبة" /><Field name="volume" label="الحجم باللتر" value={unscaled(product?.volumeCm3, 1000)} required={!product} />
    <input type="hidden" name="cargoClass" value={product?.cargoClass ?? 'GENERAL'} />
    <label className="check"><input type="checkbox" name="isAvailable" defaultChecked={product?.isAvailable ?? true} />متاح للطلب دلوقتي</label>{staff && <label className="check"><input type="checkbox" name="isApproved" defaultChecked={product?.isApproved ?? false} />اتراجع ويظهر للعملاء</label>}</>;
}
function Catalog({ session, expired }: { session: WebSession; expired: () => void }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, staff = session.actor?.role !== 'MERCHANT';
  const [vendors, setVendors] = useState<Vendor[] | null>(null), [branch, setBranch] = useState(''), [rows, setRows] = useState<Product[] | null>(null), [more, setMore] = useState(false), [editing, setEditing] = useState(''), [options, setOptions] = useState(''), [notice, setNotice] = useState(''), [find, setFind] = useState('');
  const load = useCallback(async (id: string, cursor?: string) => {
    if (!cursor) { setRows(null); setEditing(''); }
    const page = parseProducts(await session.request(`branches/${encodeURIComponent(id)}/products${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`));
    setRows(old => cursor && old ? [...old, ...page] : page); setMore(page.length === 50);
  }, [session]);
  const readVendors = useCallback(async () => {
    const all: Vendor[] = []; for (let cursor = ''; ;) { const page = parseVendors(await session.request(`vendors${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)); all.push(...page); if (page.length < 50) break; cursor = page[page.length - 1].id; }
    setVendors(all); return all;
  }, [session]);
  const reloadVendors = async () => { await readVendors(); };
  useEffect(() => { read(async () => {
    const all = await readVendors(), branches = all.flatMap(vendor => vendor.branches); if (branches.length) { setBranch(branches[0].id); await load(branches[0].id); }
  });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, load]);
  const save = (product: Product | null, changes: Record<string, unknown>) => desk.send(product ? `products/${product.id}` : `branches/${branch}/products`, changes, !staff && (!product || needsReview(changes)) ? 'اتحفظ. المنتج هيظهر للعملاء بعد مراجعة الإدارة.' : 'المنتج اتحفظ.', () => load(branch), product ? 'PATCH' : 'POST');
  const shown = rows?.filter(row => row.name.includes(find.trim()));
  const shop = vendors?.find(vendor => vendor.branches.some(b => b.id === branch));
  return <><PageHead title="منتجات كل فرع" actions={<><button disabled={desk.busy || !branch} onClick={() => read(() => load(branch))}><Icon name="refresh" />تحديث</button><button className="primary" disabled={desk.busy || desk.uncertain || !branch} aria-expanded={editing === 'new'} onClick={() => setEditing(editing === 'new' ? '' : 'new')}>إضافة منتج</button></>}>{staff ? 'راجع المنتجات الجديدة قبل ما العملاء يشوفوها.' : 'السعر والكمية بيتغيروا فورًا. الاسم والوزن والحجم بيرجعوا لمراجعة الإدارة.'}</PageHead>
    {vendors && vendors.some(vendor => vendor.branches.length) && <div className="portal-controls"><label>الفرع<select value={branch} disabled={desk.busy || desk.uncertain} onChange={event => { const id = event.target.value; setBranch(id); read(() => load(id)); }}>{vendors.map(vendor => <optgroup key={vendor.id} label={vendor.name}>{vendor.branches.map(item => <option key={item.id} value={item.id}>{item.label}{!item.isActive && ' • مقفول'}</option>)}</optgroup>)}</select></label>
      <label>بحث في المعروض<input type="search" value={find} onChange={event => setFind(event.target.value)} /></label></div>}
    {shop && <section className="panel"><h3>صور {shop.name}</h3><div className="shop-pictures">{(['logo', 'cover'] as const).map(kind => <ShopPicture key={kind} session={session} vendor={shop} kind={kind} state={shop.pictures?.[kind]} staff={staff} desk={desk} reload={reloadVendors} />)}</div></section>}
    {branch && <ImportPanel session={session} expired={expired} branch={branch} onDone={() => read(() => load(branch))} />}
    <RecoveryStatus {...desk} />
    {notice && <p role="status" className="panel">{notice}</p>}
    {editing === 'new' && <section className="panel"><h3>منتج جديد</h3><EditForm submit="حفظ المنتج" busy={desk.busy || desk.uncertain} onCancel={() => setEditing('')} onSave={(values, reason) => save(null, productChanges(null, values, reason, staff))}><ProductFields product={null} staff={staff} /></EditForm></section>}
    {!rows && desk.busy && <Skeleton />}{vendors && !vendors.some(vendor => vendor.branches.length) && <Empty title="مفيش فروع مربوطة بحسابك">كلّم مسؤول الخدمة علشان يربط حسابك بالفرع.</Empty>}
    {shown && !shown.length && <Empty title={rows?.length ? 'مفيش منتج بالاسم ده في المعروض' : 'الفرع لسه مفيهوش منتجات'}>{rows?.length ? undefined : 'ابدأ بإضافة أول منتج.'}</Empty>}
    <div className="case-grid">{shown?.map(row => <article className="case-card" key={`${row.id}:${row.version}:${row.pendingImageId}:${row.imageId}`}><header><div><h3>{row.name}</h3><p>{row.weightGrams ? `${unscaled(row.weightGrams, 1000)} كجم` : 'الوزن ناقص'} • {row.volumeCm3 ? `${unscaled(row.volumeCm3, 1000)} لتر` : 'الحجم ناقص'}</p></div><Badge tone={!row.isApproved ? 'warning' : !row.isAvailable || !row.stockQuantity ? 'neutral' : 'success'}>{!row.isApproved ? 'مستني مراجعة الإدارة' : !row.isAvailable ? 'متوقف' : row.stockQuantity ? 'ظاهر للعملاء' : 'الكمية خلصت'}</Badge></header>
      <p className="case-total"><span>السعر</span><bdi>{egp(row.pricePiasters)}</bdi></p><p className="case-total muted"><span>الكمية</span><bdi>{row.stockQuantity}</bdi></p>
      {(() => { const summary = optionsSummary(parseOptionGroups(row.optionGroups)); return summary ? <p className="case-total muted"><span>الأحجام والإضافات</span><bdi>{summary}</bdi></p> : null; })()}
      <ProductPicture session={session} product={row} staff={staff} desk={desk} reload={() => load(branch)} />
      {options === row.id ? <OptionsEditor session={session} expired={expired} productId={row.id} productName={row.name} staff={staff} onSaved={(saved, message) => { setRows(old => old && old.map(item => item.id === saved.id ? saved : item)); setOptions(''); setNotice(message); }} onClose={() => setOptions('')} /> : <button disabled={desk.busy || desk.uncertain} onClick={() => { setNotice(''); setOptions(row.id); }}>{`أحجام وإضافات ${row.name}`}</button>}
      {editing === row.id ? <EditForm submit="حفظ التغيير" busy={desk.busy || desk.uncertain} onCancel={() => setEditing('')} onSave={(values, reason) => save(row, productChanges(row, values, reason, staff))}><ProductFields product={row} staff={staff} /></EditForm> : <button disabled={desk.busy || desk.uncertain} onClick={() => setEditing(row.id)}>{`تعديل ${row.name}`}</button>}</article>)}</div>
    {more && rows && <button disabled={desk.busy} onClick={() => read(() => load(branch, rows[rows.length - 1].id))}>منتجات أكتر</button>}</>;
}
function Products({ session, expired }: { session: WebSession; expired: () => void }) {
  const staff = session.actor?.role !== 'MERCHANT', [view, setView] = useState<'REVIEW' | 'ALL'>(staff ? 'REVIEW' : 'ALL');
  return <>{staff && <div className="filter-row"><Segments label="القسم" value={view} onChange={setView} options={[{ value: 'REVIEW', label: 'محتاج مراجعة' }, { value: 'ALL', label: 'منتجات كل فرع' }]} /></div>}
    {view === 'ALL' ? <Catalog session={session} expired={expired} /> : <RegionScope session={session} expired={expired}>{region => <ReviewQueue session={session} expired={expired} region={region} />}</RegionScope>}</>;
}
export default function Page() { return <SessionGate title="المنتجات" roles={['MERCHANT', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Products session={session} expired={expired} />}</SessionGate>; }
