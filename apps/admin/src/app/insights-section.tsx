'use client';
import { useI18n } from '../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import BarChart from './bar-chart';
import { type Metric, type MetricId, type Metrics, type Preset, cairoDay, changePercent, changeText, dayLabel, formatValue, metricInfo, metricOrder, parseMetrics, presetRange, presets, rangeProblem, unavailableReasons } from './insights.mjs';
import RecoveryStatus from './recovery-status';
import { Segments, Skeleton } from './ui';
import { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';

const span = (from: string, to: string, locale: 'ar' | 'en') => from === to ? dayLabel(from, locale) : `${dayLabel(from, locale)} – ${dayLabel(to, locale)}`;
function Card({ id, metric, previousLabel }: { id: MetricId; metric: Metric; previousLabel: string }) {
  const { t } = useI18n();
  const info = metricInfo[id], change = changePercent(metric.current, metric.previous), unavailable = metric.current === null;
  return <article className="insight-card" data-change={unavailable ? 'none' : change.kind}>
    <h4>{t(info.label)}</h4>
    {unavailable ? <><strong>{t('مش متاح')}</strong><p className="small-note">{t(unavailableReasons[metric.unavailable ?? ''] ?? '')}</p></>
      : <><strong><bdi>{t(formatValue(metric.unit, metric.current as number | string))}</bdi></strong>
        <p className="insight-compare">{previousLabel}: <bdi>{metric.previous === null ? t('مش متاح') : t(formatValue(metric.unit, metric.previous))}</bdi></p>
        <p className="insight-change">{t(changeText(change))}</p></>}
    <details><summary>{t('التعريف')}</summary><p>{t(info.definition)}</p></details>
  </article>;
}

export default function InsightsSection({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, locale } = useI18n();
  const desk = useRecovery(session, expired), { read } = desk;
  const [today] = useState(() => cairoDay()), [preset, setPreset] = useState<Preset>('week'), [custom, setCustom] = useState({ from: today, to: today });
  const [data, setData] = useState<Metrics | null>(null), [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async (range: { from: string; to: string }) => {
    setData(null);
    setData(parseMetrics(await session.request(`admin/regions/${encodeURIComponent(region)}/metrics?from=${range.from}&to=${range.to}`)));
  }, [session, region]);
  const range = presetRange(preset, today, custom);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (preset !== 'custom') read(() => load(presetRange(preset, today))); }, [preset, load]);
  const submit = () => { const bad = rangeProblem(custom.from, custom.to); setProblem(bad); if (!bad) read(() => load(custom)); };
  const previousLabel = data ? t('الفترة اللي قبلها ({span})', { span: span(data.previousPeriod.from, data.previousPeriod.to, locale) }) : t('الفترة اللي قبلها');
  return <section aria-labelledby="insights-title">
    <h3 className="section-title" id="insights-title">{t('أرقام الفترة')}</h3>
    <div className="insight-controls"><Segments label={t('الفترة')} value={preset} onChange={setPreset} options={presets} disabled={desk.busy} />
      {preset === 'custom' && <form className="insight-range" onSubmit={event => { event.preventDefault(); submit(); }}>
        <label>{t('من')}<input type="date" value={custom.from} max={today} onChange={event => setCustom({ ...custom, from: event.target.value })} required /></label>
        <label>{t('لحد')}<input type="date" value={custom.to} max={today} onChange={event => setCustom({ ...custom, to: event.target.value })} required /></label>
        <button type="submit" disabled={desk.busy}>{t('اعرض')}</button></form>}
    </div>
    {problem && <p className="portal-error" role="alert">{t(problem)}</p>}
    <p className="small-note">{t('طلبات حقيقية بس، والأيام بتوقيت القاهرة.')} {preset !== 'custom' || data ? t('الفترة: {span}.', { span: span(data?.period.from ?? range.from, data?.period.to ?? range.to, locale) }) : ''}</p>
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && <>
      <div className="insight-grid">{metricOrder.map(id => <Card key={id} id={id} metric={data.metrics[id]} previousLabel={previousLabel} />)}</div>
      <div className="chart-grid">
        <BarChart title={t('الطلبات يوم بيوم')} days={data.series.current} lines={[{ name: t('اتعملت'), pick: d => d.ordersPlaced }, { name: t('اتسلمت'), pick: d => d.ordersDelivered }, { name: t('اتلغت'), pick: d => d.ordersCancelled }]} />
        <BarChart title={t('رسوم التوصيل والعمولة يوم بيوم')} days={data.series.current}
          lines={[{ name: t('رسوم توصيل'), pick: d => d.deliveryFeesPiasters, money: true }, { name: t('عمولة مستحقة'), pick: d => d.commissionAccruedPiasters, money: true }, { name: t('عمولة اتحصّلت'), pick: d => d.commissionCollectedPiasters, money: true }]}
          tableLines={[{ name: t('قيمة البضاعة (مش إيراد المنصة)'), pick: d => d.grossMerchandiseValuePiasters, money: true }, { name: t('رسوم توصيل'), pick: d => d.deliveryFeesPiasters, money: true }, { name: t('عمولة مستحقة'), pick: d => d.commissionAccruedPiasters, money: true }, { name: t('عمولة اتحصّلت'), pick: d => d.commissionCollectedPiasters, money: true }]}
          note={t('الرسم بيوريك رسوم التوصيل والعمولة بس. قيمة البضاعة فلوس المحلات، وهي في الجدول لوحدها.')} />
      </div></>}
  </section>;
}
