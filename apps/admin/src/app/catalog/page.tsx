'use client';
import { useI18n, useT } from '../../l10n/provider';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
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
import { type QuickHold, useQuickHold } from './quick-parts';
import QuickProduct from './quick-product';
import { optionsSummary, parseOptionGroups, startingPrice } from '../product-options.mjs';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton, Switch, TopBar } from '../ui';
import CuisinePicker from '../cuisine-picker';
import { cuisineLine } from '../cuisines.mjs';
import { branchName } from '../names.mjs';
import { availabilityChange, availabilityWord, inSection, matching, menuSections, offerState } from '../menu.mjs';
import { pictureSrc } from '../picture.mjs';
import { useSharedSession } from '../session-provider';
import { useRecovery } from '../use-recovery';
import { readAllPages, type WebSession } from '../web-session.mjs';
import { Select } from '../select';

/**
 * The form stays open while the sizes beside it, the picture or the switch save the same product. So every field is keyed
 * by its saved value: only one that really changed starts over, and what is typed in the others stays.
 */
function ProductFields({ product, staff }: { product: Product; staff: boolean }) {
  const t = useT();
  return <><Field key={`name:${product.name}`} name="name" label={t('اسم المنتج')} value={product.name} decimal={false} /><Field key={`section:${product.section}`} name="section" label={t('القسم (مثلًا: مشروبات)')} value={product.section ?? ''} decimal={false} required={false} hint={t('العميل بيشوف المنتجات متقسمة بالأقسام')} />
    <label key={`description:${product.description}`}>{t('وصف للعميل (اختياري)')}<textarea name="description" defaultValue={product.description ?? ''} maxLength={1000} rows={3} /></label><Field key={`price:${product.pricePiasters}`} name="price" label={t('السعر بالجنيه')} value={unscaled(product.pricePiasters, 100)} hint={product.optionGroups?.some(g => g.kind === 'SIZE') ? t('المنتج ليه أحجام: سعر كل حجم هو اللي بيتحسب') : undefined} /><Field key={`stock:${product.stockQuantity}`} name="stock" label={t('الكمية المتاحة')} value={String(product.stockQuantity)} />
    <Field key={`wasPrice:${product.wasPricePiasters}`} name="wasPrice" label={t('السعر قبل العرض بالجنيه (اختياري)')} value={unscaled(product.wasPricePiasters, 100)} required={false} hint={t('اكتبه لو المنتج عليه عرض: بيظهر متشطب جنب السعر في «عروض». العميل بيدفع السعر بس.')} />
    <label key={`offerEndsAt:${product.offerEndsAt}`}>{t('العرض لحد (اختياري، بتوقيت القاهرة)')}<input type="datetime-local" name="offerEndsAt" defaultValue={product.offerEndsAt ? cairoLocal(product.offerEndsAt) : ''} /><small>{t('سيبه فاضي لو العرض مفتوح لحد ما تشيله.')}</small></label>
    <Field key={`weight:${product.weightGrams}`} name="weight" label={t('الوزن بالكيلو')} value={unscaled(product.weightGrams, 1000)} required={false} hint={t('بيحدد المركبة المناسبة')} /><Field key={`volume:${product.volumeCm3}`} name="volume" label={t('الحجم باللتر')} value={unscaled(product.volumeCm3, 1000)} required={false} />
    <input type="hidden" name="cargoClass" value={product.cargoClass ?? 'GENERAL'} />
    <label key={`isAvailable:${product.isAvailable}`} className="check"><input type="checkbox" name="isAvailable" defaultChecked={product.isAvailable} />{t('متاح للطلب دلوقتي')}</label>{staff && <label key={`isApproved:${product.isApproved}`} className="check"><input type="checkbox" name="isApproved" defaultChecked={product.isApproved} />{t('يظهر للعملاء')}</label>}</>;
}
function Catalog({ session, expired, hold }: { session: WebSession; expired: () => void; hold: QuickHold }) {
  const { t, money, date } = useI18n();
  const answer = useRef<unknown>(null), keep = useCallback(<T,>(row: T) => { answer.current = accepted(row); return row; }, []);
  const desk = useRecovery(session, expired, keep), { read } = desk, staff = session.actor?.role !== 'MERCHANT';
  const [vendors, setVendors] = useState<Vendor[] | null>(null), [branch, setBranch] = useState(''), [rows, setRows] = useState<Product[] | null>(null), [adding, setAdding] = useState(false), [editing, setEditing] = useState(''), [options, setOptions] = useState(''), [notice, setNotice] = useState(''), [find, setFind] = useState('');
  const [section, setSection] = useState<string | null>(null), sizesUnsaved = useRef(false), [added, setAdded] = useState(false), [round, setRound] = useState(0);
  // Every page of the branch, so the search and the section counts are of the whole menu; the first products show at once.
  // keepOpen: the list is read again with the open product left alone, so whatever is typed stays on screen. The quick form
  // stays through every read, with its «اتحفظ» line (QA 2026-12-17).
  const load = useCallback(async (id: string, keepOpen = false) => {
    const path = `branches/${encodeURIComponent(id)}/products`;
    if (keepOpen) { setRows(parseProducts(await readAllPages(session, path))); return; }
    setRows(null); setEditing('');
    await readAllPages(session, path, page => { const next = parseProducts(page); setRows(old => [...old ?? [], ...next]); });
  }, [session]);
  const readVendors = useCallback(async () => { const all = parseVendors(await readAllPages(session, 'vendors')); setVendors(all); return all; }, [session]);
  const reloadVendors = async () => { await readVendors(); };
  useEffect(() => { read(async () => {
    const all = await readVendors(), branches = all.flatMap(vendor => vendor.branches); if (branches.length) { setBranch(branches[0].id); await load(branches[0].id); }
  });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, load]);
  // The quick form saves beside the desk, which does one thing at a time and drops what comes while it reads a long menu:
  // the list is read again as soon as the desk is free.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (added && !desk.busy) read(() => { setAdded(false); return load(branch, true); }); }, [added, desk.busy]);
  const replace = (saved: Product) => setRows(old => old && old.map(item => item.id === saved.id ? saved : item));
  // The service answers with the saved product, so only its row changes and the list keeps its place. No answer means a
  // refusal: somebody else changed the product, so the list is read again under the open form.
  const change = (row: Product, changes: Record<string, unknown>, success: string, saved?: () => void) => {
    answer.current = null;
    desk.send(`products/${row.id}`, changes, success, async () => { if (!answer.current) return load(branch, true); replace(parseProducts([answer.current])[0]); saved?.(); }, 'PATCH');
  };
  // Sizes typed beside the form and not saved yet keep it open.
  const save = (row: Product, changes: Record<string, unknown>) => change(row, changes, waits && needsReview(changes) ? t('اتحفظ. المنتج هيظهر للعملاء بعد مراجعة الإدارة.') : t('المنتج اتحفظ.'), () => { if (!sizesUnsaved.current) setEditing(''); });
  const available = (row: Product, on: boolean) => change(row, availabilityChange(row, on), on ? t('«{name}» رجع متاح للطلب.', { name: row.name }) : t('«{name}» اتقفل ومش هيتطلب لحد ما ترجّعه.', { name: row.name }));
  const sections = menuSections(rows), shown = matching(rows, find).filter(row => inSection(row, section)), locked = desk.busy || desk.uncertain;
  const shop = vendors?.find(vendor => vendor.branches.some(b => b.id === branch));
  // What a shop adds shows at once (owner, 1 January 2027); only a pharmacy's still waits for staff.
  const pharmacy = shop?.category === 'PHARMACY', waits = !staff && pharmacy;
  const branches = vendors?.flatMap(vendor => vendor.branches) ?? [];
  const thumb = (row: Product) => row.imageId
    // eslint-disable-next-line @next/next/no-img-element
    ? <img className="thumb" src={pictureSrc(row.thumbUrl) ?? `/api/product-images/${row.imageId}?size=small`} alt="" width={48} height={48} loading="lazy" />
    : <span className="thumb empty" aria-hidden="true"><Icon name="food" /></span>;
  return <><TopBar>
      {branches.length > 1 && <label className="topbar-select"><span className="visually-hidden">{t('الفرع')}</span><Select value={branch} disabled={locked || hold.saving} onChange={event => { const id = event.target.value; hold.leave('quick-top', () => { setAdding(false); setBranch(id); setSection(null); read(() => load(id)); }); }}>{vendors!.map(vendor => <optgroup key={vendor.id} label={vendor.name}>{vendor.branches.map(item => <option key={item.id} value={item.id}>{item.isActive ? branchName(vendor.name, item.label) || item.label : t('{label} • مقفول', { label: branchName(vendor.name, item.label) || item.label })}</option>)}</optgroup>)}</Select></label>}
      {!!rows?.length && <label className="topbar-search"><Icon name="search" /><span className="visually-hidden">{t('بحث في المعروض')}</span><input type="search" value={find} onChange={event => setFind(event.target.value)} placeholder={t('دوّر على منتج…')} /></label>}
      <button className="icon-button" disabled={desk.busy || hold.saving || !branch} aria-label={t('تحديث')} onClick={() => { setRound(count => count + 1); read(() => load(branch, adding || !!editing || !!options)); }}><Icon name="refresh" /></button>
      <button className="primary" disabled={locked || hold.saving || !branch} aria-expanded={adding} onClick={() => adding ? hold.leave('quick-top', () => setAdding(false)) : setAdding(true)}><Icon name="plus" /><span className="label">{t('منتج جديد')}</span></button></TopBar>
    {adding && branch && <QuickProduct key={branch} session={session} expired={expired} branch={branch} staff={staff} waits={waits} category={shop?.category} sections={sections.map(row => row.name).filter(Boolean)} hold={hold} locked={locked} onSaved={() => setAdded(true)} onClose={() => setAdding(false)} />}
    <PageHead title={staff ? t('منتجات كل فرع') : t('المنيو')}>{staff ? t('اللي المحل بيضيفه بيظهر للعملاء على طول. لو منتج مش مناسب، عدّله وشيل علامة «يظهر للعملاء».') : waits ? t('السعر والكمية بيتغيروا فورًا. تغيير الاسم بيتراجع الأول.') : t('أي منتج تضيفه أو تعدّله بيظهر للعملاء على طول.')}</PageHead>
    <RecoveryStatus {...desk} />
    {notice && <p role="status" className="portal-success">{t(notice)}</p>}
    {!rows && desk.busy && <Skeleton />}{vendors && !vendors.some(vendor => vendor.branches.length) && <Empty title={t('مفيش فروع مربوطة بحسابك')}>{t('كلّم مسؤول الخدمة علشان يربط حسابك بالفرع.')}</Empty>}
    {rows && !rows.length && !adding && <><Empty icon="camera" title={t('الفرع لسه مفيهوش منتجات')} action={<button type="button" className="primary first-product" disabled={locked} onClick={() => setAdding(true)}><Icon name="camera" />{t('ضيف أول منتج')}</button>}>{t('صوّر أول منتج واكتب اسمه وسعره.')}</Empty></>}
    {!!rows?.length && <div className="menu-layout">
      <nav className="menu-sections" aria-label={t('أقسام المنيو')}><h2>{t('أقسام المنيو')}</h2>
        <button type="button" aria-pressed={section === null} onClick={() => setSection(null)}><span>{t('كل المنتجات')}</span><span className="menu-count">{rows.length}</span></button>
        {sections.map(row => <button type="button" key={row.name} aria-pressed={section === row.name} onClick={() => setSection(row.name)}><span>{row.name || t('من غير قسم')}</span><span className="menu-count">{row.count}</span></button>)}
        <p className="small-note">{t('القسم بيتكتب في المنتج نفسه: عدّل المنتج واكتب اسم القسم.')}</p></nav>
      <div className="table-card">
        {!shown.length ? <Empty icon="search" title={t('مفيش منتج بالاسم ده في المعروض')} /> : <table className="data-table menu-table"><caption className="visually-hidden">{t('منتجات {section}', { section: section === null ? t('كل المنتجات') : section || t('من غير قسم') })}</caption>
          <thead><tr><th scope="col"><span className="visually-hidden">{t('الصورة')}</span></th><th scope="col">{t('المنتج')}</th><th scope="col">{t('السعر')}</th><th scope="col">{t('الحالة')}</th><th scope="col"><span className="visually-hidden">{t('تعديل')}</span></th></tr></thead>
          <tbody>{shown.map(row => { const groups = parseOptionGroups(row.optionGroups), summary = optionsSummary(groups), price = startingPrice(row.pricePiasters, groups), open = editing === row.id || options === row.id, offer = offerState(row); return <Fragment key={row.id}>
            <tr data-off={!row.isAvailable || undefined}><td className="cell-thumb">{thumb(row)}</td>
              <td className="cell-name"><strong>{row.name}</strong><small>{[row.description, summary && t('الأحجام والإضافات: {summary}', { summary }), t('الكمية: {count}', { count: row.stockQuantity })].filter(Boolean).join(' • ')}</small>
                {offer === 'RUNNING' && <Badge tone="danger">{row.offerEndsAt ? t('عرض لحد {when}', { when: date(row.offerEndsAt, 'dayMonthTime') }) : t('عرض')}</Badge>}{offer === 'ENDED' && <Badge>{t('العرض خلص')}</Badge>}
                {!row.isApproved && <Badge tone="warning">{pharmacy ? t('مستني مراجعة الإدارة') : t('مش ظاهر للعملاء')}</Badge>}{(!row.weightGrams || !row.volumeCm3) && <Badge tone="warning">{t('الوزن أو الحجم ناقص')}</Badge>}</td>
              <td className="cell-price"><bdi>{price.from ? t('من {price}', { price: money(price.piasters) }) : money(price.piasters)}</bdi>{offer === 'RUNNING' && <> <s><bdi>{money(row.wasPricePiasters!)}</bdi></s></>}</td>
              <td className="cell-state"><Switch on={row.isAvailable} disabled={locked} label={t('{state} • {name}', { state: t(availabilityWord(row)), name: row.name })} onChange={on => available(row, on)}>{t(availabilityWord(row))}</Switch></td>
              <td className="cell-actions"><button className="icon-button" disabled={locked} aria-expanded={editing === row.id} aria-label={t('تعديل {name}', { name: row.name })} onClick={() => { setOptions(''); setEditing(editing === row.id ? '' : row.id); }}><Icon name="edit" /></button>
                <button className="icon-button" disabled={locked} aria-expanded={options === row.id} aria-label={t('أحجام وإضافات {name}', { name: row.name })} onClick={() => { setNotice(''); setEditing(''); setOptions(options === row.id ? '' : row.id); }}><Icon name="more" /></button></td></tr>
            {open && <tr className="row-detail"><td colSpan={5}>
              {/* The product form (design v5): picture and details on one side, sizes and add-ons on the other. */}
              {editing === row.id && <div className="product-form"><div className="screen-part"><ProductPicture key={`${row.pendingImageId}:${row.imageId}`} session={session} product={row} staff={staff} waits={waits} desk={desk} reload={() => load(branch, true)} /><EditForm submit={t('حفظ التغيير')} busy={locked} onCancel={() => setEditing('')} onSave={(values, reason) => save(row, productChanges(row, values, reason, staff))}><ProductFields product={row} staff={staff} /></EditForm></div>
                <OptionsEditor session={session} expired={expired} product={row} staff={staff} onSaved={(saved, message) => { replace(saved); setNotice(message); }} onClose={() => setEditing('')} onUnsaved={unsaved => { sizesUnsaved.current = unsaved; }} round={round} /></div>}
              {options === row.id && <OptionsEditor session={session} expired={expired} product={row} staff={staff} onSaved={(saved, message) => { replace(saved); setOptions(''); setNotice(message); }} onClose={() => setOptions('')} round={round} />}
            </td></tr>}</Fragment>; })}</tbody></table>}</div>
    </div>}
    <div className="shop-tools">
    {shop && shop.category !== 'PHARMACY' && <details className="panel"><summary>{t('أنواع الأكل في محلك')}<small className="summary-note">{cuisineLine(shop.cuisines, t) || t('لسه ماخترتش')}</small></summary><CuisinePicker key={shop.id} session={session} expired={expired} vendorId={shop.id} saved={shop.cuisines} reload={reloadVendors} compact /></details>}
    {shop && <details className="panel" open={[shop.pictures?.logo, shop.pictures?.cover].some(state => state?.refusedBecause) || undefined}><summary>{t('صور {name}', { name: shop.name })}</summary><div className="shop-pictures">{(['logo', 'cover'] as const).map(kind => <ShopPicture key={kind} session={session} vendor={shop} kind={kind} state={shop.pictures?.[kind]} staff={staff} desk={desk} reload={reloadVendors} />)}</div></details>}
    {branch && <ImportPanel key={branch} session={session} expired={expired} branch={branch} onDone={() => read(() => load(branch))} />}</div></>;
}
function Products({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT(), hold = useQuickHold();
  const staff = session.actor?.role !== 'MERCHANT', [view, setView] = useState<'REVIEW' | 'ALL'>(staff ? 'REVIEW' : 'ALL');
  return <>{staff && <div className="filter-row"><Segments label={t('القسم')} value={view} disabled={hold.saving} onChange={next => hold.leave('quick-top', () => setView(next))} options={[{ value: 'REVIEW', label: t('محتاج مراجعة') }, { value: 'ALL', label: t('منتجات كل فرع') }]} /></div>}
    {view === 'ALL' ? <Catalog session={session} expired={expired} hold={hold} /> : <RegionScope session={session} expired={expired}>{region => <ReviewQueue session={session} expired={expired} region={region} />}</RegionScope>}</>;
}
export default function Page() {
  // A shop calls it «المنيو» (design v5); staff look after the products of many shops.
  const t = useT(), { actor } = useSharedSession(); return <SessionGate title={actor?.role === 'MERCHANT' ? t('المنيو') : t('المنتجات')} roles={['MERCHANT', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <Products session={session} expired={expired} />}</SessionGate>; }
