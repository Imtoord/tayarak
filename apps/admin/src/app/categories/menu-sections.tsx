'use client';
import { useCallback, useEffect, useState } from 'react';
import { keepArabic } from '../../l10n/text.mjs';
import { useT } from '../../l10n/provider';
import { showOpened } from '../into-view';
import { accepted, parseProducts, parseVendors, type Product, type Vendor } from '../management.mjs';
import { matching, menuSections } from '../menu.mjs';
import { placeName } from '../names.mjs';
import RecoveryStatus from '../recovery-status';
import { Select } from '../select';
import { sectionName } from '../shop-kinds.mjs';
import { Empty, Icon, Refresh, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { readAllPages, type WebSession } from '../web-session.mjs';

/** Products chosen for a section. A new one gets its name here too, because a section without products does not exist. */
function FillForm({ section, rows, locked, onSave, onCancel }: { section?: string; rows: Product[]; locked: boolean; onSave: (name: string, ids: string[]) => void; onCancel: () => void }) {
  const t = useT(), [picked, setPicked] = useState<string[]>([]), [find, setFind] = useState(''), [problem, setProblem] = useState('');
  // Those without a section first: they are the ones that need one.
  const others = matching(rows.filter(row => (row.section ?? '').trim() !== section), find).sort((a, b) => Number(!!a.section?.trim()) - Number(!!b.section?.trim()));
  return <form className="edit-form" onSubmit={event => {
    event.preventDefault(); setProblem('');
    try { const name = section ?? sectionName(new FormData(event.currentTarget).get('name')); if (!picked.length) throw new Error(t('اختار منتج واحد على الأقل.')); onSave(name, picked); } catch (error) { setProblem(error instanceof Error ? error.message : t('القسم مااتحفظش.')); }
  }}>
    {section === undefined && <label>{t('اسم القسم الجديد')}<input name="name" required maxLength={60} autoComplete="off" placeholder={t('مثلًا: مشروبات')} /></label>}
    <fieldset className="product-picker"><legend>{t('المنتجات اللي هتدخل القسم ({count})', { count: picked.length })}</legend>
      {rows.length > 8 && <input type="search" value={find} onChange={event => setFind(event.target.value)} aria-label={t('دوّر على منتج…')} placeholder={t('دوّر على منتج…')} />}
      <div>{others.map(row => <label className="check" key={row.id}><input type="checkbox" checked={picked.includes(row.id)} onChange={event => setPicked(event.target.checked ? [...picked, row.id] : picked.filter(id => id !== row.id))} /><span>{row.name}<small>{row.section?.trim() || t('من غير قسم')}</small></span></label>)}</div>
      {!others.length && <p className="small-note">{t('مفيش منتجات تانية هنا.')}</p>}</fieldset>
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    <div className="button-row"><button className="primary" disabled={locked}>{t('حفظ القسم')}</button><button type="button" onClick={onCancel}>{t('رجوع')}</button></div>
  </form>;
}
function RenameForm({ section, locked, onSave, onCancel }: { section: string; locked: boolean; onSave: (name: string) => void; onCancel: () => void }) {
  const t = useT(), [problem, setProblem] = useState('');
  return <form className="edit-form" onSubmit={event => {
    event.preventDefault(); setProblem('');
    try { const name = sectionName(new FormData(event.currentTarget).get('name')); if (name === section) onCancel(); else onSave(name); } catch (error) { setProblem(error instanceof Error ? error.message : t('القسم مااتحفظش.')); }
  }}><label>{t('الاسم الجديد')}<input name="name" required maxLength={60} defaultValue={section} autoComplete="off" autoFocus /><small>{t('لو كتبت اسم قسم موجود، الاتنين هيبقوا قسم واحد.')}</small></label>
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    <div className="button-row"><button className="primary" disabled={locked}>{t('حفظ الاسم')}</button><button type="button" onClick={onCancel}>{t('رجوع')}</button></div></form>;
}

/** «أقسام المنيو»: the sections of one shop's menu, changed for all their products in one step. */
export default function MenuSections({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const t = useT(), desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [vendors, setVendors] = useState<Vendor[] | null>(null), [branch, setBranch] = useState(''), [rows, setRows] = useState<Product[] | null>(null), [open, setOpen] = useState('');
  const path = (id: string) => `branches/${encodeURIComponent(id)}`;
  const loadRows = useCallback(async (id: string) => { setRows(parseProducts(await readAllPages(session, `branches/${encodeURIComponent(id)}/products`))); }, [session]);
  const load = useCallback(async () => {
    const all = parseVendors(await readAllPages(session, `vendors?regionId=${encodeURIComponent(region)}`)).filter(vendor => vendor.category !== 'PHARMACY' && vendor.branches.length);
    setVendors(all);
    const first = all[0]?.branches[0]?.id ?? ''; setBranch(first); setRows(null);
    if (first) await loadRows(first);
  }, [session, region, loadRows]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const send = (body: Record<string, unknown>, reason: string, success: string) => desk.send(`${path(branch)}/sections`, { ...body, reason }, success, async () => { setOpen(''); await loadRows(branch); }, 'PATCH');
  const sections = menuSections(rows), named = sections.filter(row => row.name), loose = sections.find(row => !row.name)?.count ?? 0;
  const fill = (name: string, productIds: string[]) => send({ name, productIds }, keepArabic('نقل منتجات لقسم'), t('قسم «{name}» اتحفظ.', { name }));
  return <><Refresh busy={desk.busy} onClick={() => read(() => branch ? loadRows(branch) : load())} /><RecoveryStatus {...desk} />
    <section className="panel"><header className="button-row"><h3>{t('أقسام المنيو')}</h3><button className="primary" disabled={locked || !rows?.length} aria-expanded={open === 'new'} onClick={() => setOpen(open === 'new' ? '' : 'new')}><Icon name="plus" />{t('قسم جديد')}</button></header>
      {!!vendors?.length && <label className="section-shop">{t('المحل')}<Select value={branch} disabled={locked} onChange={event => { const id = event.target.value; setBranch(id); setRows(null); setOpen(''); read(() => loadRows(id)); }}>{vendors.flatMap(vendor => vendor.branches.map(one => <option key={one.id} value={one.id}>{placeName(vendor.name, one.label)}</option>))}</Select></label>}
      {open === 'new' && rows && <div ref={showOpened}><FillForm rows={rows} locked={locked} onCancel={() => setOpen('')} onSave={fill} /></div>}
      {(!vendors || branch && !rows) && desk.busy && <Skeleton />}
      {vendors && !vendors.length && <Empty icon="store" title={t('المنطقة لسه مفيهاش محلات')} />}
      {rows && !rows.length && <Empty icon="food" title={t('المحل لسه مفيهوش منتجات')}>{t('ضيف منتجاته الأول من «المنتجات»، والقسم بيتعمل معاها.')}</Empty>}
      {!!rows?.length && !named.length && open !== 'new' && <Empty icon="food" title={t('المنيو لسه من غير أقسام')}>{t('دوس «قسم جديد» واختار منتجاته.')}</Empty>}
      {!!named.length && <ul className="section-list">{named.map(row => <li key={row.name}><div><strong>{row.name}</strong><span>{t('منتجات: {count}', { count: row.count })}</span></div>
        {open === `name:${row.name}` ? <RenameForm section={row.name} locked={locked} onCancel={() => setOpen('')} onSave={name => send({ name, from: row.name }, keepArabic('تغيير اسم قسم'), t('القسم بقى اسمه «{name}».', { name }))} />
          : open === `fill:${row.name}` ? <FillForm section={row.name} rows={rows!} locked={locked} onCancel={() => setOpen('')} onSave={fill} />
          : open === `remove:${row.name}` ? <div className="edit-form"><p className="warn-text">{t('المنتجات هتفضل في المنيو من غير قسم.')}</p><div className="button-row"><button className="danger" disabled={locked} onClick={() => send({ name: null, from: row.name }, keepArabic('شيل قسم'), t('قسم «{name}» اتشال.', { name: row.name }))}>{t('شيل القسم')}</button><button onClick={() => setOpen('')}>{t('رجوع')}</button></div></div>
          : <div className="button-row"><button disabled={locked} aria-label={t('غيّر اسم قسم {name}', { name: row.name })} onClick={() => setOpen(`name:${row.name}`)}>{t('غيّر الاسم')}</button><button disabled={locked} aria-label={t('ضيف منتجات لقسم {name}', { name: row.name })} onClick={() => setOpen(`fill:${row.name}`)}>{t('ضيف منتجات')}</button><button disabled={locked} aria-label={t('شيل قسم {name}', { name: row.name })} onClick={() => setOpen(`remove:${row.name}`)}>{t('شيل')}</button></div>}</li>)}</ul>}
      {loose > 0 && !!named.length && <p className="small-note">{t('منتجات من غير قسم: {count}', { count: loose })}</p>}
    </section></>;
}
