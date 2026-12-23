'use client';
import { useI18n } from '../../l10n/provider';
import Link from 'next/link';
import { type ReactNode, useEffect, useState } from 'react';
import { usePortalTask } from '../portal-task';
import { Badge } from '../ui';
import { type WebSession } from '../web-session.mjs';

/** The shop's day at a glance (Phase 3, MERCH-01): what is about to run out, and what sold most this week. */
type Low = { id: string; name: string; stockQuantity: number; branch: { label: string } };
type Sales = { products: { productId: string | null; name: string; units: number; goodsPiasters: number }[] };
const cairoDay = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

export default function MerchantSummary({ session, expired, children }: { session: WebSession; expired: () => void; children?: ReactNode }) {
  const { t, money } = useI18n();
  const { error, run } = usePortalTask(expired);
  const [low, setLow] = useState<Low[] | null>(null), [best, setBest] = useState<Sales['products'] | null>(null);
  useEffect(() => { void run(async () => {
    const [stock, sales] = await Promise.all([session.request<Low[]>('merchant/low-stock'), session.request<Sales>(`merchant/sales-report?from=${cairoDay(-6)}&to=${cairoDay()}`)]);
    setLow(stock); setBest(sales.products.slice(0, 5));
  }); }, [run, session]);
  const manyBranches = new Set(low?.map(p => p.branch.label)).size > 1;
  return <section className="screen-part" aria-labelledby="merchant-summary"><h2 id="merchant-summary">{t('فرعك النهارده')}</h2>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {children}
    <div className="case-grid">
      <article className="case-card"><h3>{t('هيخلص قريب')} {low && low.length > 0 && <Badge tone="warning">{low.length}</Badge>}</h3>
        {low && !low.length && <p>{t('كل المنتجات المتاحة كميتها فوق 5.')}</p>}
        {!!low?.length && <ul className="line-items">{low.slice(0, 8).map(p => <li key={p.id}><span>{p.name}{manyBranches && ` • ${p.branch.label}`}</span><bdi>{p.stockQuantity}</bdi></li>)}</ul>}
        <Link href="/catalog">{t('عدّل الكميات')}</Link></article>
      <article className="case-card"><h3>{t('الأكتر بيعًا آخر 7 أيام')}</h3>
        {best && !best.length && <p>{t('لسه مفيش طلبات اتسلّمت في الأسبوع ده.')}</p>}
        {!!best?.length && <ol className="line-items">{best.map(p => <li key={`${p.productId}:${p.name}`}><span>{t('{name} • {units} قطعة', { name: p.name, units: p.units })}</span><bdi>{money(p.goodsPiasters)}</bdi></li>)}</ol>}
        <Link href="/merchant/sales">{t('تقرير المبيعات')}</Link></article>
    </div>
  </section>;
}
