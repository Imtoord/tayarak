'use client';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { accepted, needsReview, parseProducts, parseVendors, type Product, productChanges, unscaled, type Vendor } from '../management.mjs';
import ProductPicture from '../product-picture';
import { pictureSrc } from '../picture.mjs';
import ShopPicture from '../shop-picture';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import ReviewQueue from './review';
import ImportPanel from './import-panel';
import OptionsEditor from './options-editor';
import { optionsSummary, parseOptionGroups } from '../product-options.mjs';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

function ProductFields({ product, staff }: { product: Product | null; staff: boolean }) {
  const t = useT();
  return <><Field name="name" label={t('اسم المنتج')} value={product?.name} decimal={false} /><Field name="section" label={t('القسم (مثلًا: مشروبات)')} value={product?.section ?? ''} decimal={false} required={false} hint={t('العميل بيشوف المنتجات متقسمة بالأقسام')} />
    <label>{t('وصف للعميل (اختياري)')}<textarea name="description" defaultValue={product?.description ?? ''} maxLength={1000} rows={3} /></label><Field name="price" label={t('السعر بالجنيه')} value={product ? unscaled(product.pricePiasters, 100) : undefined} hint={product?.optionGroups?.some(g => g.kind === 'SIZE') ? t('المنتج ليه أحجام: سعر كل حجم هو اللي بيتحسب') : undefined} /><Field name="stock" label={t('الكمية المتاحة')} value={product ? String(product.stockQuantity) : undefined} />
    <Field name="weight" label={t('الوزن بالكيلو')} value={unscaled(product?.weightGrams, 1000)} required={!product} hint={t('بيحدد المركبة المناسبة')} /><Field name="volume" label={t('الحجم باللتر')} value={unscaled(product?.volumeCm3, 1000)} required={!product} />
    <input type="hidden" name="cargoClass" value={product?.cargoClass ?? 'GENERAL'} />
    <label className="check"><input type="checkbox" name="isAvailable" defaultChecked={product?.isAvailable ?? true} />{t('متاح للطلب دلوقتي')}</label>{staff && <label className="check"><input type="checkbox" name="isApproved" defaultChecked={product?.isApproved ?? false} />{t('اتراجع ويظهر للعملاء')}</label>}</>;
}
function Catalog({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, staff = session.actor?.role !== 'MERCHANT';
  const [vendors, setVendors] = useState<Vendor[] | null>(null), [branch, setBranch] = useState(''), [rows, setRows] = useState<Product[] | null>(null), [more, setMore] = useState(false), [editing, setEditing] = useState(''), [options, setOptions] = useState(''), [notice, setNotice] = useState(''), [find, setFind] = useState(''), [stock, setStock] = useState<'ALL' | 'IN' | 'LOW' | 'OUT'>('ALL'), [section, setSection] = useState(''), [picture, setPicture] = useState('');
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
  const save = (product: Product | null, changes: Record<string, unknown>) => desk.send(product ? `products/${product.id}` : `branches/${branch}/products`, changes, !staff && (!product || needsReview(changes)) ? t('اتحفظ. المنتج هيظهر للعملاء بعد مراجعة الإدارة.') : t('المنتج اتحفظ.'), () => load(branch), product ? 'PATCH' : 'POST');
  // Sheet 1's stock chips: what the shelf has, what is running out, and what is gone.
  const shelf = (row: Product) => !row.isAvailable || row.stockQuantity === 0 ? 'OUT' : row.stockQuantity <= 5 ? 'LOW' : 'IN';
  const sections = [...new Set((rows ?? []).map(row => row.section).filter((value): value is string => !!value))].sort();
  const shown = rows?.filter(row => row.name.includes(find.trim()) && (!section || row.section === section) && (stock === 'ALL' || shelf(row) === stock));
  const shop = vendors?.find(vendor => vendor.branches.some(b => b.id === branch));
  return <div className="catalog-page">
    <div className="catalog-toolbar">
      <label className="catalog-search"><Icon name="search" /><input type="search" value={find} placeholder={t('يبحث عن منتج...')} onChange={event => setFind(event.target.value)} /></label>
      {vendors && vendors.some(vendor => vendor.branches.length) && <label className="catalog-branch"><span className="visually-hidden">{t('الفرع')}</span><select value={branch} disabled={desk.busy || desk.uncertain} onChange={event => { const id = event.target.value; setBranch(id); read(() => load(id)); }}>{vendors.map(vendor => <optgroup key={vendor.id} label={vendor.name}>{vendor.branches.map(item => <option key={item.id} value={item.id}>{item.isActive ? item.label : t('{label} • مقفول', { label: item.label })}</option>)}</optgroup>)}</select></label>}
      <button className="primary" disabled={desk.busy || desk.uncertain || !branch} aria-expanded={editing === 'new'} onClick={() => setEditing(editing === 'new' ? '' : 'new')}>{t('إضافة منتج')}</button>
      <button className="catalog-icon" disabled={desk.busy || !branch} aria-label={t('تحديث')} title={t('تحديث')} onClick={() => read(() => load(branch))}><Icon name="refresh" /></button>
      <a className="catalog-icon" href="/merchant/notifications" aria-label={t('الإشعارات')} title={t('الإشعارات')}><Icon name="bell" /></a>
    </div>
    <div className="filter-row catalog-chips">
      <Segments<'ALL' | 'IN' | 'LOW' | 'OUT'> label={t('المخزون')} value={stock} disabled={desk.busy} onChange={setStock} options={[
        { value: 'ALL', label: t('الكل') },
        { value: 'IN', label: t('متوفر') },
        { value: 'LOW', label: t('قليل المخزون') },
        { value: 'OUT', label: t('غير متوفر') },
      ]} />
      {!!sections.length && <label className="catalog-section"><span className="visually-hidden">{t('التصنيف')}</span><select value={section} onChange={event => setSection(event.target.value)}><option value="">{t('كل التصنيفات')}</option>{sections.map(name => <option key={name} value={name}>{name}</option>)}</select></label>}
    </div>
    <RecoveryStatus {...desk} />
    {notice && <p role="status" className="panel">{t(notice)}</p>}
    {editing === 'new' && <section className="panel"><h3>{t('منتج جديد')}</h3><EditForm submit={t('حفظ المنتج')} busy={desk.busy || desk.uncertain} onCancel={() => setEditing('')} onSave={(values, reason) => save(null, productChanges(null, values, reason, staff))}><ProductFields product={null} staff={staff} /></EditForm></section>}
    {!rows && desk.busy && <Skeleton />}{vendors && !vendors.some(vendor => vendor.branches.length) && <Empty title={t('مفيش فروع مربوطة بحسابك')}>{t('كلّم مسؤول الخدمة علشان يربط حسابك بالفرع.')}</Empty>}
    {shown && !shown.length && <Empty title={rows?.length ? t('مفيش منتج مطابق للفلتر ده') : t('الفرع لسه مفيهوش منتجات')}>{rows?.length ? undefined : t('ابدأ بإضافة أول منتج.')}</Empty>}
    {!!shown?.length && <div className="table-scroll"><table className="catalog-table">
      <thead><tr><th scope="col">{t('المنتج')}</th><th scope="col">{t('السعر')}</th><th scope="col">{t('المخزون')}</th><th scope="col">{t('الحالة')}</th><th scope="col">{t('إجراءات')}</th></tr></thead>
      <tbody>{shown.map(row => { const state = shelf(row); return <tr key={`${row.id}:${row.version}:${row.pendingImageId}:${row.imageId}`} data-state={state}>
        <td className="catalog-name"><span className="catalog-thumb">{row.imageId ? <img src={pictureSrc(row.thumbUrl) ?? `/api/product-images/${row.imageId}?size=small`} alt="" width={40} height={40} loading="lazy" /> : <span className="no-picture"><Icon name="picture" /></span>}</span><span><strong>{row.name}</strong>{row.section && <small>{row.section}</small>}</span></td>
        <td><bdi>{money(row.pricePiasters)}</bdi></td>
        <td><bdi>{row.stockQuantity}</bdi> {t('قطعة')}</td>
        <td><Badge tone={state === 'OUT' ? 'danger' : state === 'LOW' ? 'warning' : 'success'}>{state === 'OUT' ? t('غير متوفر') : state === 'LOW' ? t('قليل المخزون') : t('متوفر')}</Badge></td>
        <td className="catalog-actions"><button type="button" className="switch" role="switch" aria-checked={row.isAvailable} aria-label={t('متاح للطلب: {name}', { name: row.name })} data-on={row.isAvailable || undefined} disabled={desk.busy || desk.uncertain} onClick={() => desk.send(`products/${row.id}`, { isAvailable: !row.isAvailable }, !row.isAvailable ? t('المنتج رجع متاح للطلب.') : t('المنتج اتوقف عن الطلب.'), () => load(branch))}><span /></button>
          <details className="kebab"><summary aria-label={t('إجراءات {name}', { name: row.name })}>⋮</summary><div className="kebab-menu"><button disabled={desk.busy || desk.uncertain} onClick={() => { setNotice(''); setPicture(''); setOptions(''); setEditing(row.id); }}>{t('تعديل')}</button><button disabled={desk.busy || desk.uncertain} onClick={() => { setNotice(''); setPicture(''); setEditing(''); setOptions(row.id); }}>{t('أحجام وإضافات')}</button><button disabled={desk.busy || desk.uncertain} onClick={() => { setNotice(''); setOptions(''); setEditing(''); setPicture(row.id); }}>{t('الصورة')}</button></div></details></td>
      </tr>; })}</tbody>
    </table></div>}
    {editing && editing !== 'new' && (() => { const row = rows?.find(item => item.id === editing); return row ? <section className="panel"><h3>{t('تعديل {name}', { name: row.name })}</h3><EditForm submit={t('حفظ التغيير')} busy={desk.busy || desk.uncertain} onCancel={() => setEditing('')} onSave={(values, reason) => save(row, productChanges(row, values, reason, staff))}><ProductFields product={row} staff={staff} /></EditForm></section> : null; })()}
    {options && (() => { const row = rows?.find(item => item.id === options); return row ? <section className="panel"><h3>{t('أحجام وإضافات {name}', { name: row.name })}</h3><OptionsEditor session={session} expired={expired} productId={row.id} productName={row.name} staff={staff} onSaved={(saved, message) => { setRows(old => old && old.map(item => item.id === saved.id ? saved : item)); setOptions(''); setNotice(message); }} onClose={() => setOptions('')} /></section> : null; })()}
    {picture && (() => { const row = rows?.find(item => item.id === picture); return row ? <section className="panel"><h3>{t('صورة {name}', { name: row.name })}</h3><ProductPicture session={session} product={row} staff={staff} desk={desk} reload={() => load(branch)} /><button onClick={() => setPicture('')}>{t('اقفل')}</button></section> : null; })()}
    <details className="catalog-more"><summary>{t('صور المحل وملف المنتجات')}</summary>
    {shop && <section className="panel"><h3>{t('صور {name}', { name: shop.name })}</h3><div className="shop-pictures">{(['logo', 'cover'] as const).map(kind => <ShopPicture key={kind} session={session} vendor={shop} kind={kind} state={shop.pictures?.[kind]} staff={staff} desk={desk} reload={reloadVendors} />)}</div></section>}
    {branch && <ImportPanel session={session} expired={expired} branch={branch} onDone={() => read(() => load(branch))} />}
    </details>
    {more && rows && <button disabled={desk.busy} onClick={() => read(() => load(branch, rows[rows.length - 1].id))}>{t('منتجات أكتر')}</button>}
  </div>;
}
function Products({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const staff = session.actor?.role !== 'MERCHANT', [view, setView] = useState<'REVIEW' | 'ALL'>(staff ? 'REVIEW' : 'ALL');
  return <>{staff && <div className="filter-row"><Segments label={t('القسم')} value={view} onChange={setView} options={[{ value: 'REVIEW', label: t('محتاج مراجعة') }, { value: 'ALL', label: t('منتجات كل فرع') }]} /></div>}
    {view === 'ALL' ? <Catalog session={session} expired={expired} /> : <RegionScope session={session} expired={expired}>{region => <ReviewQueue session={session} expired={expired} region={region} />}</RegionScope>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('المنتجات')} roles={['MERCHANT', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Products session={session} expired={expired} />}</SessionGate>; }
