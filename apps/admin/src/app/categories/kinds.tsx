'use client';
import { useCallback, useEffect, useState } from 'react';
import { keepArabic } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { showOpened } from '../into-view';
import { accepted, parseVendors, type Vendor, vendorCategories } from '../management.mjs';
import RecoveryStatus from '../recovery-status';
import RemoveForm from '../remove-form';
import { Select } from '../select';
import { kindBody, kindName, kindPictures, parseKinds, type ShopKind } from '../shop-kinds.mjs';
import { Badge, Empty, Icon, Refresh, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { readAllPages, type WebSession } from '../web-session.mjs';

function KindForm({ row, next, locked, onSave, onCancel }: { row?: ShopKind; next: number; locked: boolean; onSave: (body: ReturnType<typeof kindBody>) => void; onCancel: () => void }) {
  const t = useT(), [emoji, setEmoji] = useState(row?.emoji ?? ''), [problem, setProblem] = useState('');
  const pictures = row && !kindPictures.includes(row.emoji) ? [row.emoji, ...kindPictures] : kindPictures;
  return <form className="edit-form" onSubmit={event => {
    event.preventDefault(); setProblem('');
    try { onSave(kindBody({ ...Object.fromEntries(new FormData(event.currentTarget)), emoji })); } catch (error) { setProblem(error instanceof Error ? error.message : t('النوع مااتحفظش.')); }
  }}>
    <div className="field-grid"><label>{t('اسم النوع بالعربي')}<input name="nameAr" required minLength={2} maxLength={30} defaultValue={row?.nameAr} placeholder={t('مثلًا: خضار وفاكهة')} autoComplete="off" /></label>
      <label>{t('الاسم بالإنجليزي (للتطبيق بالإنجليزي)')}<input name="nameEn" required minLength={2} maxLength={30} defaultValue={row?.nameEn} placeholder="Fruit and vegetables" autoComplete="off" dir="ltr" /></label>
      <label>{t('الترتيب (الأصغر الأول)')}<input name="sortOrder" type="number" min={0} max={99} defaultValue={row?.sortOrder ?? next} inputMode="numeric" /></label></div>
    <div className="emoji-picker" role="group" aria-label={t('رمز النوع')}><span>{t('رمز النوع')}</span><div>{pictures.map(one => <button type="button" key={one} aria-pressed={emoji === one} aria-label={t('رمز {emoji}', { emoji: one })} onClick={() => setEmoji(one)}>{one}</button>)}</div></div>
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    <div className="button-row"><button className="primary" disabled={locked}>{row ? t('حفظ التعديل') : t('حفظ النوع')}</button><button type="button" onClick={onCancel}>{t('رجوع')}</button></div>
  </form>;
}

/** «أنواع المحلات»: the kinds the staff add beside the five fixed ones, and which shop is of which kind. */
export default function Kinds({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, locale } = useI18n(), owner = session.actor?.role === 'SUPER_ADMIN';
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [kinds, setKinds] = useState<ShopKind[] | null>(null), [shops, setShops] = useState<Vendor[]>([]), [open, setOpen] = useState('');
  const load = useCallback(async () => {
    const [found, vendors] = await Promise.all([session.request('admin/shop-kinds'), readAllPages(session, `vendors?regionId=${encodeURIComponent(region)}`)]);
    setKinds(parseKinds(found)); setShops(parseVendors(vendors).filter(vendor => vendor.category === 'OTHER'));
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  const done = async () => { setOpen(''); await load(); }, added = { done: () => setOpen(''), reload: load };
  return <><Refresh busy={desk.busy} onClick={() => read(() => load())} /><RecoveryStatus {...desk} />
    <section className="panel"><header className="button-row"><h3>{t('أنواع المحلات')}</h3>{owner && <button className="primary" disabled={locked || !kinds} aria-expanded={open === 'new'} onClick={() => setOpen(open === 'new' ? '' : 'new')}><Icon name="plus" />{t('نوع جديد')}</button>}</header>
      <p className="small-note">{t('النوع بيظهر في «إضافة محل»، وللعميل في الرئيسية أول ما يبقى فيه محل عنده منتجات.')}{!owner && <> {t('الإضافة والتعديل للمدير العام بس.')}</>}</p>
      {open === 'new' && <div ref={showOpened}><KindForm next={Math.min(99, Math.max(0, ...(kinds ?? []).map(row => row.sortOrder)) + 1)} locked={locked} onCancel={() => setOpen('')} onSave={body => desk.send('admin/shop-kinds', body, t('النوع اتضاف. اختاره لأي محل من تحت أو من «إضافة محل».'), added)} /></div>}
      {!kinds && desk.busy && <Skeleton />}
      {kinds && !kinds.length && open !== 'new' && <Empty icon="store" title={t('لسه مضفتش أنواع')}>{t('زي «خضار وفاكهة» أو «جزارة» أو «موبايلات».')}</Empty>}
      <div className="case-grid">{kinds?.map(row => <article className="case-card" key={row.id}>
        <header><span className="kind-picture" aria-hidden="true">{row.emoji}</span><div><h3>{kindName(row, locale)}</h3><p>{t('الترتيب {order}', { order: row.sortOrder })}</p></div><Badge tone={row.shops ? 'success' : 'neutral'}>{row.shops ? t('محلات: {count}', { count: row.shops }) : t('مفيش محلات')}</Badge></header>
        {open === `edit:${row.id}` ? <KindForm row={row} next={0} locked={locked} onCancel={() => setOpen('')} onSave={body => desk.send(`admin/shop-kinds/${encodeURIComponent(row.id)}`, { ...body, expectedVersion: row.version }, t('التعديل اتحفظ.'), done, 'PATCH')} />
          : open === `remove:${row.id}` ? <RemoveForm label={t('سبب شيل النوع')} locked={locked} onCancel={() => setOpen('')} onRemove={reason => desk.send(`admin/shop-kinds/${encodeURIComponent(row.id)}`, { reason }, t('النوع اتشال.'), done, 'DELETE')}>{row.shops > 0 && <p className="warn-text">{t('محلاته هتفضل شغالة وترجع «محل تاني».')}</p>}</RemoveForm>
          : owner && <div className="button-row"><button disabled={locked} aria-label={t('عدّل نوع {name}', { name: kindName(row, locale) })} onClick={() => setOpen(`edit:${row.id}`)}>{t('تعديل')}</button><button disabled={locked} aria-label={t('شيل نوع {name}', { name: kindName(row, locale) })} onClick={() => setOpen(`remove:${row.id}`)}>{t('شيل')}</button></div>}
      </article>)}</div>
      <p className="small-note">{t('أنواع ثابتة مش بتتشال: {names}', { names: Object.values(vendorCategories).map(name => t(name)).join(t('، ')) })}</p>
    </section>
    {!!kinds?.length && <section className="panel"><h3>{t('حدد نوع كل محل')}</h3><p className="small-note">{t('هنا المحلات المتسجلة «محل تاني» في المنطقة. التغيير بيتحفظ أول ما تختار.')}</p>
      {!shops.length ? <Empty icon="store" title={t('مفيش محلات «محل تاني» في المنطقة')} /> : <ul className="kind-shops">{shops.map(shop => <li key={shop.id}><strong>{shop.name}</strong>
        <Select aria-label={t('نوع {name}', { name: shop.name })} value={shop.kind?.id ?? ''} disabled={locked} onChange={event => { const kindId = event.target.value || null; if (kindId !== (shop.kind?.id ?? null)) desk.send(`vendors/${encodeURIComponent(shop.id)}/kind`, { kindId, expectedKindId: shop.kind?.id ?? null, reason: keepArabic('تحديد نوع المحل') }, t('نوع «{name}» اتحفظ.', { name: shop.name }), load, 'PATCH'); }}>
          <option value="">{t('محل تاني')}</option>{kinds.map(row => <option key={row.id} value={row.id}>{`${row.emoji} ${kindName(row, locale)}`}</option>)}</Select></li>)}</ul>}
    </section>}</>;
}
