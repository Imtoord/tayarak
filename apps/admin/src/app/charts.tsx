'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../l10n/provider';
import { areaPath, compact, donutArcs, share } from './dash.mjs';
import { FigureGlyph, type GlyphName } from './figure-glyphs';
import { Icon } from './ui';

/** A figure on the dashboard: what it counts, the number, and how it moved against the period before it. */
export type Kpi = { key: string; label: string; value: ReactNode; icon: string; second?: string; tone?: 'brand' | 'gold' | 'success' | 'info' | 'ink'; note?: string; move?: { kind: string; pct: number | null }; glyph?: GlyphName };

function Move({ move }: { move: Kpi['move'] }) {
  const { t } = useI18n();
  if (!move || move.kind === 'none') return null;
  const text = move.kind === 'new' ? t('جديد') : `${move.kind === 'down' ? '−' : '+'}${Math.abs(move.pct ?? 0)}%`;
  // The poster draws the movement as an arrow and the percentage, so the direction reads before the number does.
  return <span className="kpi-move" data-kind={move.kind}><svg className="move-arrow" viewBox="0 0 12 12" aria-hidden="true"><path d={move.kind === 'down' ? 'M6 1.5V10M2.6 6.6 6 10l3.4-3.4' : 'M6 10.5V2M2.6 5.4 6 2l3.4 3.4'} /></svg><bdi dir="ltr">{text}</bdi></span>;
}

export function Kpis({ items }: { items: Kpi[] }) {
  // The sheet puts the number and its object side by side as one group, under the label, at the card's start edge.
  return <div className="kpis">{items.map(item => <article className="kpi" key={item.key} data-tone={item.tone ?? 'brand'}>
    <span className="kpi-label">{item.label}</span>
    <div className="kpi-main">
      <strong className="kpi-value">{item.value}</strong>
      {item.glyph ? <FigureGlyph name={item.glyph} /> : <span className="kpi-icon"><Icon name={item.icon} /></span>}
    </div>
    <div className="kpi-foot"><Move move={item.move} />{item.note && <span className="kpi-note">{item.note}</span>}</div>
  </article>)}</div>;
}

/**
 * The platform sheet's figure row: a tinted card per figure, its objects across the top, the label under them, the
 * number, and the movement under that. The merchant sheet's white card keeps its own component above.
 */
export function AdminFigures({ items }: { items: Kpi[] }) {
  return <section className="admin-figures">{items.map(item => <article className="admin-figure" key={item.key} data-tone={item.tone ?? 'brand'}>
    {/* The poster draws two objects on every card: the thing it counts, and the order it comes from. */}
    <div className="af-top">
      {item.glyph ? <FigureGlyph name={item.glyph} size={40} /> : <span className="af-glyph"><Icon name={item.icon} /></span>}
      {(item.glyph || item.second) && <span className="af-glyph"><Icon name={item.second ?? item.icon} /></span>}
    </div>
    <span className="af-label">{item.label}</span>
    <strong className="af-value">{item.value}</strong>
    <div className="af-foot"><Move move={item.move} />{item.note && <span className="af-note">{item.note}</span>}</div>
  </article>)}</section>;
}

/**
 * The period's line, with the day labels beneath, the way the design sheets draw it: a plain green line over a light
 * grid, no area under it and no badge on the biggest day. Values are piasters unless `money` is false; a week with no
 * sales is a flat line on zero, not a gap.
 */
