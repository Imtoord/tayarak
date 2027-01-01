'use client';
import { useCallback, useEffect, useState } from 'react';
import { useT } from '../../l10n/provider';
import { categoryBody, type HomeCategory, parseCategories, type ShopSection } from '../home-rows.mjs';
import { accepted } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RemoveForm from '../remove-form';
import { toggleLine } from '../shop-kinds.mjs';
import { Badge, Empty, Icon, Refresh, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

const problemOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

/** One category's form: new (no row) or an edit of `row`. */
function CategoryForm({ row, known, locked, onSave, onCancel }: { row?: HomeCategory; known: ShopSection[]; locked: boolean; onSave: (body: ReturnType<typeof categoryBody>) => void; onCancel: () => void }) {
  const t = useT();
  const [problem, setProblem] = useState(''), [lines, setLines] = useState(row?.sections.join('\n') ?? '');
  return <form className="edit-form" onSubmit={event => {
    event.preventDefault(); setProblem('');
    try { onSave(categoryBody(Object.fromEntries(new FormData(event.currentTarget)))); } catch (error) { setProblem(problemOf(error, t('الفئة مااتحفظتش.'))); }
  }}>
    <label>{t('الاسم بالعربي')}<input name="nameAr" required minLength={2} maxLength={30} defaultValue={row?.nameAr} autoComplete="off" /></label>
    <label>{t('الاسم بالإنجليزي (للتطبيق بالإنجليزي)')}<input name="nameEn" required minLength={2} maxLength={30} defaultValue={row?.nameEn} autoComplete="off" dir="ltr" /></label>
    <label>{t('أقسام المحلات اللي بتجمعها (قسم في كل سطر)')}<textarea name="sections" required rows={4} value={lines} onChange={event => setLines(event.target.value)} /></label>
    {known.length > 0 && <div className="section-chips" role="group" aria-label={t('أقسام المحلات')}><span>{t('دوس على القسم علشان يتضاف')}</span><div>{known.map(one => <button type="button" className="chip" key={one.form} aria-pressed={lines.split('\n').some(line => line.trim() === one.example || line.trim() === one.form)} onClick={() => setLines(toggleLine(lines, lines.split('\n').some(line => line.trim() === one.form) ? one.form : one.example))}>{one.example}</button>)}</div></div>}
    <label>{t('الترتيب (الأصغر الأول)')}<input name="sortOrder" type="number" min={0} max={99} defaultValue={row?.sortOrder ?? 0} inputMode="numeric" /></label>
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    <div className="button-row"><button className="primary" disabled={locked}>{row ? t('حفظ التعديل') : t('حفظ الفئة')}</button><button type="button" onClick={onCancel}>{t('رجوع')}</button></div>
  </form>;
}

/** «فئات الرئيسية»: names on the customer's home that gather the same section from every shop. */
export default function HomeCategories({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const t = useT(), desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [categories, setCategories] = useState<HomeCategory[] | null>(null), [sections, setSections] = useState<ShopSection[]>([]), [open, setOpen] = useState('');
  const base = `admin/regions/${encodeURIComponent(region)}`;
  const load = useCallback(async () => { const found = parseCategories(await session.request(`${base}/product-categories`)); setCategories(found.categories); setSections(found.sections); }, [session, base]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const done = async () => { setOpen(''); await load(); }, added = { done: () => setOpen(''), reload: load };
  const loose = sections.filter(section => !section.categoryId);
  return <><Refresh busy={desk.busy} onClick={() => read(() => load())} /><RecoveryStatus {...desk} />
    <section className="panel"><header className="button-row"><h3>{t('فئات المنتجات')}</h3><button className="primary" disabled={locked} aria-expanded={open === 'category'} onClick={() => setOpen(open === 'category' ? '' : 'category')}><Icon name="plus" />{t('فئة جديدة')}</button></header>
      {open === 'category' && <CategoryForm known={loose} locked={locked} onCancel={() => setOpen('')} onSave={body => desk.send(`${base}/product-categories`, body, t('الفئة اتضافت للصفحة الرئيسية.'), added)} />}
      {!categories && desk.busy && <Skeleton />}
      {categories && !categories.length && <Empty icon="food" title={t('مفيش فئات في المنطقة')}>{t('ضيف فئة وحط فيها أقسام المحلات (زي «مشروبات») علشان تظهر للعملاء.')}</Empty>}
      <div className="case-grid">{categories?.map(row => <article className="case-card" key={row.id}>
        <header><div><h3>{row.nameAr} <bdi dir="ltr">({row.nameEn})</bdi></h3><p>{t('الترتيب {order} • {count} منتج متاح دلوقتي', { order: row.sortOrder, count: row.products })}</p></div><Badge tone={row.products ? 'success' : 'neutral'}>{row.products ? t('ظاهرة') : t('مخفية: مفيش منتجات')}</Badge></header>
        <p>{t('بتجمع: {sections}', { sections: row.sections.join(t('، ')) })}</p>
        {open === `edit:${row.id}` ? <CategoryForm row={row} known={sections.filter(section => !section.categoryId || section.categoryId === row.id)} locked={locked} onCancel={() => setOpen('')} onSave={body => desk.send(`product-categories/${encodeURIComponent(row.id)}`, { ...body, expectedVersion: row.version }, t('التعديل اتحفظ.'), done, 'PATCH')} />
          : open === `remove:${row.id}` ? <RemoveForm label={t('سبب شيل الفئة')} locked={locked} onCancel={() => setOpen('')} onRemove={reason => desk.send(`product-categories/${encodeURIComponent(row.id)}`, { reason }, t('الفئة اتشالت.'), done, 'DELETE')} />
          : <div className="button-row"><button disabled={locked} aria-label={t('عدّل فئة {nameAr}', { nameAr: row.nameAr })} onClick={() => setOpen(`edit:${row.id}`)}>{t('تعديل')}</button><button disabled={locked} aria-label={t('شيل فئة {nameAr}', { nameAr: row.nameAr })} onClick={() => setOpen(`remove:${row.id}`)}>{t('شيل')}</button></div>}
      </article>)}</div>
      {loose.length > 0 && <details><summary>{t('أقسام في المحلات مش في أي فئة ({count})', { count: loose.length })}</summary>
        <table><thead><tr><th scope="col">{t('القسم')}</th><th scope="col">{t('المنتجات')}</th></tr></thead><tbody>{loose.map(section => <tr key={section.form}><td>{section.example}</td><td>{section.products}</td></tr>)}</tbody></table>
      </details>}
    </section></>;
}
