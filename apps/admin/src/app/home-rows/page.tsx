'use client';
import { useCallback, useEffect, useState } from 'react';
import { categoryBody, featureBody, type FeaturedShop, type HomeCategory, parseCategories, parseFeatured, type ShopSection } from '../home-rows.mjs';
import { accepted, parseVendors, type Vendor } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

const day = (value: string | null) => value ? new Date(value).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }) : null;
const problemOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

/** One category's form: new (no row) or an edit of `row`. */
function CategoryForm({ row, locked, onSave, onCancel }: { row?: HomeCategory; locked: boolean; onSave: (body: ReturnType<typeof categoryBody>) => void; onCancel: () => void }) {
  const [problem, setProblem] = useState('');
  return <form className="edit-form" onSubmit={event => {
    event.preventDefault(); setProblem('');
    try { onSave(categoryBody(Object.fromEntries(new FormData(event.currentTarget)))); } catch (error) { setProblem(problemOf(error, 'الفئة مااتحفظتش.')); }
  }}>
    <label>الاسم بالعربي<input name="nameAr" required minLength={2} maxLength={30} defaultValue={row?.nameAr} autoComplete="off" /></label>
    <label>الاسم بالإنجليزي (للتطبيق بالإنجليزي)<input name="nameEn" required minLength={2} maxLength={30} defaultValue={row?.nameEn} autoComplete="off" dir="ltr" /></label>
    <label>أقسام المحلات اللي بتجمعها (قسم في كل سطر)<textarea name="sections" required rows={4} defaultValue={row?.sections.join('\n')} /></label>
    <label>الترتيب (الأصغر الأول)<input name="sortOrder" type="number" min={0} max={99} defaultValue={row?.sortOrder ?? 0} inputMode="numeric" /></label>
    {problem && <p role="alert" className="portal-error">{problem}</p>}
    <div className="button-row"><button className="primary" disabled={locked}>{row ? 'حفظ التعديل' : 'حفظ الفئة'}</button><button type="button" onClick={onCancel}>رجوع</button></div>
  </form>;
}

