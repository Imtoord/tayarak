'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { usePortalTask } from '../portal-task';
import { Badge, Empty, Icon, PageHead, Segments } from '../ui';
import { egp, type WebSession } from '../web-session.mjs';
import { canUnlock, filterParcels, needsAttention, parcelFilters, parcelPayers, parcelPhotoStages, parcelRefusals, parcelSizes, parcelStages, parcelSummary, parseParcels, staffCanCancel, type ParcelFilter, type ParcelPhoto, type StaffParcel } from '../parcels.mjs';

/** The region's parcels (docs/production/PARCELS.md): what needs staff now, the cash recorded, and two actions. */
const cairo = new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const code = (id: string) => id.slice(-6).toUpperCase();

/** One private parcel photo: read with the session, shown from memory, opened full size in a new tab. */
function Photo({ session, parcelId, photo }: { session: WebSession; parcelId: string; photo: ParcelPhoto }) {
  const [url, setUrl] = useState(''), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (photo.deletedAt) return; // the retention job cleared it: nothing to load
    let live = true, made = '';
    session.request<Blob>(`parcels/${encodeURIComponent(parcelId)}/photos/${encodeURIComponent(photo.id)}`, { asPicture: true }).then(blob => { if (live) { made = URL.createObjectURL(blob); setUrl(made); } }, () => { if (live) setFailed(true); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [session, parcelId, photo.id, photo.deletedAt]);
  const label = `صورة الطرد ${parcelPhotoStages[photo.stage]}`;
  if (photo.deletedAt) return <figure><span className="small-note">الصورة اتمسحت بعد انتهاء مدة حفظها.</span><figcaption>{parcelPhotoStages[photo.stage]} • {cairo.format(new Date(photo.uploadedAt))}</figcaption></figure>;
  // eslint-disable-next-line @next/next/no-img-element
  return <figure>{url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={label} width={96} height={96} /></a> : <span className="small-note">{failed ? 'الصورة مش متاحة.' : 'جاري التحميل…'}</span>}<figcaption>{parcelPhotoStages[photo.stage]} • {cairo.format(new Date(photo.uploadedAt))}</figcaption></figure>;
}

/** The parcel's photos, loaded only when staff open them. */
function Photos({ session, parcel }: { session: WebSession; parcel: StaffParcel }) {
  const [open, setOpen] = useState(false);
  const claims = parcel.photos.filter(f => f.stage === 'CLAIM').length;
  if (!parcel.photos.length) return null;
  return <div className="parcel-photos">
    <button aria-expanded={open} onClick={() => setOpen(v => !v)}><Icon name="picture" />{open ? 'اخفي الصور' : `صور الطرد (${parcel.photos.length})`}</button>
    {claims > 0 && <p className="hint">الراسل بعت {claims === 1 ? 'صورة' : `${claims} صور`} للمشكلة.</p>}
    {open && <div className="pictures">{parcel.photos.map(f => <Photo key={f.id} session={session} parcelId={parcel.id} photo={f} />)}</div>}
  </div>;
}

function Parcels({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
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
    <section className="metrics" aria-label="ملخص الطرود">
      <article><span>شغالة دلوقتي</span><strong>{sum.active}</strong><p>من آخر 100 طرد في المنطقة</p></article>
      <article><span>محتاجة تدخل</span><strong>{sum.attention}</strong><p>من غير مندوب، راجعة، أو كودها مقفول</p></article>
      <article><span>كاش التوصيل المتسجل</span><strong>{egp(sum.collectedPiasters)}</strong><p>اتسلّم {sum.delivered} • رجع {sum.returned}</p></article>
      <article><span>عمولة مستحقة</span><strong>{egp(sum.commissionPiasters)}</strong><p>على الطرود اللي خلصت بس</p></article>
    </section>
    <div className="filter-row"><Segments<ParcelFilter> label="عرض الطرود" value={filter} disabled={busy} onChange={setFilter} options={(Object.keys(parcelFilters) as ParcelFilter[]).map(value => ({ value, label: value === 'ATTENTION' && sum.attention ? `${parcelFilters[value]} (${sum.attention})` : parcelFilters[value] }))} />
      <button disabled={busy} onClick={() => void load()}><Icon name="refresh" />تحديث</button></div>
    <div className="status-area"><p className="visually-hidden" role="status">{busy ? 'جاري التحديث…' : done}</p>{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{error}</p>}</div>
    {rows && !shown.length && <Empty title={filter === 'ATTENTION' ? 'مفيش طرود محتاجة تدخل' : 'مفيش طرود هنا'}>الطرود بتظهر هنا لما العملاء يبعتوها في المنطقة دي.</Empty>}
    <div className="case-grid">{shown.map(p => { const stage = parcelStages[p.stage]; return <article className="case-card" key={p.id}>
      <header><div><h3>طرد {code(p.id)}</h3><p>{p.sender} • {cairo.format(new Date(p.createdAt))}</p></div><Badge tone={p.codeLocked ? 'danger' : stage.tone}>{p.codeLocked ? 'الكود مقفول' : stage.label}</Badge></header>
      <p><strong>من:</strong> {p.pickupText}</p><p><strong>لـ:</strong> {p.dropoffText}</p>
      <p className="case-total"><span>سعر التوصيل • {parcelPayers[p.feePayer]}</span><bdi>{egp(p.deliveryFeePiasters)}</bdi></p>
      <p className="small-note">{parcelSizes[p.size]} • {p.collectedPiasters ? `الكاش المتسجل ${egp(p.collectedPiasters)}` : 'الكاش لسه ماتحصّلش'} • العمولة {egp(p.commissionAccruedPiasters || p.commissionPiasters)}{p.riderName ? ` • المندوب: ${p.riderName}` : ''}</p>
      {p.returnReason && <p className="hint">سبب الرجوع: {p.returnReason} • رسوم الرجوع {egp(p.returnFeePiasters)} على الراسل</p>}
      {p.refusedReason && <p className="hint">المندوب رفض الاستلام: {parcelRefusals[p.refusedReason]}</p>}
      {p.codeAttempts > 0 && !p.codeLocked && <p className="hint">محاولات كود غلط: {p.codeAttempts} من 5</p>}
      <Photos session={session} parcel={p} />
      {needsAttention(p) && p.stage === 'AWAITING_RIDER' && <p className="hint">لو مفيش مندوب قريب، اعرضه يدوي من «العمليات والتوزيع».</p>}
      <div className="button-row">
        {canUnlock(p) && <button disabled={busy} onClick={() => act(p, 'unlock-code', 'اتأكدت من الراسل؟ اكتب سبب فتح الكود', 'الكود اتفتح')}>فتح الكود</button>}
        {staffCanCancel(p) && <button className="danger" disabled={busy} onClick={() => act(p, 'cancel', 'سبب إلغاء الطرد (بيتحفظ في سجل المراجعة)', 'الطرد اتلغى')}>إلغاء الطرد</button>}
      </div>
    </article>; })}</div>
  </>;
}

export default function Page() {
  return <SessionGate title="الطرود" roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <><PageHead title="الطرود">طرود العملاء من عنوان لعنوان: المتابعة، فتح الكود المقفول، والإلغاء قبل الاستلام.</PageHead>
    <RegionScope session={session} expired={expired}>{regionId => <Parcels session={session} expired={expired} regionId={regionId} />}</RegionScope></>}</SessionGate>;
}
