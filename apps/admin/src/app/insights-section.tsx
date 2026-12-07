'use client';
import { useCallback, useEffect, useState } from 'react';
import BarChart from './bar-chart';
import { type Metric, type MetricId, type Metrics, type Preset, cairoDay, changePercent, changeText, dayLabel, formatValue, metricInfo, metricOrder, parseMetrics, presetRange, presets, rangeProblem, unavailableReasons } from './insights.mjs';
import RecoveryStatus from './recovery-status';
import { Segments, Skeleton } from './ui';
import { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';

const span = (from: string, to: string) => from === to ? dayLabel(from) : `${dayLabel(from)} – ${dayLabel(to)}`;
function Card({ id, metric, previousLabel }: { id: MetricId; metric: Metric; previousLabel: string }) {
  const info = metricInfo[id], change = changePercent(metric.current, metric.previous), unavailable = metric.current === null;
  return <article className="insight-card" data-change={unavailable ? 'none' : change.kind}>
    <h4>{info.label}</h4>
    {unavailable ? <><strong>مش متاح</strong><p className="small-note">{unavailableReasons[metric.unavailable ?? ''] ?? ''}</p></>
      : <><strong><bdi>{formatValue(metric.unit, metric.current as number | string)}</bdi></strong>
        <p className="insight-compare">{previousLabel}: <bdi>{metric.previous === null ? 'مش متاح' : formatValue(metric.unit, metric.previous)}</bdi></p>
        <p className="insight-change">{changeText(change)}</p></>}
    <details><summary>التعريف</summary><p>{info.definition}</p></details>
  </article>;
}

export default function InsightsSection({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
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
  const previousLabel = data ? `الفترة اللي قبلها (${span(data.previousPeriod.from, data.previousPeriod.to)})` : 'الفترة اللي قبلها';
  return <section aria-labelledby="insights-title">
    <h3 className="section-title" id="insights-title">أرقام الفترة</h3>
    <div className="insight-controls"><Segments label="الفترة" value={preset} onChange={setPreset} options={presets} disabled={desk.busy} />
      {preset === 'custom' && <form className="insight-range" onSubmit={event => { event.preventDefault(); submit(); }}>
        <label>من<input type="date" value={custom.from} max={today} onChange={event => setCustom({ ...custom, from: event.target.value })} required /></label>
        <label>لحد<input type="date" value={custom.to} max={today} onChange={event => setCustom({ ...custom, to: event.target.value })} required /></label>
        <button type="submit" disabled={desk.busy}>اعرض</button></form>}
    </div>
    {problem && <p className="portal-error" role="alert">{problem}</p>}
    <p className="small-note">طلبات حقيقية بس، والأيام بتوقيت القاهرة. {preset !== 'custom' || data ? `الفترة: ${span(data?.period.from ?? range.from, data?.period.to ?? range.to)}.` : ''}</p>
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && <>
      <div className="insight-grid">{metricOrder.map(id => <Card key={id} id={id} metric={data.metrics[id]} previousLabel={previousLabel} />)}</div>
      <div className="chart-grid">
        <BarChart title="الطلبات يوم بيوم" days={data.series.current} lines={[{ name: 'اتعملت', pick: d => d.ordersPlaced }, { name: 'اتسلمت', pick: d => d.ordersDelivered }, { name: 'اتلغت', pick: d => d.ordersCancelled }]} />
        <BarChart title="رسوم التوصيل والعمولة يوم بيوم" days={data.series.current}
          lines={[{ name: 'رسوم توصيل', pick: d => d.deliveryFeesPiasters, money: true }, { name: 'عمولة مستحقة', pick: d => d.commissionAccruedPiasters, money: true }, { name: 'عمولة اتحصّلت', pick: d => d.commissionCollectedPiasters, money: true }]}
          tableLines={[{ name: 'قيمة البضاعة (مش إيراد المنصة)', pick: d => d.grossMerchandiseValuePiasters, money: true }, { name: 'رسوم توصيل', pick: d => d.deliveryFeesPiasters, money: true }, { name: 'عمولة مستحقة', pick: d => d.commissionAccruedPiasters, money: true }, { name: 'عمولة اتحصّلت', pick: d => d.commissionCollectedPiasters, money: true }]}
          note="الرسم بيوريك رسوم التوصيل والعمولة بس. قيمة البضاعة فلوس المحلات، وهي في الجدول لوحدها." />
      </div></>}
  </section>;
}
