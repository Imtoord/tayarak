'use client';
import { useT } from '../l10n/provider';
import { keepArabic, msg } from '../l10n/text.mjs';
import { useId, useState } from 'react';
import { preparePicture } from './picture.mjs';
import { Waiting } from './product-picture';
import { Icon } from './ui';
import type { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';

/**
 * A Rider's photo, taken by staff when they check the Rider's identity in person, or sent by the Rider from the app
 * and approved here by staff who know the Rider. Private: read with the session, never from a public address. The
 * customer sees it only while this Rider carries their order.
 */
export default function RiderPhoto({ session, rider, desk, reload }: { session: WebSession; rider: { id: string; displayName?: string; hasPhoto?: boolean; waitingPhotoId?: string | null }; desk: ReturnType<typeof useRecovery>; reload: () => Promise<void> }) {
  const t = useT();
  const [problem, setProblem] = useState(''), [asking, setAsking] = useState<'' | 'REMOVE' | 'REFUSE'>(''), [reason, setReason] = useState(''), [seen, setSeen] = useState(0), input = useId();
  // The address stays the same when the photo changes, so the preview is asked for again after each change.
  const changed = async () => { setSeen(n => n + 1); await reload(); };
  const locked = desk.busy || desk.uncertain, path = `admin/riders/${encodeURIComponent(rider.id)}/photo`, name = rider.displayName ?? t('المندوب');
  const waiting = rider.waitingPhotoId, done = async () => { setAsking(''); setReason(''); await changed(); };
  const review = (approve: boolean, why: string) => waiting && desk.send(`rider-photos/${encodeURIComponent(waiting)}/review`, { approve, reason: why }, approve ? t('الصورة الجديدة بقت هي اللي العميل بيشوفها.') : t('الصورة اترفضت، والمندوب هيشوف السبب.'), done);
  const choose = async (file?: File) => { if (!file) return; setProblem(''); try { await desk.sendPicture(path, () => preparePicture(file, 'square'), t('صورة المندوب اتحفظت.'), changed); } catch (error) { setProblem(error instanceof Error ? error.message : msg('الصورة مااتفتحتش.')); } };
  return <div className="product-picture rider-photo">
    <div className="pictures">{rider.hasPhoto ? <figure><Waiting session={session} path={`${path}?seen=${seen}`} alt={t('صورة {name}', { name })} width={72} height={72} /><figcaption>{t('العميل بيشوفها وقت التوصيل بس')}</figcaption></figure> : <span className="no-picture"><Icon name="picture" />{t('من غير صورة')}</span>}
      {waiting && <figure><Waiting session={session} path={`rider-photos/${encodeURIComponent(waiting)}`} alt={t('صورة جديدة بعتها {name}، مستنية المراجعة', { name })} width={72} height={72} /><figcaption>{t('بعتها من التطبيق، مستنية المراجعة')}</figcaption></figure>}</div>
    {problem && <p role="alert" className="portal-error">{t(problem)}</p>}
    {asking ? <form className="edit-form" onSubmit={event => { event.preventDefault(); if (asking === 'REFUSE') review(false, reason.trim()); else desk.send(path, { reason: reason.trim() }, t('الصورة اتشالت.'), done, 'DELETE'); }}><label>{asking === 'REFUSE' ? t('سبب الرفض، والمندوب هيشوفه') : t('سبب شيل الصورة')}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label><div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>{asking === 'REFUSE' ? t('ارفض الصورة') : t('شيل الصورة')}</button><button type="button" onClick={() => setAsking('')}>{t('رجوع')}</button></div></form>
      : <div className="button-row">{waiting && <><button className="primary" disabled={locked} aria-label={t('الموافقة على صورة {name} الجديدة، بعد ما تتأكد إنها نفس الشخص', { name })} onClick={() => review(true, keepArabic('نفس الشخص اللي اتأكدنا من بطاقته'))}>{t('الموافقة')}</button><button className="danger" disabled={locked} aria-label={t('رفض صورة {name} الجديدة', { name })} onClick={() => setAsking('REFUSE')}>{t('ارفض')}</button></>}<input id={input} type="file" accept="image/*" capture="user" className="visually-hidden" disabled={locked} onChange={event => { void choose(event.target.files?.[0]); event.target.value = ''; }} /><label htmlFor={input} className="file-button" aria-disabled={locked}><Icon name="picture" />{rider.hasPhoto ? t('صورة جديدة') : t('صوّر المندوب')}<span className="visually-hidden"> {t('لـ {name}، بعد ما تتأكد من بطاقته', { name })}</span></label>
        {rider.hasPhoto && <button disabled={locked} aria-label={t('شيل صورة {name}', { name })} onClick={() => setAsking('REMOVE')}>{t('شيل')}</button>}</div>}
    {desk.preparing.includes(path) && <p role="status" className="small-note">{t('بنجهّز الصورة…')}</p>}
  </div>;
}
