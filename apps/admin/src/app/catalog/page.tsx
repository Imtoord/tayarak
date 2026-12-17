'use client';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import EditForm, { Field } from '../edit-form';
import { cairoLocal } from '../promotions.mjs';
import { accepted, needsReview, parseProducts, parseVendors, type Product, productChanges, unscaled, type Vendor } from '../management.mjs';
import ProductPicture from '../product-picture';
import ShopPicture from '../shop-picture';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import ReviewQueue from './review';
import ImportPanel from './import-panel';
import OptionsEditor from './options-editor';
import QuickProduct from './quick-product';
import { optionsSummary, parseOptionGroups } from '../product-options.mjs';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';
import { Select } from '../select';

function ProductFields({ product, staff }: { product: Product | null; staff: boolean }) {
  const t = useT();
  return <><Field name="name" label={t('اسم المنتج')} value={product?.name} decimal={false} /><Field name="section" label={t('القسم (مثلًا: مشروبات)')} value={product?.section ?? ''} decimal={false} required={false} hint={t('العميل بيشوف المنتجات متقسمة بالأقسام')} />
    <label>{t('وصف للعميل (اختياري)')}<textarea name="description" defaultValue={product?.description ?? ''} maxLength={1000} rows={3} /></label><Field name="price" label={t('السعر بالجنيه')} value={product ? unscaled(product.pricePiasters, 100) : undefined} hint={product?.optionGroups?.some(g => g.kind === 'SIZE') ? t('المنتج ليه أحجام: سعر كل حجم هو اللي بيتحسب') : undefined} /><Field name="stock" label={t('الكمية المتاحة')} value={product ? String(product.stockQuantity) : undefined} />
    <Field name="wasPrice" label={t('السعر قبل العرض بالجنيه (اختياري)')} value={unscaled(product?.wasPricePiasters, 100)} required={false} hint={t('اكتبه لو المنتج عليه عرض: بيظهر متشطب جنب السعر في «عروض». العميل بيدفع السعر بس.')} />
    <label>{t('العرض لحد (اختياري، بتوقيت القاهرة)')}<input type="datetime-local" name="offerEndsAt" defaultValue={product?.offerEndsAt ? cairoLocal(product.offerEndsAt) : ''} /><small>{t('سيبه فاضي لو العرض مفتوح لحد ما تشيله.')}</small></label>
    <Field name="weight" label={t('الوزن بالكيلو')} value={unscaled(product?.weightGrams, 1000)} required={!product} hint={t('بيحدد المركبة المناسبة')} /><Field name="volume" label={t('الحجم باللتر')} value={unscaled(product?.volumeCm3, 1000)} required={!product} />
    <input type="hidden" name="cargoClass" value={product?.cargoClass ?? 'GENERAL'} />
    <label className="check"><input type="checkbox" name="isAvailable" defaultChecked={product?.isAvailable ?? true} />{t('متاح للطلب دلوقتي')}</label>{staff && <label className="check"><input type="checkbox" name="isApproved" defaultChecked={product?.isApproved ?? false} />{t('اتراجع ويظهر للعملاء')}</label>}</>;
}
function Catalog({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, staff = session.actor?.role !== 'MERCHANT';
  const [vendors, setVendors] = useState<Vendor[] | null>(null), [branch, setBranch] = useState(''), [rows, setRows] = useState<Product[] | null>(null), [more, setMore] = useState(false), [editing, setEditing] = useState(''), [options, setOptions] = useState(''), [notice, setNotice] = useState(''), [find, setFind] = useState('');
  // keepOpen: after the quick form saved a product, the list is read again with the form left open, so its «اتحفظ»
  // line stays on screen (QA 2026-12-17: closing and reopening the form wiped it).
  const load = useCallback(async (id: string, cursor?: string, keepOpen = false) => {
    if (!cursor) { if (!keepOpen) { setRows(null); setEditing(''); } }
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
  const shown = rows?.filter(row => row.name.includes(find.trim()));
  const shop = vendors?.find(vendor => vendor.branches.some(b => b.id === branch));
  return <><PageHead title={t('منتجات كل فرع')} actions={<><button disabled={desk.busy || !branch} onClick={() => read(() => load(branch))}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button><button className="primary" disabled={desk.busy || desk.uncertain || !branch} aria-expanded={editing === 'new'} onClick={() => setEditing(editing === 'new' ? '' : 'new')}>{t('إضافة منتج')}</button></>}>{staff ? t('راجع المنتجات الجديدة قبل ما العملاء يشوفوها.') : t('السعر والكمية بيتغيروا فورًا. الاسم والوزن والحجم بيرجعوا لمراجعة الإدارة.')}</PageHead>
    {vendors && vendors.some(vendor => vendor.branches.length) && <div className="portal-controls"><label>{t('الفرع')}<Select value={branch} disabled={desk.busy || desk.uncertain} onChange={event => { const id = event.target.value; setBranch(id); read(() => load(id)); }}>{vendors.map(vendor => <optgroup key={vendor.id} label={vendor.name}>{vendor.branches.map(item => <option key={item.id} value={item.id}>{item.isActive ? item.label : t('{label} • مقفول', { label: item.label })}</option>)}</optgroup>)}</Select></label>
      <label>{t('بحث في المعروض')}<input type="search" value={find} onChange={event => setFind(event.target.value)} /></label></div>}
    <div className="shop-tools">
    {shop && <details className="panel" open={[shop.pictures?.logo, shop.pictures?.cover].some(state => state?.refusedBecause) || undefined}><summary>{t('صور {name}', { name: shop.name })}</summary><div className="shop-pictures">{(['logo', 'cover'] as const).map(kind => <ShopPicture key={kind} session={session} vendor={shop} kind={kind} state={shop.pictures?.[kind]} staff={staff} desk={desk} reload={reloadVendors} />)}</div></details>}
    {branch && <ImportPanel session={session} expired={expired} branch={branch} onDone={() => read(() => load(branch))} />}</div>
    <RecoveryStatus {...desk} />
    {notice && <p role="status" className="panel">{t(notice)}</p>}
    {editing === 'new' && branch && <QuickProduct session={session} branch={branch} staff={staff} sections={[...new Set((rows ?? []).map(row => row.section).filter((name): name is string => !!name))]} onSaved={async () => { await load(branch, undefined, true); }} onClose={() => setEditing('')} />}
    {!rows && desk.busy && <Skeleton />}{vendors && !vendors.some(vendor => vendor.branches.length) && <Empty title={t('مفيش فروع مربوطة بحسابك')}>{t('كلّم مسؤول الخدمة علشان يربط حسابك بالفرع.')}</Empty>}
    {shown && !shown.length && <Empty title={rows?.length ? t('مفيش منتج بالاسم ده في المعروض') : t('الفرع لسه مفيهوش منتجات')}>{rows?.length ? undefined : t('ابدأ بإضافة أول منتج.')}</Empty>}
    <div className="case-grid">{shown?.map(row => <article className="case-card product-card" key={`${row.id}:${row.version}:${row.pendingImageId}:${row.imageId}`}><header><div><h3>{row.name}</h3><p>{row.weightGrams ? t('{weight} كجم', { weight: unscaled(row.weightGrams, 1000) }) : t('الوزن ناقص')} • {row.volumeCm3 ? t('{volume} لتر', { volume: unscaled(row.volumeCm3, 1000) }) : t('الحجم ناقص')}</p></div><Badge tone={!row.isApproved ? 'warning' : !row.isAvailable || !row.stockQuantity ? 'neutral' : 'success'}>{!row.isApproved ? t('مستني مراجعة الإدارة') : !row.isAvailable ? t('متوقف') : row.stockQuantity ? t('ظاهر للعملاء') : t('الكمية خلصت')}</Badge></header>
      <div className="product-facts"><p className="case-total"><span>{t('السعر')}</span><bdi>{money(row.pricePiasters)}</bdi></p><p className="case-total muted"><span>{t('الكمية')}</span><bdi>{row.stockQuantity}</bdi></p>
      {row.wasPricePiasters ? <p className="case-total muted"><span>{row.offerEndsAt ? t('عرض لحد {when} • كان', { when: date(row.offerEndsAt) }) : t('عليه عرض • كان')}</span><bdi><s>{money(row.wasPricePiasters)}</s></bdi></p> : null}
      {(() => { const summary = optionsSummary(parseOptionGroups(row.optionGroups)); return summary ? <p className="case-total muted"><span>{t('الأحجام والإضافات')}</span><bdi>{summary}</bdi></p> : null; })()}</div>
      <ProductPicture session={session} product={row} staff={staff} desk={desk} reload={() => load(branch)} />
      {options === row.id && <OptionsEditor session={session} expired={expired} productId={row.id} productName={row.name} staff={staff} onSaved={(saved, message) => { setRows(old => old && old.map(item => item.id === saved.id ? saved : item)); setOptions(''); setNotice(message); }} onClose={() => setOptions('')} />}
      {editing === row.id && <EditForm submit={t('حفظ التغيير')} busy={desk.busy || desk.uncertain} onCancel={() => setEditing('')} onSave={(values, reason) => save(row, productChanges(row, values, reason, staff))}><ProductFields product={row} staff={staff} /></EditForm>}
      {(editing !== row.id || options !== row.id) && <div className="card-actions">{editing !== row.id && <button disabled={desk.busy || desk.uncertain} aria-label={t('تعديل {name}', { name: row.name })} onClick={() => setEditing(row.id)}>{t('تعديل')}</button>}{options !== row.id && <button disabled={desk.busy || desk.uncertain} aria-label={t('أحجام وإضافات {name}', { name: row.name })} onClick={() => { setNotice(''); setOptions(row.id); }}>{t('أحجام وإضافات')}</button>}</div>}</article>)}</div>
    {more && rows && <button disabled={desk.busy} onClick={() => read(() => load(branch, rows[rows.length - 1].id))}>{t('منتجات أكتر')}</button>}</>;
}
function Products({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const staff = session.actor?.role !== 'MERCHANT', [view, setView] = useState<'REVIEW' | 'ALL'>(staff ? 'REVIEW' : 'ALL');
  return <>{staff && <div className="filter-row"><Segments label={t('القسم')} value={view} onChange={setView} options={[{ value: 'REVIEW', label: t('محتاج مراجعة') }, { value: 'ALL', label: t('منتجات كل فرع') }]} /></div>}
    {view === 'ALL' ? <Catalog session={session} expired={expired} /> : <RegionScope session={session} expired={expired}>{region => <ReviewQueue session={session} expired={expired} region={region} />}</RegionScope>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('المنتجات')} roles={['MERCHANT', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Products session={session} expired={expired} />}</SessionGate>; }
