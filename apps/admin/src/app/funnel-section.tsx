'use client';
import { useI18n } from '../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { barWidths, formatBps, type Funnel, funnelInfo, parseFunnel } from './funnel.mjs';
import { cairoDay, dayLabel, formatCount, type Preset, presetRange, presets } from './insights.mjs';
import RecoveryStatus from './recovery-status';
import { Segments, Skeleton } from './ui';
import { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';

const fixed = presets.filter(p => p.value !== 'custom') as { value: Exclude<Preset, 'custom'>; label: string }[];

/** The order funnel of a region (F13.13): five steps, each in customers per day, with the conversion between steps. */
export default function FunnelSection({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, locale } = useI18n();
  const span = (from: string, to: string) => from === to ? dayLabel(from, locale) : `${dayLabel(from, locale)} – ${dayLabel(to, locale)}`;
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
    <h3 className="section-title" id="funnel-title">{t('رحلة الطلب (القمع)')}</h3>
    <div className="insight-controls"><Segments label={t('فترة القمع')} value={preset} onChange={setPreset} options={fixed} disabled={desk.busy} /></div>
    <p className="small-note">{t('كل خطوة بعدد العملاء في اليوم (العميل بيتحسب مرة واحدة في كل خطوة كل يوم)، في المنطقة دي بس، والأيام بتوقيت القاهرة. مفيش أي بيانات عن شخص بعينه.')}</p>
    <RecoveryStatus {...desk} />{!data && desk.busy && <Skeleton />}
    {data && <>
      <p className="small-note">{t('الفترة: {period}. من فتح محل لحد التسليم: {current} (الفترة اللي قبلها: {previous}).', { period: span(data.period.from, data.period.to), current: formatBps(data.overallBps.current), previous: formatBps(data.overallBps.previous) })}</p>
      <ol className="funnel">{data.steps.map((step, i) => <li className="funnel-step" key={step.step}>
        <span>{t(funnelInfo[step.step].label)}{step.conversionBps !== null && <span className="funnel-rate"> {t('({rate} من اللي قبلها)', { rate: formatBps(step.conversionBps) })}</span>}{step.aboveEarlier && <span className="funnel-rate"> {t('• فيه عملاء وصلوا هنا من غير الخطوة اللي قبلها')}</span>}</span>
        <span className="funnel-bar" role="img" aria-label={`${t(funnelInfo[step.step].label)}: ${step.count}`}><span style={{ inlineSize: `${widths[i]}%` }} /></span>
        <strong><bdi>{formatCount(step.count)}</bdi></strong>
      </li>)}</ol>
      <details><summary>{t('التعريفات والفترة اللي قبلها')}</summary>
        <table><thead><tr><th>{t('الخطوة')}</th><th>{t('الفترة دي')}</th><th>{t('اللي قبلها')}</th><th>{t('التعريف')}</th></tr></thead>
          <tbody>{data.steps.map((step, i) => <tr key={step.step}><td>{t(funnelInfo[step.step].label)}</td><td><bdi>{formatCount(step.count)}</bdi></td><td><bdi>{formatCount(data.previousSteps[i].count)}</bdi></td><td>{t(funnelInfo[step.step].definition)}</td></tr>)}</tbody></table>
        <p className="small-note">{t('النسبة ممكن تعدي 100%: عميل ممكن يطلب النهارده من سلة اتعملت إمبارح، أو طلبه يتسلم تاني يوم.')}</p>
      </details>
    </>}
  </section>;
}
