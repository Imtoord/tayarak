import { useI18n } from '../l10n/provider';
import { useId } from 'react';
import { type Day, type Money, chartScale, dayLabel, formatCount, formatEgp } from './insights.mjs';

export type Line = { name: string; pick: (day: Day) => Money; money?: boolean };
/**
 * A grouped bar chart drawn as plain SVG, with the same numbers in a table underneath for screen readers and for
 * anyone who wants exact figures. The drawing carries no information the table does not.
 */
export default function BarChart({ title, days, lines, tableLines = lines, note }: { title: string; days: Day[]; lines: Line[]; tableLines?: Line[]; note?: string }) {
  const { t, locale, dir } = useI18n();
  const titleId = useId();
  const chart = chartScale(lines.map(line => days.map(day => line.pick(day)))), money = lines.every(line => line.money);
  const first = days[0]?.date, last = days[days.length - 1]?.date;
  const text = (value: Money) => money ? t(formatEgp(value)) : formatCount(Number(value));
  return <figure className="chart">
    <figcaption>{t(title)}</figcaption>
    <svg viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-labelledby={titleId} preserveAspectRatio="none">
      <title id={titleId}>{t('{title}: {series}. الأعلى {max}. التفاصيل في الجدول تحت.', { title, series: lines.map(line => t(line.name)).join(t('، ')), max: text(chart.max) })}</title>
      <line className="chart-base" x1="0" x2={chart.width} y1={chart.baseline} y2={chart.baseline} />
      {/* The first day sits at the inline start, like the axis labels under it: on the right in Arabic, on the left in English. */}
      <g transform={dir === 'rtl' ? `translate(${chart.width} 0) scale(-1 1)` : undefined}>
        {chart.bars.map((row, kind) => row.map((bar, index) => <rect key={`${kind}-${index}`} className="chart-bar" data-k={kind} x={bar.x} y={bar.y} width={bar.width} height={Math.max(bar.height, Number(bar.value) > 0 ? 1 : 0)} />))}
      </g>
    </svg>
    <div className="chart-axis"><span>{first && dayLabel(first, locale)}</span><span>{t('الأعلى: {max}', { max: text(chart.max) })}</span><span>{last && dayLabel(last, locale)}</span></div>
    <ul className="chart-key">{lines.map((line, kind) => <li key={line.name}><i className="chart-swatch" data-k={kind} aria-hidden="true" />{t(line.name)}</li>)}</ul>
    {note && <p className="small-note">{t(note)}</p>}
    <details><summary>{t('الأرقام في جدول')}</summary>
      <div className="table-scroll"><table><caption>{t('{title} • يوم بيوم بتوقيت القاهرة', { title })}</caption>
        <thead><tr><th scope="col">{t('اليوم')}</th>{tableLines.map(line => <th scope="col" key={line.name}>{t(line.name)}</th>)}</tr></thead>
        <tbody>{days.map(day => <tr key={day.date}><th scope="row"><time dateTime={day.date}>{dayLabel(day.date, locale)}</time></th>{tableLines.map(line => <td key={line.name}><bdi>{line.money ? t(formatEgp(line.pick(day))) : formatCount(Number(line.pick(day)))}</bdi></td>)}</tr>)}</tbody></table></div>
    </details>
  </figure>;
}
