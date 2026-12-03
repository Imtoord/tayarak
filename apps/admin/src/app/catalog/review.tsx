'use client';
import { useCallback, useEffect, useState } from 'react';
import { accepted, parseWaiting, type WaitingProduct, unscaled } from '../management.mjs';
import ProductPicture from '../product-picture';
import RecoveryStatus from '../recovery-status';
import { Badge, Empty, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import { egp, type WebSession } from '../web-session.mjs';

/** Every branch in one list, so nobody has to open the branches one by one. */
export default function ReviewQueue({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [rows, setRows] = useState<WaitingProduct[] | null>(null), [next, setNext] = useState<string | null>(null);
  const load = useCallback(async (after?: string) => {
    if (!after) setRows(null);
    const page = parseWaiting(await session.request(`admin/regions/${encodeURIComponent(region)}/products-to-review${after ? `?after=${encodeURIComponent(after)}` : ''}`));
    setRows(old => after && old ? [...old, ...page.items] : page.items); setNext(page.nextAfter);
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  return <><RecoveryStatus {...desk} />{!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty title="مفيش حاجة مستنية المراجعة">المنتجات والصور الجديدة بتظهر هنا أول ما المحلات تضيفها.</Empty>}
    <div className="case-grid">{rows?.map(row => <article className="case-card" key={`${row.id}:${row.version}:${row.pendingImageId}`}><header><div><h3>{row.name}</h3><p>{row.vendorName} • {row.branchLabel}</p></div><Badge tone="warning">{row.isApproved ? 'صورة جديدة' : 'منتج جديد أو اتعدّل'}</Badge></header>
      <p className="case-total"><span>السعر</span><bdi>{egp(row.pricePiasters)}</bdi></p><p>{row.weightGrams ? `${unscaled(row.weightGrams, 1000)} كجم` : 'الوزن ناقص'} • {row.volumeCm3 ? `${unscaled(row.volumeCm3, 1000)} لتر` : 'الحجم ناقص'}</p>
      <ProductPicture session={session} product={row} staff desk={desk} reload={() => load()} />
      {!row.isApproved && <button className="primary" disabled={locked || !row.weightGrams || !row.volumeCm3} onClick={() => desk.send(`products/${row.id}`, { isApproved: true, expectedVersion: row.version, reason: 'اتراجع من قايمة المراجعة' }, 'المنتج ظهر للعملاء.', () => load(), 'PATCH')}>{`الموافقة على ${row.name}`}</button>}
      {!row.isApproved && (!row.weightGrams || !row.volumeCm3) && <p className="small-note">الوزن والحجم لازم يتكتبوا الأول من صفحة المنتج.</p>}</article>)}</div>
    {next && <button disabled={desk.busy} onClick={() => read(() => load(next))}>منتجات أكتر</button>}</>;
}
