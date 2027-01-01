'use client';
import { keepArabic } from '../../l10n/text.mjs';
import { useI18n } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { accepted, parseWaiting, type WaitingProduct, unscaled } from '../management.mjs';
import { placeName } from '../names.mjs';
import ProductPicture from '../product-picture';
import RecoveryStatus from '../recovery-status';
import { Badge, Empty, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

/** Every branch in one list, so nobody has to open the branches one by one. */
export default function ReviewQueue({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, money } = useI18n();
  const desk = useRecovery(session, expired, accepted), { read } = desk, locked = desk.busy || desk.uncertain;
  const [rows, setRows] = useState<WaitingProduct[] | null>(null), [next, setNext] = useState<string | null>(null);
  const load = useCallback(async (after?: string) => {
    if (!after) setRows(null);
    const page = parseWaiting(await session.request(`admin/regions/${encodeURIComponent(region)}/products-to-review${after ? `?after=${encodeURIComponent(after)}` : ''}`));
    setRows(old => after && old ? [...old, ...page.items] : page.items); setNext(page.nextAfter);
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load()); }, [load]);
  return <><RecoveryStatus {...desk} />{!rows && desk.busy && <Skeleton />}{rows && !rows.length && <Empty icon="check" title={t('مفيش حاجة مستنية المراجعة')}>{t('المحلات بتضيف على طول من غير مراجعة. هنا بتظهر منتجات الصيدليات، والمنتجات المخفية عن العملاء.')}</Empty>}
    <div className="case-grid">{rows?.map(row => <article className="case-card" key={`${row.id}:${row.version}:${row.pendingImageId}`}><header><div><h3>{row.name}</h3><p>{placeName(row.vendorName, row.branchLabel)}</p></div><Badge tone="warning">{row.isApproved ? t('صورة جديدة') : t('مش ظاهر للعملاء')}</Badge></header>
      <p className="case-total"><span>{t('السعر')}</span><bdi>{money(row.pricePiasters)}</bdi></p><p>{row.weightGrams ? t('{weight} كجم', { weight: unscaled(row.weightGrams, 1000) }) : t('الوزن ناقص')} • {row.volumeCm3 ? t('{volume} لتر', { volume: unscaled(row.volumeCm3, 1000) }) : t('الحجم ناقص')}</p>
      <ProductPicture session={session} product={row} staff desk={desk} reload={() => load()} />
      {!row.isApproved && <button className="primary" disabled={locked || !row.weightGrams || !row.volumeCm3} onClick={() => desk.send(`products/${row.id}`, { isApproved: true, expectedVersion: row.version, reason: keepArabic('اتراجع من قايمة المراجعة') }, t('المنتج ظهر للعملاء.'), () => load(), 'PATCH')}>{t('الموافقة على {name}', { name: row.name })}</button>}
      {!row.isApproved && (!row.weightGrams || !row.volumeCm3) && <p className="small-note">{t('الوزن والحجم لازم يتكتبوا الأول من صفحة المنتج.')}</p>}</article>)}</div>
    {next && <button disabled={desk.busy} onClick={() => read(() => load(next))}>{t('منتجات أكتر')}</button>}</>;
}
