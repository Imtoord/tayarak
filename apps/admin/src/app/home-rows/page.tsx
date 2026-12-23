'use client';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { categoryBody, featureBody, type FeaturedShop, type HomeCategory, parseCategories, parseFeatured, type ShopSection } from '../home-rows.mjs';
import { accepted, parseVendors, type Vendor } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { placeName } from '../names.mjs';
import { Badge, Empty, Icon, PageHead, Refresh, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { readAllPages, type WebSession } from '../web-session.mjs';
import { Select } from '../select';

const problemOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

/** One category's form: new (no row) or an edit of `row`. */
function CategoryForm({ row, locked, onSave, onCancel }: { row?: HomeCategory; locked: boolean; onSave: (body: ReturnType<typeof categoryBody>) => void; onCancel: () => void }) {
  const t = useT();
  const [problem, setProblem] = useState('');
  return <form className="edit-form" onSubmit={event => {
    event.preventDefault(); setProblem('');
    try { onSave(categoryBody(Object.fromEntries(new FormData(event.currentTarget)))); } catch (error) { setProblem(problemOf(error, t('الفئة مااتحفظتش.'))); }
  }}>
    <label>{t('الاسم بالعربي')}<input name="nameAr" required minLength={2} maxLength={30} defaultValue={row?.nameAr} autoComplete="off" /></label>
    <label>{t('الاسم بالإنجليزي (للتطبيق بالإنجليزي)')}<input name="nameEn" required minLength={2} maxLength={30} defaultValue={row?.nameEn} autoComplete="off" dir="ltr" /></label>
    <label>{t('أقسام المحلات اللي بتجمعها (قسم في كل سطر)')}<textarea name="sections" required rows={4} defaultValue={row?.sections.join('\n')} /></label>
    <label>{t('الترتيب (الأصغر الأول)')}<input name="sortOrder" type="number" min={0} max={99} defaultValue={row?.sortOrder ?? 0} inputMode="numeric" /></label>
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    <div className="button-row"><button className="primary" disabled={locked}>{row ? t('حفظ التعديل') : t('حفظ الفئة')}</button><button type="button" onClick={onCancel}>{t('رجوع')}</button></div>
  </form>;
}

function RemoveForm({ label, locked, onRemove, onCancel }: { label: string; locked: boolean; onRemove: (reason: string) => void; onCancel: () => void }) {
  const t = useT();
  const [reason, setReason] = useState('');
  return <form className="edit-form" onSubmit={event => { event.preventDefault(); onRemove(reason.trim()); }}>
    <label>{label}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
    <div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>{t('شيل')}</button><button type="button" onClick={onCancel}>{t('رجوع')}</button></div>
  </form>;
}

function HomeRows({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [categories, setCategories] = useState<HomeCategory[] | null>(null), [sections, setSections] = useState<ShopSection[]>([]);
  const [featured, setFeatured] = useState<FeaturedShop[] | null>(null), [shops, setShops] = useState<Vendor[]>([]);
  const [open, setOpen] = useState(''), [problem, setProblem] = useState('');
  const base = `admin/regions/${encodeURIComponent(region)}`;
  const load = useCallback(async () => {
    setCategories(null); setFeatured(null);
    const found = parseCategories(await session.request(`${base}/product-categories`));
    setCategories(found.categories); setSections(found.sections);
    setFeatured(parseFeatured(await session.request(`${base}/featured-shops`)));
    setShops(parseVendors(await readAllPages(session, `vendors?regionId=${encodeURIComponent(region)}`)).filter(vendor => vendor.category !== 'PHARMACY'));
  }, [session, region, base]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const done = async () => { setOpen(''); await load(); }, added = { done: () => setOpen(''), reload: load };
  const loose = sections.filter(section => !section.categoryId);
  const featuredIds = new Set(featured?.filter(row => !row.ended).map(row => row.branchId));

  return <><Refresh busy={desk.busy} onClick={() => read(() => load())} />
    <PageHead title={t('صفوف الصفحة الرئيسية')} more={<><p>{t('الفئات بتجمع أقسام المحلات تحت اسم واحد، والمحلات المميزة بتظهر في صف «مميز».')}</p><p>{t('صف العروض بيظهر لوحده لما الكوبونات تتفعّل للطلبات الحقيقية (قرار D12).')}</p></>}>{t('العميل بيشوف بس اللي يقدر يطلبه دلوقتي.')}</PageHead>
    <RecoveryStatus {...desk} />

    <section className="panel"><header className="button-row"><h3>{t('فئات المنتجات')}</h3><button className="outline" disabled={locked} aria-expanded={open === 'category'} onClick={() => setOpen(open === 'category' ? '' : 'category')}><Icon name="plus" />{t('فئة جديدة')}</button></header>
      {open === 'category' && <CategoryForm locked={locked} onCancel={() => setOpen('')} onSave={body => desk.send(`${base}/product-categories`, body, t('الفئة اتضافت للصفحة الرئيسية.'), added)} />}
      {!categories && desk.busy && <Skeleton />}
      {categories && !categories.length && <Empty icon="food" title={t('مفيش فئات في المنطقة')}>{t('ضيف فئة وحط فيها أقسام المحلات (زي «مشروبات») علشان تظهر للعملاء.')}</Empty>}
      <div className="case-grid">{categories?.map(row => <article className="case-card" key={row.id}>
        <header><div><h3>{row.nameAr} <bdi dir="ltr">({row.nameEn})</bdi></h3><p>{t('الترتيب {order} • {count} منتج متاح دلوقتي', { order: row.sortOrder, count: row.products })}</p></div><Badge tone={row.products ? 'success' : 'neutral'}>{row.products ? t('ظاهرة') : t('مخفية: مفيش منتجات')}</Badge></header>
        <p>{t('بتجمع: {sections}', { sections: row.sections.join(t('، ')) })}</p>
        {open === `edit:${row.id}` ? <CategoryForm row={row} locked={locked} onCancel={() => setOpen('')} onSave={body => desk.send(`product-categories/${encodeURIComponent(row.id)}`, { ...body, expectedVersion: row.version }, t('التعديل اتحفظ.'), done, 'PATCH')} />
          : open === `remove:${row.id}` ? <RemoveForm label={t('سبب شيل الفئة')} locked={locked} onCancel={() => setOpen('')} onRemove={reason => desk.send(`product-categories/${encodeURIComponent(row.id)}`, { reason }, t('الفئة اتشالت.'), done, 'DELETE')} />
          : <div className="button-row"><button disabled={locked} aria-label={t('عدّل فئة {nameAr}', { nameAr: row.nameAr })} onClick={() => setOpen(`edit:${row.id}`)}>{t('تعديل')}</button><button disabled={locked} aria-label={t('شيل فئة {nameAr}', { nameAr: row.nameAr })} onClick={() => setOpen(`remove:${row.id}`)}>{t('شيل')}</button></div>}
      </article>)}</div>
      {loose.length > 0 && <details><summary>{t('أقسام في المحلات مش في أي فئة ({count})', { count: loose.length })}</summary>
        <table><thead><tr><th scope="col">{t('القسم')}</th><th scope="col">{t('المنتجات')}</th></tr></thead><tbody>{loose.map(section => <tr key={section.form}><td>{section.example}</td><td>{section.products}</td></tr>)}</tbody></table>
      </details>}
    </section>

    <section className="panel"><header className="button-row"><h3>{t('المحلات المميزة')}</h3><button className="outline" disabled={locked} aria-expanded={open === 'feature'} onClick={() => setOpen(open === 'feature' ? '' : 'feature')}><Icon name="star" />{t('ميّز محل')}</button></header>
      {open === 'feature' && <form className="edit-form" onSubmit={event => {
        event.preventDefault(); setProblem('');
        try { desk.send(`${base}/featured-shops`, featureBody(Object.fromEntries(new FormData(event.currentTarget))), t('المحل ظهر في صف «مميز».'), added); } catch (error) { setProblem(problemOf(error, t('المحل مااتميّزش.'))); }
      }}>
        <label>{t('المحل')}<Select name="branchId" required defaultValue=""><option value="" disabled>{t('اختار محل')}</option>{shops.filter(vendor => vendor.isActive).flatMap(vendor => vendor.branches.filter(branch => branch.isActive && !featuredIds.has(branch.id)).map(branch => <option key={branch.id} value={branch.id}>{placeName(vendor.name, branch.label)}</option>))}</Select></label>
        <label>{t('الترتيب (الأصغر الأول)')}<input name="sortOrder" type="number" min={0} max={99} defaultValue={0} inputMode="numeric" /></label>
        <label>{t('ينتهي (اختياري، بتوقيت القاهرة)')}<input name="endsAt" type="datetime-local" /></label>
        {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
        <div className="button-row"><button className="primary" disabled={locked}>{t('حفظ')}</button><button type="button" onClick={() => setOpen('')}>{t('رجوع')}</button></div>
      </form>}
      {!featured && desk.busy && <Skeleton />}
      {featured && !featured.length && <Empty icon="star" title={t('مفيش محلات مميزة')}>{t('صف «مميز» مش بيظهر للعملاء لحد ما تميّز محل.')}</Empty>}
      <div className="case-grid">{featured?.map(row => <article className="case-card" key={row.id}>
        <header><div><h3>{row.shopName}</h3><p>{row.endsAt ? t('الترتيب {order} • لحد {when}', { order: row.sortOrder, when: date(row.endsAt) }) : t('الترتيب {order}', { order: row.sortOrder })}</p></div><Badge tone={row.shown ? 'success' : 'neutral'}>{row.shown ? t('ظاهر دلوقتي') : row.ended ? t('خلص') : t('مخفي: المحل مقفول أو مفيش منتجات')}</Badge></header>
        {open === `unfeature:${row.id}` ? <RemoveForm label={t('سبب الشيل من «مميز»')} locked={locked} onCancel={() => setOpen('')} onRemove={reason => desk.send(`featured-shops/${encodeURIComponent(row.id)}`, { reason }, t('المحل اتشال من «مميز».'), done, 'DELETE')} />
          : <button disabled={locked} aria-label={t('شيل {shopName} من مميز', { shopName: row.shopName })} onClick={() => setOpen(`unfeature:${row.id}`)}>{t('شيل')}</button>}
      </article>)}</div>
    </section></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('صفوف الرئيسية')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <HomeRows session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
