'use client';
import { msg } from '../l10n/text.mjs';
import { useI18n } from '../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { parsePerformance, performancePresets, performanceQuery, performanceRows, type Performance } from './rider-performance.mjs';
import { Empty, Segments, Skeleton } from './ui';
import { ApiError, type WebSession } from './web-session.mjs';

/** One Rider's figures and rating, read only. Nothing here can change an offer, pay or access. */
export default function RiderPerformancePanel({ session, region, riderId, expired }: { session: WebSession; region: string; riderId: string; expired: () => void }) {
  const { t, locale } = useI18n();
  const [days, setDays] = useState(30), [data, setData] = useState<Performance | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(true);
  const load = useCallback(async (live: { current: boolean }) => {
    setBusy(true); setError(''); setData(null);
    try {
      const row = parsePerformance(await session.request(`admin/regions/${encodeURIComponent(region)}/riders/${encodeURIComponent(riderId)}/performance?${performanceQuery(days)}`));
      if (live.current) setData(row);
    } catch (e) {
      if (!live.current) return;
      if (e instanceof ApiError && e.status === 401) expired(); else setError(e instanceof ApiError ? e.message : msg('تعذّر تحميل الأداء. جرّب تاني.'));
    } finally { if (live.current) setBusy(false); }
  }, [session, region, riderId, days, expired]);
  useEffect(() => { const live = { current: true }; void load(live); return () => { live.current = false; }; }, [load]);
  const rows = data ? performanceRows(data, locale) : [];
  return <section className="panel" aria-label={t('أداء المندوب')} aria-busy={busy}>
    <h3>{t('الأداء والتقييم')}</h3><p>{t('معلومات للمتابعة بس. مفيش إجراء أو عقوبة بتتعمل تلقائي بسببها، ومفيش ترتيب بين المناديب. الفترة بتوقيت القاهرة.')}</p>
    <Segments<string> label={t('الفترة')} value={String(days)} onChange={value => setDays(Number(value))} disabled={busy} options={performancePresets.map(p => ({ value: String(p.days), label: t(p.label) }))} />
    {busy && <Skeleton rows={3} />}
    {error && <p role="alert">{t(error)} <button onClick={() => void load({ current: true })}>{t('جرّب تاني')}</button></p>}
    {data && !data.completedDeliveries && !data.offers.received && <Empty title={t('مفيش نشاط في الفترة دي')} />}
    {data && <dl className="finance-balances">{rows.map(row => <div key={row.key}><dt>{t(row.label)}</dt><dd>{t(row.value, row.args)}<small> {t(row.note)}</small></dd></div>)}</dl>}
  </section>;
}
