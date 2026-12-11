'use client';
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
  const [problem, setProblem] = useState(''), [asking, setAsking] = useState<'' | 'REMOVE' | 'REFUSE'>(''), [reason, setReason] = useState(''), [seen, setSeen] = useState(0), input = useId();
  // The address stays the same when the photo changes, so the preview is asked for again after each change.
  const changed = async () => { setSeen(n => n + 1); await reload(); };
  const locked = desk.busy || desk.uncertain, path = `admin/riders/${encodeURIComponent(rider.id)}/photo`, name = rider.displayName ?? 'المندوب';
  const waiting = rider.waitingPhotoId, done = async () => { setAsking(''); setReason(''); await changed(); };
  const review = (approve: boolean, why: string) => waiting && desk.send(`rider-photos/${encodeURIComponent(waiting)}/review`, { approve, reason: why }, approve ? 'الصورة الجديدة بقت هي اللي العميل بيشوفها.' : 'الصورة اترفضت، والمندوب هيشوف السبب.', done);
  const choose = async (file?: File) => { if (!file) return; setProblem(''); try { desk.sendPicture(path, await preparePicture(file, 'square'), 'صورة المندوب اتحفظت.', changed); } catch (error) { setProblem(error instanceof Error ? error.message : 'الصورة مااتفتحتش.'); } };
  return <div className="product-picture rider-photo">
    <div className="pictures">{rider.hasPhoto ? <figure><Waiting session={session} path={`${path}?seen=${seen}`} alt={`صورة ${name}`} width={72} height={72} /><figcaption>العميل بيشوفها وقت التوصيل بس</figcaption></figure> : <span className="no-picture"><Icon name="picture" />من غير صورة</span>}
      {waiting && <figure><Waiting session={session} path={`rider-photos/${encodeURIComponent(waiting)}`} alt={`صورة جديدة بعتها ${name}، مستنية المراجعة`} width={72} height={72} /><figcaption>بعتها من التطبيق، مستنية المراجعة</figcaption></figure>}</div>
    {problem && <p role="alert" className="portal-error">{problem}</p>}
    {asking ? <form className="edit-form" onSubmit={event => { event.preventDefault(); if (asking === 'REFUSE') review(false, reason.trim()); else desk.send(path, { reason: reason.trim() }, 'الصورة اتشالت.', done, 'DELETE'); }}><label>{asking === 'REFUSE' ? 'سبب الرفض، والمندوب هيشوفه' : 'سبب شيل الصورة'}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label><div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>{asking === 'REFUSE' ? 'ارفض الصورة' : 'شيل الصورة'}</button><button type="button" onClick={() => setAsking('')}>رجوع</button></div></form>
      : <div className="button-row">{waiting && <><button className="primary" disabled={locked} aria-label={`الموافقة على صورة ${name} الجديدة، بعد ما تتأكد إنها نفس الشخص`} onClick={() => review(true, 'نفس الشخص اللي اتأكدنا من بطاقته')}>الموافقة</button><button className="danger" disabled={locked} aria-label={`رفض صورة ${name} الجديدة`} onClick={() => setAsking('REFUSE')}>رفض</button></>}<input id={input} type="file" accept="image/*" capture="user" className="visually-hidden" disabled={locked} onChange={event => { void choose(event.target.files?.[0]); event.target.value = ''; }} /><label htmlFor={input} className="file-button" aria-disabled={locked}><Icon name="picture" />{rider.hasPhoto ? 'صورة جديدة' : 'صوّر المندوب'}<span className="visually-hidden"> لـ {name}، بعد ما تتأكد من بطاقته</span></label>
        {rider.hasPhoto && <button disabled={locked} aria-label={`شيل صورة ${name}`} onClick={() => setAsking('REMOVE')}>شيل</button>}</div>}
  </div>;
}