export function AreaChart({ title, values, labels, money = true, note, height = 240, line = 'green' }: { title: string; values: number[]; labels: string[]; money?: boolean; note?: string; height?: number; line?: 'green' | 'red' }) {
  const { t, money: egp, number } = useI18n();
  // The sheet's line fills its panel: measure the plot box and draw in its own pixels, so a taller panel gets a taller
  // plot instead of a letterboxed one.
  const plot = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const element = plot.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      const rect = entries[0].contentRect;
      if (rect.width > 40 && rect.height > 40) setBox({ w: Math.round(rect.width), h: Math.round(rect.height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const shape = areaPath(values, box ? { width: box.w, height: box.h } : { height });
  // The axis speaks pounds when the line does, so 200,000 piasters is "2K", not a number twice the size of the figure.
  const tick = (value: number) => money ? compact(value / 100) : compact(value);
  if (!shape) return <section className="card chart-card"><h3>{title}</h3><p className="chart-empty">{t('مفيش بيانات في الفترة دي.')}</p></section>;
  return <section className="card chart-card" aria-labelledby="chart-title">
    <header className="card-head"><h3 id="chart-title">{title}</h3>{note && <p className="card-note">{note}</p>}</header>
    <div className="chart-body">
      <div className="chart-plot" ref={plot} data-line={line}>
      <svg className="chart-svg" viewBox={`0 0 ${shape.width} ${shape.height}`} role="img" aria-label={t('خط بياني: {title}', { title })}>
        {shape.ticks.map(line => <g key={line.value}>
          <line className="chart-grid-line" x1={46} x2={shape.width - 18} y1={line.y} y2={line.y} />
          <text className="chart-tick" x={38} y={line.y + 4} textAnchor="end">{tick(line.value)}</text>
        </g>)}
        <path className="chart-area" d={shape.area} />
        <path className="chart-line" d={shape.curve} />
        {shape.points.map((point, index) => <circle className="chart-dot" key={index} cx={point.x} cy={point.y} r={3} />)}
      </svg>
      {/* The poster labels one day with a dark bubble; it sits on the busiest day of the period, in pounds. */}
      <span className="chart-tip" style={{ insetInlineStart: `${(shape.peak.x / shape.width) * 100}%`, insetBlockStart: `${(shape.peak.y / shape.height) * 100}%` }}>
        <bdi>{money ? egp(shape.peak.value) : number(shape.peak.value)}</bdi>
      </span>
      </div>
      <ol className="chart-x" aria-hidden="true">{labels.map((label, index) => <li key={`${label}:${index}`}>{label}</li>)}</ol>
    </div>
  </section>;
}

/** A ring of what the orders are right now, with the total in the middle and each share beside it. */
export function DonutChart({ title, slices, centerLabel, note, order, percentOnly = false }: { title: string; slices: { key: string; label: string; value: number; tone?: string }[]; centerLabel: string; note?: string; order?: { label: string; value: number | null; tone?: string }[]; percentOnly?: boolean }) {
  const { t, number } = useI18n();
  const ring = donutArcs(slices.map(slice => slice.value));
  return <section className="card donut-card" aria-labelledby="donut-title">
    <header className="card-head"><h3 id="donut-title">{title}</h3>{note && <p className="card-note">{note}</p>}</header>
    {!ring.total ? <p className="chart-empty">{t('مفيش طلبات في الفترة دي.')}</p> : <div className="donut-body">
      <div className="donut-figure">
        <svg viewBox={`0 0 ${ring.size} ${ring.size}`} role="img" aria-label={t('{title}: {count} طلب', { title, count: number(ring.total) })}>
          {ring.slices.map(slice => <path key={slice.index} d={slice.d} data-tone={slices[slice.index].tone ?? 'brand'} />)}
        </svg>
        <span className="donut-center"><strong>{number(ring.total)}</strong><span>{centerLabel}</span></span>
      </div>
      {/* The sheet's legend is a label and "18 (14.1%)", with no colour dots: the ring itself carries the colour. */}
      {/* The poster names five states and the service counts three, so the legend keeps the poster's order and gives a
          state the service cannot count an em dash. A missing slice is not a zero. */}
      <ul className="donut-legend">{(order ?? slices.filter(slice => slice.value > 0).map(slice => ({ label: slice.label, value: slice.value as number | null, tone: slice.tone }))).map(row => row.value === null
        ? <li key={row.label} className="legend-gap"><span className="legend-label">{t(row.label)}</span><bdi className="legend-value">—</bdi></li>
        : <li key={row.label} data-tone={row.tone ?? 'brand'}><span className="legend-label">{t(row.label)}</span><bdi className="legend-value">{percentOnly ? `${share(row.value, ring.total)}%` : t('{count} ({percent}%)', { count: number(row.value), percent: share(row.value, ring.total) })}</bdi></li>)}</ul>
    </div>}
  </section>;
}
