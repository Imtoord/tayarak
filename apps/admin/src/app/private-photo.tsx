'use client';
import { useEffect, useState } from 'react';
import { useI18n } from '../l10n/provider';
import type { WebSession } from './web-session.mjs';

export type OrderPhoto = { id: string; uploadedAt: string; deletedAt: string | null };

/** A private picture's address in this page's memory, while it is on the screen. */
export function usePrivatePicture(session: WebSession, path: string) {
  const [url, setUrl] = useState(''), [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true, made = '';
    setUrl(''); setFailed(false);
    if (path) session.request<Blob>(path, { asPicture: true }).then(blob => { if (live) { made = URL.createObjectURL(blob); setUrl(made); } }, () => { if (live) setFailed(true); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [session, path]);
  return { url, failed };
}

/** One private photo: read with the session, shown from memory, opened full size in a new tab. */
export function PrivatePhoto({ session, path, label, size = 96 }: { session: WebSession; path: string; label: string; size?: number }) {
  const { t } = useI18n();
  const { url, failed } = usePrivatePicture(session, path);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <a href={url} target="_blank" rel="noreferrer"><img className="private-photo" src={url} alt={label} width={size} height={size} /></a> : <span className="small-note">{failed ? t('الصورة مش متاحة.') : t('جاري التحميل…')}</span>;
}

/** The photos of a delivery or a return, loaded only when somebody opens them. */
export function OrderPhotos({ session, photos, title }: { session: WebSession; photos: OrderPhoto[] | undefined; title: string }) {
  const { t, date } = useI18n();
  const [open, setOpen] = useState(false);
  if (!photos?.length) return null;
  return <div className="parcel-photos">
    <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? t('اخفي الصور') : `${title} (${photos.length})`}</button>
    {open && <div className="pictures">{photos.map(photo => <figure key={photo.id}>{photo.deletedAt ? <span className="small-note">{t('الصورة اتمسحت بعد انتهاء مدة حفظها.')}</span> : <PrivatePhoto session={session} path={`order-photos/${encodeURIComponent(photo.id)}`} label={`${title} ${date(photo.uploadedAt, 'dayMonthTime')}`} />}<figcaption>{date(photo.uploadedAt, 'dayMonthTime')}</figcaption></figure>)}</div>}
  </div>;
}
