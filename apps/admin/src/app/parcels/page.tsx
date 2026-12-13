'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useMemo, useState } from 'react';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { usePortalTask } from '../portal-task';
import { Badge, Empty, Icon, PageHead, Segments } from '../ui';
import { type WebSession } from '../web-session.mjs';
import { canUnlock, filterParcels, needsAttention, parcelFilters, parcelPayers, parcelPhotoStages, parcelRefusals, parcelSizes, parcelStages, parcelSummary, parseParcels, staffCanCancel, type ParcelFilter, type ParcelPhoto, type StaffParcel } from '../parcels.mjs';

/** The region's parcels (docs/production/PARCELS.md): what needs staff now, the cash recorded, and two actions. */
const code = (id: string) => id.slice(-6).toUpperCase();

/** One private parcel photo: read with the session, shown from memory, opened full size in a new tab. */
function Photo({ session, parcelId, photo }: { session: WebSession; parcelId: string; photo: ParcelPhoto }) {
  const { t, date } = useI18n();
  const [url, setUrl] = useState(''), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (photo.deletedAt) return; // the retention job cleared it: nothing to load
    let live = true, made = '';
    session.request<Blob>(`parcels/${encodeURIComponent(parcelId)}/photos/${encodeURIComponent(photo.id)}`, { asPicture: true }).then(blob => { if (live) { made = URL.createObjectURL(blob); setUrl(made); } }, () => { if (live) setFailed(true); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [session, parcelId, photo.id, photo.deletedAt]);
  const label = t('صورة الطرد • {stage} {at}', { stage: parcelPhotoStages[photo.stage], at: date(photo.uploadedAt, 'dayMonthTime') });
  if (photo.deletedAt) return <figure><span className="small-note">{t('الصورة اتمسحت بعد انتهاء مدة حفظها.')}</span><figcaption>{t(parcelPhotoStages[photo.stage])} {date(photo.uploadedAt, 'dayMonthTime')}</figcaption></figure>;
  // eslint-disable-next-line @next/next/no-img-element
  return <figure>{url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={label} width={96} height={96} /></a> : <span className="small-note">{failed ? t('الصورة مش متاحة.') : t('جاري التحميل…')}</span>}<figcaption>{t(parcelPhotoStages[photo.stage])} {date(photo.uploadedAt, 'dayMonthTime')}</figcaption></figure>;
}

/** The parcel's photos, loaded only when staff open them. */
function Photos({ session, parcel }: { session: WebSession; parcel: StaffParcel }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const claims = parcel.photos.filter(f => f.stage === 'CLAIM').length;
  if (!parcel.photos.length) return null;
  return <div className="parcel-photos">
    <button aria-expanded={open} onClick={() => setOpen(v => !v)}><Icon name="picture" />{open ? t('اخفي الصور') : t('صور الطرد ({count})', { count: parcel.photos.length })}</button>
    {claims > 0 && <p className="hint">{claims === 1 ? t('الراسل بعت صورة للمشكلة.') : t('الراسل بعت {count} صور للمشكلة.', { count: claims })}</p>}
    {open && <div className="pictures">{parcel.photos.map(f => <Photo key={f.id} session={session} parcelId={parcel.id} photo={f} />)}</div>}
  </div>;
}

function Parcels({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { t, money, date } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const [rows, setRows] = useState<StaffParcel[] | null>(null), [filter, setFilter] = useState<ParcelFilter>('ACTIVE'), [done, setDone] = useState('');
  const load = useCallback(() => run(async () => setRows(parseParcels(await session.request(`parcels/staff?regionId=${encodeURIComponent(regionId)}`)))), [run, session, regionId]);
  useEffect(() => { void load(); }, [load]);
  const shown = useMemo(() => filterParcels(rows ?? [], filter), [rows, filter]);
  const sum = useMemo(() => parcelSummary(rows ?? []), [rows]);
  const act = (p: StaffParcel, path: 'cancel' | 'unlock-code', ask: string, message: string) => {
    const reason = window.prompt(ask)?.trim();
    if (!reason) return;
    void run(async () => { await session.request(`parcels/${encodeURIComponent(p.id)}/${path}`, { method: 'POST', body: { reason } }); setDone(message); await load(); });
  };
  return <>
    <section className="metrics" aria-label={t('ملخص الطرود')}>
      <article><span>{t('شغالة دلوقتي')}</span><strong>{sum.active}</strong><p>{t('من آخر 100 طرد في المنطقة')}</p></article>
      <article><span>{t('محتاجة تدخل')}</span><strong>{sum.attention}</strong><p>{t('من غير مندوب، راجعة، أو كودها مقفول')}</p></article>
      <article><span>{t('كاش التوصيل المتسجل')}</span><strong>{money(sum.collectedPiasters)}</strong><p>{t('اتسلّم {delivered} • رجع {returned}', { delivered: sum.delivered, returned: sum.returned })}</p></article>
      <article><span>{t('عمولة مستحقة')}</span><strong>{money(sum.commissionPiasters)}</strong><p>{t('على الطرود اللي خلصت بس')}</p></article>
    </section>
    <div className="filter-row"><Segments<ParcelFilter> label={t('عرض الطرود')} value={filter} disabled={busy} onChange={setFilter} options={(Object.keys(parcelFilters) as ParcelFilter[]).map(value => ({ value, label: value === 'ATTENTION' && sum.attention ? t('محتاجة تدخل ({count})', { count: sum.attention }) : t(parcelFilters[value]) }))} />
      <button disabled={busy} onClick={() => void load()}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button></div>
    <div className="status-area"><p className="visually-hidden" role="status">{busy ? t('جاري التحديث…') : t(done)}</p>{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{t(error)}</p>}</div>
    {rows && !shown.length && <Empty title={filter === 'ATTENTION' ? t('مفيش طرود محتاجة تدخل') : t('مفيش طرود هنا')}>{t('الطرود بتظهر هنا لما العملاء يبعتوها في المنطقة دي.')}</Empty>}
    <div className="case-grid">{shown.map(p => { const stage = parcelStages[p.stage]; return <article className="case-card" key={p.id}>
      <header><div><h3>{t('طرد {code}', { code: code(p.id) })}</h3><p>{p.sender} • {date(p.createdAt, 'dayMonthTime')}</p></div><Badge tone={p.codeLocked ? 'danger' : stage.tone}>{p.codeLocked ? t('الكود مقفول') : t(stage.label)}</Badge></header>
      <p><strong>{t('من:')}</strong> {p.pickupText}</p><p><strong>{t('لـ:')}</strong> {p.dropoffText}</p>
      <p className="case-total"><span>{t('سعر التوصيل • {payer}', { payer: parcelPayers[p.feePayer] })}</span><bdi>{money(p.deliveryFeePiasters)}</bdi></p>
      <p className="small-note">{t(parcelSizes[p.size])} • {p.collectedPiasters ? t('الكاش المتسجل {amount}', { amount: money(p.collectedPiasters) }) : t('الكاش لسه ماتحصّلش')} {t('• العمولة {amount}', { amount: money(p.commissionAccruedPiasters || p.commissionPiasters) })}{p.riderName ? t(' • المندوب: {name}', { name: p.riderName }) : ''}</p>
      {p.returnReason && <p className="hint">{t('سبب الرجوع: {reason} • رسوم الرجوع {fee} على الراسل', { reason: p.returnReason, fee: money(p.returnFeePiasters) })}</p>}
      {p.refusedReason && <p className="hint">{t('المندوب رفض الاستلام: {reason}', { reason: parcelRefusals[p.refusedReason] })}</p>}
      {p.codeAttempts > 0 && !p.codeLocked && <p className="hint">{t('محاولات كود غلط: {count} من 5', { count: p.codeAttempts })}</p>}
      <Photos session={session} parcel={p} />
      {needsAttention(p) && p.stage === 'AWAITING_RIDER' && <p className="hint">{t('لو مفيش مندوب قريب، اعرضه يدوي من «العمليات والتوزيع».')}</p>}
      <div className="button-row">
        {canUnlock(p) && <button disabled={busy} onClick={() => act(p, 'unlock-code', t('اتأكدت من الراسل؟ اكتب سبب فتح الكود'), msg('الكود اتفتح'))}>{t('فتح الكود')}</button>}
        {staffCanCancel(p) && <button className="danger" disabled={busy} onClick={() => act(p, 'cancel', t('سبب إلغاء الطرد (بيتحفظ في سجل المراجعة)'), msg('الطرد اتلغى'))}>{t('إلغاء الطرد')}</button>}
      </div>
    </article>; })}</div>
  </>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('الطرود')} roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <><PageHead title={t('الطرود')}>{t('طرود العملاء من عنوان لعنوان: المتابعة، فتح الكود المقفول، والإلغاء قبل الاستلام.')}</PageHead>
    <RegionScope session={session} expired={expired}>{regionId => <Parcels session={session} expired={expired} regionId={regionId} />}</RegionScope></>}</SessionGate>;
}
