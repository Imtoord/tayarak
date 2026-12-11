'use client';
import { useId, useState } from 'react';
import { preparePicture } from './picture.mjs';
import { Waiting } from './product-picture';
import { Icon } from './ui';
import type { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';

/**
 * A Rider's photo, taken by staff when they check the Rider's identity in person. Private: read with the session,
 * never from a public address. The customer sees it only while this Rider carries their order.
 */
export default function RiderPhoto({ session, rider, desk, reload }: { session: WebSession; rider: { id: string; displayName?: string; hasPhoto?: boolean }; desk: ReturnType<typeof useRecovery>; reload: () => Promise<void> }) {
  const [problem, setProblem] = useState(''), [removing, setRemoving] = useState(false), [reason, setReason] = useState(''), [seen, setSeen] = useState(0), input = useId();
  // The address stays the same when the photo changes, so the preview is asked for again after each change.
  const changed = async () => { setSeen(n => n + 1); await reload(); };
  const locked = desk.busy || desk.uncertain, path = `admin/riders/${encodeURIComponent(rider.id)}/photo`, name = rider.displayName ?? 'المندوب';
  const choose = async (file?: File) => { if (!file) return; setProblem(''); try { desk.sendPicture(path, await preparePicture(file, 'square'), 'صورة المندوب اتحفظت.', changed); } catch (error) { setProblem(error instanceof Error ? error.message : 'الصورة مااتفتحتش.'); } };
  return <div className="product-picture rider-photo">
    <div className="pictures">{rider.hasPhoto ? <figure><Waiting session={session} path={`${path}?seen=${seen}`} alt={`صورة ${name}`} width={72} height={72} /><figcaption>العميل بيشوفها وقت التوصيل بس</figcaption></figure> : <span className="no-picture"><Icon name="picture" />من غير صورة</span>}</div>
    {problem && <p role="alert" className="portal-error">{problem}</p>}
    {removing ? <form className="edit-form" onSubmit={event => { event.preventDefault(); desk.send(path, { reason: reason.trim() }, 'الصورة اتشالت.', async () => { setRemoving(false); setReason(''); await changed(); }, 'DELETE'); }}><label>سبب شيل الصورة<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label><div className="button-row"><button className="danger" disabled={locked || !reason.trim()}>شيل الصورة</button><button type="button" onClick={() => setRemoving(false)}>رجوع</button></div></form>
      : <div className="button-row"><input id={input} type="file" accept="image/*" capture="user" className="visually-hidden" disabled={locked} onChange={event => { void choose(event.target.files?.[0]); event.target.value = ''; }} /><label htmlFor={input} className="file-button" aria-disabled={locked}><Icon name="picture" />{rider.hasPhoto ? 'صورة جديدة' : 'صوّر المندوب'}<span className="visually-hidden"> لـ {name}، بعد ما تتأكد من بطاقته</span></label>
        {rider.hasPhoto && <button disabled={locked} aria-label={`شيل صورة ${name}`} onClick={() => setRemoving(true)}>شيل</button>}</div>}
  </div>;
}