function RemoveForm({ label, locked, onRemove, onCancel }: { label: string; locked: boolean; onRemove: (reason: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState('');
  return <form className="edit-form" onSubmit={event => { event.preventDefault(); onRemove(reason.trim()); }}>
    <label>{label}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label>
    <div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>شيل</button><button type="button" onClick={onCancel}>رجوع</button></div>
  </form>;
}

function HomeRows({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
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
    setShops(parseVendors(await session.request(`vendors?regionId=${encodeURIComponent(region)}`)).filter(vendor => vendor.category !== 'PHARMACY'));
  }, [session, region, base]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const done = async () => { setOpen(''); await load(); };
  const loose = sections.filter(section => !section.categoryId);
  const featuredIds = new Set(featured?.filter(row => !row.ended).map(row => row.branchId));

  return <><PageHead title="صفوف الصفحة الرئيسية" actions={<button disabled={desk.busy} onClick={() => read(() => load())}><Icon name="refresh" />تحديث</button>}>الفئات بتجمع أقسام المحلات تحت اسم واحد، والمحلات المميزة بتظهر في صف «مميز». العميل بيشوف بس اللي يقدر يطلبه دلوقتي. صف العروض بيظهر لوحده لما الكوبونات تتفعّل للطلبات الحقيقية (قرار D12).</PageHead>
    <RecoveryStatus {...desk} />

    <section className="panel"><header className="button-row"><h3>فئات المنتجات</h3><button className="primary" disabled={locked} aria-expanded={open === 'category'} onClick={() => setOpen(open === 'category' ? '' : 'category')}>فئة جديدة</button></header>
      {open === 'category' && <CategoryForm locked={locked} onCancel={() => setOpen('')} onSave={body => desk.send(`${base}/product-categories`, body, 'الفئة اتضافت للصفحة الرئيسية.', done)} />}
      {!categories && desk.busy && <Skeleton />}
      {categories && !categories.length && <Empty title="مفيش فئات في المنطقة">ضيف فئة وحط فيها أقسام المحلات (زي «مشروبات») علشان تظهر للعملاء.</Empty>}
      <div className="case-grid">{categories?.map(row => <article className="case-card" key={row.id}>
        <header><div><h3>{row.nameAr} <bdi dir="ltr">({row.nameEn})</bdi></h3><p>الترتيب {row.sortOrder} • {row.products} منتج متاح دلوقتي</p></div><Badge tone={row.products ? 'success' : 'neutral'}>{row.products ? 'ظاهرة' : 'مخفية: مفيش منتجات'}</Badge></header>
        <p>بتجمع: {row.sections.join('، ')}</p>
        {open === `edit:${row.id}` ? <CategoryForm row={row} locked={locked} onCancel={() => setOpen('')} onSave={body => desk.send(`product-categories/${encodeURIComponent(row.id)}`, { ...body, expectedVersion: row.version }, 'التعديل اتحفظ.', done, 'PATCH')} />
          : open === `remove:${row.id}` ? <RemoveForm label="سبب شيل الفئة" locked={locked} onCancel={() => setOpen('')} onRemove={reason => desk.send(`product-categories/${encodeURIComponent(row.id)}`, { reason }, 'الفئة اتشالت.', done, 'DELETE')} />
          : <div className="button-row"><button disabled={locked} aria-label={`عدّل فئة ${row.nameAr}`} onClick={() => setOpen(`edit:${row.id}`)}>تعديل</button><button disabled={locked} aria-label={`شيل فئة ${row.nameAr}`} onClick={() => setOpen(`remove:${row.id}`)}>شيل</button></div>}
      </article>)}</div>
      {loose.length > 0 && <details><summary>أقسام في المحلات مش في أي فئة ({loose.length})</summary>
        <table><thead><tr><th scope="col">القسم</th><th scope="col">المنتجات</th></tr></thead><tbody>{loose.map(section => <tr key={section.form}><td>{section.example}</td><td>{section.products}</td></tr>)}</tbody></table>
      </details>}
    </section>

    <section className="panel"><header className="button-row"><h3>المحلات المميزة</h3><button className="primary" disabled={locked} aria-expanded={open === 'feature'} onClick={() => setOpen(open === 'feature' ? '' : 'feature')}>ميّز محل</button></header>
      {open === 'feature' && <form className="edit-form" onSubmit={event => {
        event.preventDefault(); setProblem('');
        try { desk.send(`${base}/featured-shops`, featureBody(Object.fromEntries(new FormData(event.currentTarget))), 'المحل ظهر في صف «مميز».', done); } catch (error) { setProblem(problemOf(error, 'المحل مااتميّزش.')); }
      }}>
        <label>المحل<select name="branchId" required defaultValue=""><option value="" disabled>اختار محل</option>{shops.filter(vendor => vendor.isActive).flatMap(vendor => vendor.branches.filter(branch => branch.isActive && !featuredIds.has(branch.id)).map(branch => <option key={branch.id} value={branch.id}>{vendor.name} – {branch.label}</option>))}</select></label>
        <label>الترتيب (الأصغر الأول)<input name="sortOrder" type="number" min={0} max={99} defaultValue={0} inputMode="numeric" /></label>
        <label>ينتهي (اختياري)<input name="endsAt" type="datetime-local" /></label>
        {problem && <p role="alert" className="portal-error">{problem}</p>}
        <div className="button-row"><button className="primary" disabled={locked}>حفظ</button><button type="button" onClick={() => setOpen('')}>رجوع</button></div>
      </form>}
      {!featured && desk.busy && <Skeleton />}
      {featured && !featured.length && <Empty title="مفيش محلات مميزة">صف «مميز» مش بيظهر للعملاء لحد ما تميّز محل.</Empty>}
      <div className="case-grid">{featured?.map(row => <article className="case-card" key={row.id}>
        <header><div><h3>{row.shopName}</h3><p>الترتيب {row.sortOrder}{row.endsAt && <> • لحد {day(row.endsAt)}</>}</p></div><Badge tone={row.shown ? 'success' : 'neutral'}>{row.shown ? 'ظاهر دلوقتي' : row.ended ? 'خلص' : 'مخفي: المحل مقفول أو مفيش منتجات'}</Badge></header>
        {open === `unfeature:${row.id}` ? <RemoveForm label="سبب الشيل من «مميز»" locked={locked} onCancel={() => setOpen('')} onRemove={reason => desk.send(`featured-shops/${encodeURIComponent(row.id)}`, { reason }, 'المحل اتشال من «مميز».', done, 'DELETE')} />
          : <button disabled={locked} aria-label={`شيل ${row.shopName} من مميز`} onClick={() => setOpen(`unfeature:${row.id}`)}>شيل</button>}
      </article>)}</div>
    </section></>;
}
export default function Page() { return <SessionGate title="صفوف الرئيسية" roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <HomeRows session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
