'use client';
import { useI18n, useT } from '../../l10n/provider';
import { Fragment, useCallback, useEffect, useState } from 'react';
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
import { Badge, Empty, Icon, PageHead, Segments, Skeleton, Switch, TopBar } from '../ui';
import CuisinePicker from '../cuisine-picker';
import { availabilityChange, availabilityWord, inSection, matching, menuSections } from '../menu.mjs';
import { pictureSrc } from '../picture.mjs';
import { useSharedSession } from '../session-provider';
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
  const [section, setSection] = useState<string | null>(null);
  // keepOpen: after the quick form saved a product, the list is read again with the form left open, so its «اتحفظ»
  // line stays on screen (QA 2026-12-17: closing and reopening the form wiped it). The switch reads again the same way.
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
  const available = (row: Product, on: boolean) => desk.send(`products/${row.id}`, availabilityChange(row, on), on ? t('«{name}» رجع متاح للطلب.', { name: row.name }) : t('«{name}» اتقفل ومش هيتطلب لحد ما ترجّعه.', { name: row.name }), () => load(branch, undefined, true), 'PATCH');
  const sections = menuSections(rows), shown = matching(rows, find).filter(row => inSection(row, section)), locked = desk.busy || desk.uncertain;
  const shop = vendors?.find(vendor => vendor.branches.some(b => b.id === branch));
  const branches = vendors?.flatMap(vendor => vendor.branches) ?? [];
  const thumb = (row: Product) => row.imageId
    // eslint-disable-next-line @next/next/no-img-element
    ? <img className="thumb" src={pictureSrc(row.thumbUrl) ?? `/api/product-images/${row.imageId}?size=small`} alt="" width={48} height={48} />
    : <span className="thumb empty" aria-hidden="true"><Icon name="food" /></span>;
  return <><TopBar>
      {branches.length > 1 && <label className="topbar-select"><span className="visually-hidden">{t('الفرع')}</span><Select value={branch} disabled={locked} onChange={event => { const id = event.target.value; setBranch(id); setSection(null); read(() => load(id)); }}>{vendors!.map(vendor => <optgroup key={vendor.id} label={vendor.name}>{vendor.branches.map(item => <option key={item.id} value={item.id}>{item.isActive ? item.label : t('{label} • مقفول', { label: item.label })}</option>)}</optgroup>)}</Select></label>}
      {!!rows?.length && <label className="topbar-search"><Icon name="search" /><span className="visually-hidden">{t('بحث في المعروض')}</span><input type="search" value={find} onChange={event => setFind(event.target.value)} placeholder={t('دوّر على منتج…')} /></label>}
      <button className="icon-button" disabled={desk.busy || !branch} aria-label={t('تحديث')} onClick={() => read(() => load(branch))}><Icon name="refresh" /></button>
      <button className="primary" disabled={locked || !branch} aria-expanded={editing === 'new'} onClick={() => setEditing(editing === 'new' ? '' : 'new')}><Icon name="plus" /><span className="label">{t('منتج جديد')}</span></button></TopBar>
    <PageHead title={t('منتجات كل فرع')}>{staff ? t('راجع المنتجات الجديدة قبل ما العملاء يشوفوها.') : t('السعر والكمية بيتغيروا فورًا. الاسم والوزن والحجم بيرجعوا لمراجعة الإدارة.')}</PageHead>
    {shop && shop.category !== 'PHARMACY' && <CuisinePicker key={shop.id} session={session} expired={expired} vendorId={shop.id} saved={shop.cuisines} reload={reloadVendors} />}
    <RecoveryStatus {...desk} />
    {notice && <p role="status" className="portal-success">{t(notice)}</p>}
    {editing === 'new' && branch && <QuickProduct session={session} branch={branch} staff={staff} sections={sections.map(row => row.name).filter(Boolean)} onSaved={async () => { await load(branch, undefined, true); }} onClose={() => setEditing('')} />}
    {!rows && desk.busy && <Skeleton />}{vendors && !vendors.some(vendor => vendor.branches.length) && <Empty title={t('مفيش فروع مربوطة بحسابك')}>{t('كلّم مسؤول الخدمة علشان يربط حسابك بالفرع.')}</Empty>}
    {rows && !rows.length && <Empty title={t('الفرع لسه مفيهوش منتجات')}>{t('ابدأ بإضافة أول منتج.')}</Empty>}
    {!!rows?.length && <div className="menu-layout">
      <nav className="menu-sections" aria-label={t('أقسام المنيو')}><h2>{t('أقسام المنيو')}</h2>
        <button type="button" aria-pressed={section === null} onClick={() => setSection(null)}><span>{t('كل المنتجات')}</span><span className="menu-count">{rows.length}</span></button>
        {sections.map(row => <button type="button" key={row.name} aria-pressed={section === row.name} onClick={() => setSection(row.name)}><span>{row.name || t('من غير قسم')}</span><span className="menu-count">{row.count}</span></button>)}
        <p className="small-note">{t('القسم بيتكتب في المنتج نفسه: عدّل المنتج واكتب اسم القسم.')}</p></nav>
      <div className="table-card">
        {!shown.length ? <Empty title={t('مفيش منتج بالاسم ده في المعروض')} /> : <table className="data-table menu-table"><caption className="visually-hidden">{t('منتجات {section}', { section: section === null ? t('كل المنتجات') : section || t('من غير قسم') })}</caption>
          <thead><tr><th scope="col"><span className="visually-hidden">{t('الصورة')}</span></th><th scope="col">{t('المنتج')}</th><th scope="col">{t('السعر')}</th><th scope="col">{t('الحالة')}</th><th scope="col"><span className="visually-hidden">{t('تعديل')}</span></th></tr></thead>
          <tbody>{shown.map(row => { const summary = optionsSummary(parseOptionGroups(row.optionGroups)), open = editing === row.id || options === row.id; return <Fragment key={`${row.id}:${row.version}:${row.pendingImageId}:${row.imageId}`}>
            <tr data-off={!row.isAvailable || undefined}><td className="cell-thumb">{thumb(row)}</td>
              <td className="cell-name"><strong>{row.name}</strong><small>{[row.description, summary && t('الأحجام والإضافات: {summary}', { summary }), t('الكمية: {count}', { count: row.stockQuantity })].filter(Boolean).join(' • ')}</small>
                {!row.isApproved && <Badge tone="warning">{t('مستني مراجعة الإدارة')}</Badge>}{(!row.weightGrams || !row.volumeCm3) && <Badge tone="warning">{t('الوزن أو الحجم ناقص')}</Badge>}</td>
              <td className="cell-price"><bdi>{money(row.pricePiasters)}</bdi>{row.wasPricePiasters ? <> <s><bdi>{money(row.wasPricePiasters)}</bdi></s> <Badge tone="danger">{row.offerEndsAt ? t('عرض لحد {when}', { when: date(row.offerEndsAt) }) : t('عرض')}</Badge></> : null}</td>
              <td className="cell-state"><Switch on={row.isAvailable} disabled={locked} label={t('{state} • {name}', { state: t(availabilityWord(row)), name: row.name })} onChange={on => available(row, on)}>{t(availabilityWord(row))}</Switch></td>
              <td className="cell-actions"><button className="icon-button" disabled={locked} aria-expanded={editing === row.id} aria-label={t('تعديل {name}', { name: row.name })} onClick={() => { setOptions(''); setEditing(editing === row.id ? '' : row.id); }}><Icon name="edit" /></button>
                <button className="icon-button" disabled={locked} aria-expanded={options === row.id} aria-label={t('أحجام وإضافات {name}', { name: row.name })} onClick={() => { setNotice(''); setEditing(''); setOptions(options === row.id ? '' : row.id); }}><Icon name="more" /></button></td></tr>
            {open && <tr className="row-detail"><td colSpan={5}>
              {/* The product form (design v5): picture and details on one side, sizes and add-ons on the other. */}
              {editing === row.id && <div className="product-form"><div className="screen-part"><ProductPicture session={session} product={row} staff={staff} desk={desk} reload={() => load(branch)} /><EditForm submit={t('حفظ التغيير')} busy={locked} onCancel={() => setEditing('')} onSave={(values, reason) => save(row, productChanges(row, values, reason, staff))}><ProductFields product={row} staff={staff} /></EditForm></div>
                <OptionsEditor session={session} expired={expired} productId={row.id} productName={row.name} staff={staff} onSaved={(saved, message) => { setRows(old => old && old.map(item => item.id === saved.id ? saved : item)); setNotice(message); }} onClose={() => setEditing('')} /></div>}
              {options === row.id && <OptionsEditor session={session} expired={expired} productId={row.id} productName={row.name} staff={staff} onSaved={(saved, message) => { setRows(old => old && old.map(item => item.id === saved.id ? saved : item)); setOptions(''); setNotice(message); }} onClose={() => setOptions('')} />}
            </td></tr>}</Fragment>; })}</tbody></table>}
        {more && <button disabled={desk.busy} onClick={() => read(() => load(branch, rows[rows.length - 1].id))}>{t('منتجات أكتر')}</button>}</div>
    </div>}
    <div className="shop-tools">
    {shop && <details className="panel" open={[shop.pictures?.logo, shop.pictures?.cover].some(state => state?.refusedBecause) || undefined}><summary>{t('صور {name}', { name: shop.name })}</summary><div className="shop-pictures">{(['logo', 'cover'] as const).map(kind => <ShopPicture key={kind} session={session} vendor={shop} kind={kind} state={shop.pictures?.[kind]} staff={staff} desk={desk} reload={reloadVendors} />)}</div></details>}
    {branch && <ImportPanel session={session} expired={expired} branch={branch} onDone={() => read(() => load(branch))} />}</div></>;
}
function Products({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const staff = session.actor?.role !== 'MERCHANT', [view, setView] = useState<'REVIEW' | 'ALL'>(staff ? 'REVIEW' : 'ALL');
  return <>{staff && <div className="filter-row"><Segments label={t('القسم')} value={view} onChange={setView} options={[{ value: 'REVIEW', label: t('محتاج مراجعة') }, { value: 'ALL', label: t('منتجات كل فرع') }]} /></div>}
    {view === 'ALL' ? <Catalog session={session} expired={expired} /> : <RegionScope session={session} expired={expired}>{region => <ReviewQueue session={session} expired={expired} region={region} />}</RegionScope>}</>;
}
export default function Page() {
  // A shop calls it «المنيو» (design v5); staff look after the products of many shops.
  const t = useT(), { actor } = useSharedSession(); return <SessionGate title={actor?.role === 'MERCHANT' ? t('المنيو') : t('المنتجات')} roles={['MERCHANT', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Products session={session} expired={expired} />}</SessionGate>; }
