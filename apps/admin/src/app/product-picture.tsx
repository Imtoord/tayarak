'use client';
import { useEffect, useId, useState } from 'react';
import type { Product } from './management.mjs';
import { pictureSrc, preparePicture } from './picture.mjs';
import { Icon } from './ui';
import type { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';

/** A waiting picture is private, so it is read with the session instead of a public address. */
export function Waiting({ session, path, alt, width = 96, height = 96 }: { session: WebSession; path: string; alt: string; width?: number; height?: number }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let live = true, made = '';
    session.request<Blob>(path, { asPicture: true }).then(blob => { if (live) { made = URL.createObjectURL(blob); setUrl(made); } }, () => {});
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [session, path]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt={alt} width={width} height={height} /> : <span className="no-picture"><Icon name="picture" /></span>;
}
export default function ProductPicture({ session, product, staff, desk, reload }: { session: WebSession; product: Product; staff: boolean; desk: ReturnType<typeof useRecovery>; reload: () => Promise<void> }) {
  const [problem, setProblem] = useState(''), [asking, setAsking] = useState<'' | 'REFUSE' | 'REMOVE'>(''), [reason, setReason] = useState(''), input = useId(), locked = desk.busy || desk.uncertain, path = `products/${product.id}/image`;
  const choose = async (file?: File) => { if (!file) return; setProblem(''); try { desk.sendPicture(path, await preparePicture(file), staff ? 'الصورة ظهرت للعملاء.' : 'الصورة وصلت للإدارة. هتظهر للعملاء بعد المراجعة.', reload); } catch (error) { setProblem(error instanceof Error ? error.message : 'الصورة مااتفتحتش.'); } };
  const review = (approve: boolean, why: string) => desk.send(`product-images/${product.pendingImageId}/review`, { approve, reason: why }, approve ? 'الصورة ظهرت للعملاء.' : 'الصورة اترفضت، والمحل هيشوف السبب.', reload);
  return <div className="product-picture">
    <div className="pictures">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {product.imageId ? <figure><img src={pictureSrc(product.thumbUrl) ?? `/api/product-images/${product.imageId}?size=small`} alt={`صورة ${product.name}`} width={96} height={96} /><figcaption>ظاهرة للعملاء</figcaption></figure> : !product.pendingImageId && <span className="no-picture"><Icon name="picture" />من غير صورة</span>}
      {product.pendingImageId && <figure><Waiting session={session} path={`product-images/${encodeURIComponent(product.pendingImageId)}/preview`} alt={`صورة ${product.name} المستنية المراجعة`} /><figcaption>مستنية المراجعة</figcaption></figure>}</div>
    {product.imageRefusedBecause && <p className="warn-text">آخر صورة اترفضت: {product.imageRefusedBecause}</p>}{problem && <p role="alert" className="portal-error">{problem}</p>}
    {asking ? <form className="edit-form" onSubmit={event => { event.preventDefault(); if (asking === 'REFUSE') review(false, reason.trim()); else desk.send(path, { reason: reason.trim() }, 'الصورة اتشالت.', reload, 'DELETE'); }}><label>{asking === 'REFUSE' ? 'سبب الرفض، والمحل هيشوفه' : 'سبب شيل الصورة'}<input value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} autoComplete="off" /></label><div className="button-row"><button className="primary" disabled={locked || !reason.trim()}>تأكيد</button><button type="button" onClick={() => setAsking('')}>رجوع</button></div></form>
      : <div className="button-row">{staff && product.pendingImageId && <><button className="primary" disabled={locked} aria-label={`الموافقة على صورة ${product.name}`} onClick={() => review(true, 'الصورة واضحة ومناسبة')}>الموافقة على الصورة</button><button className="danger" disabled={locked} aria-label={`رفض صورة ${product.name}`} onClick={() => setAsking('REFUSE')}>رفض الصورة</button></>}
        <input id={input} type="file" accept="image/*" className="visually-hidden" disabled={locked} onChange={event => { void choose(event.target.files?.[0]); event.target.value = ''; }} /><label htmlFor={input} className="file-button" aria-disabled={locked}><Icon name="picture" />{product.imageId || product.pendingImageId ? 'تغيير الصورة' : 'إضافة صورة'}<span className="visually-hidden"> لـ {product.name}</span></label>
        {(product.imageId || product.pendingImageId) && <button disabled={locked} aria-label={`شيل صورة ${product.name}`} onClick={() => setAsking('REMOVE')}>شيل الصورة</button>}</div>}</div>;
}
