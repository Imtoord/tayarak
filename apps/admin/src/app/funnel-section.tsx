'use client';
import { useCallback, useEffect, useState } from 'react';
import { barWidths, formatBps, type Funnel, funnelInfo, parseFunnel } from './funnel.mjs';
import { cairoDay, dayLabel, formatCount, type Preset, presetRange, presets } from './insights.mjs';
import RecoveryStatus from './recovery-status';
import { Segments, Skeleton } from './ui';
import { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';

const span = (from: string, to: string) => from === to ? dayLabel(from) : `${dayLabel(from)} – ${dayLabel(to)}`;
const fixed = presets.filter(p => p.value !== 'custom') as { value: Exclude<Preset, 'custom'>; label: string }[];

/** The order funnel of a region (F13.13): five steps, each in customers per day, with the conversion between steps. */
export default function FunnelSection({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const desk = useRecovery(session, expired), { read } = desk;
  const [today] = useState(() => cairoDay()), [preset, setPreset] = useState<Exclude<Preset, 'custom'>>('week'), [data, setData] = useState<Funnel | null>(null);
  const load = useCallback(async (range: { from: string; to: string }) => {
    setData(null);
    setData(parseFunnel(await session.request(`admin/regions/${encodeURIComponent(region)}/funnel?from=${range.from}&to=${range.to}`)));
  }, [session, region]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(() => load(presetRange(preset, today))); }, [preset, load]);
  const widths = data ? barWidths(data.steps) : [];
  return <section aria-labelledby="funnel-title">
    <h3 className="section-title" id="funnel-title">رحلة الطلب (القمع)</h3>
    <div className="insight-controls"><Segments label="فترة القمع" value={preset} onChange={setPreset} options={fixed} disabled={desk.busy} /></div>
    <p className="small-note">كل خطوة بعدد العملاء في اليوم (العميل بيتحسب مرة واحدة في كل خطوة كل يوم)، في المنطقة دي بس، والأيام بتوقيت القاهرة. مفيش أي بيانات عن شخص بعينه.</p>
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && <>
      <p className="small-note">الفترة: {span(data.period.from, data.period.to)}. من فتح محل لحد التسليم: <bdi>{formatBps(data.overallBps.current)}</bdi> (الفترة اللي قبلها: <bdi>{formatBps(data.overallBps.previous)}</bdi>).</p>
      <ol className="funnel">{data.steps.map((step, i) => <li className="funnel-step" key={step.step}>
        <span>{funnelInfo[step.step].label}{step.conversionBps !== null && <span className="funnel-rate"> ({formatBps(step.conversionBps)} من اللي قبلها)</span>}</span>
        <span className="funnel-bar" role="img" aria-label={`${funnelInfo[step.step].label}: ${step.count}`}><span style={{ inlineSize: `${widths[i]}%` }} /></span>
        <strong><bdi>{formatCount(step.count)}</bdi></strong>
      </li>)}</ol>
      <details><summary>التعريفات والفترة اللي قبلها</summary>
        <table><thead><tr><th>الخطوة</th><th>الفترة دي</th><th>اللي قبلها</th><th>التعريف</th></tr></thead>
          <tbody>{data.steps.map((step, i) => <tr key={step.step}><td>{funnelInfo[step.step].label}</td><td><bdi>{formatCount(step.count)}</bdi></td><td><bdi>{formatCount(data.previousSteps[i].count)}</bdi></td><td>{funnelInfo[step.step].definition}</td></tr>)}</tbody></table>
        <p className="small-note">النسبة ممكن تعدي 100%: عميل ممكن يطلب النهارده من سلة اتعملت إمبارح، أو طلبه يتسلم تاني يوم.</p>
      </details>
    </>}
  </section>;
}
