'use client';
import { useId, useState } from 'react';
import type { ShopPictureState } from './management.mjs';
import { pictureSrc, preparePicture } from './picture.mjs';
import { Waiting } from './product-picture';
import { Icon } from './ui';
import type { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';

const words = {
  logo: { title: 'لوجو المحل', hint: 'بيظهر جنب اسم المحل في القوايم والبحث. هنقصّه مربع من النص.', shape: 'square', size: [72, 72] },
  cover: { title: 'صورة الغلاف', hint: 'بتظهر فوق صفحة المحل. هنقصّها عريضة من النص.', shape: 'wide', size: [192, 72] },
} as const;

/** A shop's logo or cover: what customers see, what waits for review, and the buttons to change it. */
export default function ShopPicture({ session, vendor, kind, state, staff, desk, reload }: { session: WebSession; vendor: { id: string; name: string }; kind: 'logo' | 'cover'; state?: ShopPictureState; staff: boolean; desk: ReturnType<typeof useRecovery>; reload: () => Promise<void> }) {
  const [problem, setProblem] = useState(''), [asking, setAsking] = useState<'' | 'REFUSE' | 'REMOVE'>(''), [reason, setReason] = useState(''), input = useId();
  const locked = desk.busy || desk.uncertain, path = `vendors/${vendor.id}/images/${kind}`, w = words[kind], [width, height] = w.size, label = `${w.title} لـ ${vendor.name}`;
  const shown = state?.shown ?? null, pending = state?.pendingImageId ?? null;
  const choose = async (file?: File) => { if (!file) return; setProblem(''); try { desk.sendPicture(path, await preparePicture(file, w.shape), staff ? 'الصورة ظهرت للعملاء.' : 'الصورة وصلت للإدارة. هتظهر للعملاء بعد المراجعة.', reload); } catch (error) { setProblem(error instanceof Error ? error.message : 'الصورة مااتفتحتش.'); } };
  const review = (approve: boolean, why: string) => desk.send(`shop-images/${pending}/review`, { approve, reason: why }, approve ? 'الصورة ظهرت للعملاء.' : 'الصورة اترفضت، والمحل هيشوف السبب.', reload);
  return <div className="product-picture shop-picture">
    <h4>{w.title}</h4><p className="hint">{w.hint}</p>
    <div className="pictures">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {shown ? <figure><img src={pictureSrc(shown.thumbUrl) ?? `/api/shop-images/${shown.imageId}?size=small`} alt={label} width={width} height={height} /><figcaption>ظاهرة للعملاء</figcaption></figure> : !pending && <span className="no-picture"><Icon name="picture" />من غير صورة</span>}
      {pending && <figure><Waiting session={session} path={`shop-images/${encodeURIComponent(pending)}/preview`} alt={`${label}، مستنية المراجعة`} width={width} height={height} /><figcaption>مستنية المراجعة</figcaption></figure>}</div>
    {state?.refusedBecause && <p className="warn-text">آخر صورة اترفضت: {state.refusedBecause}</p>}{problem && <p role="alert" className="portal-error">{problem}</p>}
    {asking ? <form className="edit-form" onSubmit={event => { event.preventDefault(); if (asking === 'REFUSE') review(false, reason.trim()); else desk.send(path, { reason: reason.trim() }, 'الصورة اتشالت.', reload, 'DELETE'); }}><label>{asking === 'REFUSE' ? 'سبب الرفض، والمحل هيشوفه' : 'سبب شيل الصورة'}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label><div className="button-row"><button className="primary" disabled={locked || !reason.trim()}>تأكيد</button><button type="button" onClick={() => setAsking('')}>رجوع</button></div></form>
      : <div className="button-row">{staff && pending && <><button className="primary" disabled={locked} aria-label={`الموافقة على ${label}`} onClick={() => review(true, 'الصورة واضحة ومناسبة')}>الموافقة</button><button className="danger" disabled={locked} aria-label={`رفض ${label}`} onClick={() => setAsking('REFUSE')}>رفض</button></>}
        <input id={input} type="file" accept="image/*" className="visually-hidden" disabled={locked} onChange={event => { void choose(event.target.files?.[0]); event.target.value = ''; }} /><label htmlFor={input} className="file-button" aria-disabled={locked}><Icon name="picture" />{shown || pending ? 'تغيير' : 'إضافة'}<span className="visually-hidden"> {label}</span></label>
        {(shown || pending) && <button disabled={locked} aria-label={`شيل ${label}`} onClick={() => setAsking('REMOVE')}>شيل</button>}</div>}</div>;
}
