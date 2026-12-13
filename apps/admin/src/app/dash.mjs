/**
 * The numbers and shapes behind the two dashboards (the shop's and the platform's): a period filled day by day, the
 * scale of a chart, the arcs of a donut and how a figure moved against the period before it.
 *
 * No DOM, no network, no text: the screens pass Arabic through `t`, so this file is safe to unit test.
 */
const day = 86_400_000;
const iso = time => new Date(time).toISOString().slice(0, 10);

/** A Cairo calendar date moved by `offset` days (the API takes YYYY-MM-DD). */
export function shiftDay(date, offset) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new RangeError('day');
  return iso(Date.parse(`${date}T00:00:00Z`) + offset * day);
}

/**
 * One value for every day from `from` to `to`: a day nothing sold is a zero on the line, not a missing day, because
 * the sales report only returns the days that had sales.
 */
export function seriesDays(rows, from, to, pick = () => 0) {
  const byDay = new Map(rows.map(row => [row.day, row]));
  const points = [];
  for (let time = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); time <= end; time += day) {
    const key = iso(time), row = byDay.get(key);
    points.push({ day: key, value: row ? Number(pick(row)) || 0 : 0 });
  }
  return points;
}

/** The weekday of a YYYY-MM-DD day, in the reader's language: the days along the bottom of the period's chart. */
export function weekdayName(date, locale = 'ar') {
  const time = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(time)) return '';
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'ar-EG', { timeZone: 'UTC', weekday: 'long' }).format(new Date(time));
}

/** 1240 → "1.2K", 128540 → "129K": the axis and the figure cards stay short. */
export function compact(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  const abs = Math.abs(number), sign = number < 0 ? '-' : '';
  // Below ten a tick keeps a decimal, so a chart whose top is 1 does not read 0, 0, 0, 0, 0 along its side.
  if (abs < 10) return `${sign}${Number(abs.toFixed(1))}`;
  if (abs < 1000) return `${sign}${Math.round(abs)}`;
  if (abs < 1_000_000) { const scaled = abs / 1000; return `${sign}${scaled >= 100 ? Math.round(scaled) : Number(scaled.toFixed(1))}K`; }
  const millions = abs / 1_000_000;
  return `${sign}${millions >= 100 ? Math.round(millions) : Number(millions.toFixed(1))}M`;
}

/** The top of a chart: 1, 2, 2.5 or 5 times a power of ten, never below the biggest value. */
export function niceMax(value) {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value)), scaled = value / power;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10;
  return step * power;
}

/** The axis ticks of a chart, from zero to its top. */
export function axisTicks(max, count = 4) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError('count');
  return Array.from({ length: count + 1 }, (_, index) => (max * index) / count);
}

/**
 * A line and its area, in the coordinate space of an SVG viewBox: `values` oldest first, `x` labels beside the points.
 * The biggest point is returned too, so the screen can mark it the way the design does.
 */
export function areaPath(values, { width = 720, height = 240, top = 20, bottom = 32, left = 46, right = 18, tickCount = 4 } = {}) {
  if (!Array.isArray(values) || !values.length) return null;
  const numbers = values.map(value => Math.max(0, Number(value) || 0));
  const max = niceMax(Math.max(...numbers));
  const innerWidth = Math.max(1, width - left - right), innerHeight = Math.max(1, height - top - bottom);
  const x = index => left + (numbers.length === 1 ? innerWidth / 2 : (innerWidth * index) / (numbers.length - 1));
  const y = value => top + innerHeight - (innerHeight * value) / max;
  const points = numbers.map((value, index) => ({ x: x(index), y: y(value), value }));
  const line = points.map((point, index) => `${index ? 'L' : 'M'}${round(point.x)} ${round(point.y)}`).join(' ');
  const curve = smoothPath(points);
  const baseline = round(top + innerHeight);
  const area = `${line} L${round(points[points.length - 1].x)} ${baseline} L${round(points[0].x)} ${baseline} Z`;
  const peak = points.reduce((best, point) => (point.value > best.value ? point : best), points[0]);
  return { width, height, max, baseline, points, line, curve, area, peak, ticks: axisTicks(max, tickCount).map(value => ({ value, y: y(value) })) };
}

const round = value => Math.round(value * 100) / 100;

/**
 * A curve through the points, the way the sheets draw the line: each segment bends towards its neighbours instead of
 * cornering at every day. Control points are a sixth of the way to the next point either side, which keeps a straight
 * run straight and never overshoots a flat stretch.
 */
export function smoothPath(points) {
  if (!points.length) return '';
  if (points.length === 1) return `M${round(points[0].x)} ${round(points[0].y)}`;
  let path = `M${round(points[0].x)} ${round(points[0].y)}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const before = points[index - 1] ?? points[index], from = points[index];
    const to = points[index + 1], after = points[index + 2] ?? points[index + 1];
    const c1x = from.x + (to.x - before.x) / 6, c1y = from.y + (to.y - before.y) / 6;
    const c2x = to.x - (after.x - from.x) / 6, c2y = to.y - (after.y - from.y) / 6;
    path += ` C${round(c1x)} ${round(c1y)} ${round(c2x)} ${round(c2y)} ${round(to.x)} ${round(to.y)}`;
  }
  return path;
}

/** One ring slice as an SVG path, from `start` to `end` degrees clockwise from twelve o'clock. */
export function arcPath(cx, cy, outer, inner, start, end) {
  const point = (radius, degrees) => { const angle = ((degrees - 90) * Math.PI) / 180; return `${round(cx + radius * Math.cos(angle))} ${round(cy + radius * Math.sin(angle))}`; };
  const large = end - start > 180 ? 1 : 0;
  return `M${point(outer, start)} A${outer} ${outer} 0 ${large} 1 ${point(outer, end)} L${point(inner, end)} A${inner} ${inner} 0 ${large} 0 ${point(inner, start)} Z`;
}

/** The slices of a donut, in order, each with its share of the whole. Zero slices are left out; an empty ring is null. */
export function donutArcs(values, { size = 200, thickness = 30, gap = 1.2 } = {}) {
  const rows = values.map(value => Math.max(0, Number(value) || 0));
  const sum = rows.reduce((total, value) => total + value, 0);
  if (!sum) return { size, thickness, total: 0, slices: [] };
  const radius = size / 2, inner = radius - thickness, cx = radius, cy = radius;
  const usable = rows.filter(value => value > 0).length;
  const gapSize = usable > 1 ? Math.min(gap, 360 / usable / 4) : 0;
  let cursor = 0;
  const slices = rows.flatMap((value, index) => {
    if (value <= 0) return [];
    const sweep = (value / sum) * 360, start = cursor + gapSize / 2, end = cursor + sweep - gapSize / 2;
    cursor += sweep;
    return [{ index, value, percent: (value / sum) * 100, start, end, d: arcPath(cx, cy, radius, inner, start, Math.max(start + 0.01, end)) }];
  });
  return { size, thickness, total: sum, slices };
}

/** A share of a whole as a percentage with one decimal, or null when there is nothing to divide. */
export function share(part, whole) {
  const [a, b] = [Number(part), Number(whole)];
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= 0) return null;
  return Math.round((a / b) * 1000) / 10;
}

/** How a figure moved against the period before it: up, down, flat, or nothing to compare. */
export function delta(current, previous) {
  const [a, b] = [Number(current), Number(previous)];
  if (current === null || previous === null || !Number.isFinite(a) || !Number.isFinite(b)) return { kind: 'none', pct: null };
  if (b === 0) return a === 0 ? { kind: 'flat', pct: 0 } : { kind: 'new', pct: null };
  const pct = Math.round(((a - b) / b) * 1000) / 10;
  return { kind: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat', pct };
}

/** The order-status ring: the slices that are above zero, biggest first, and the total they add up to. */
export function statusRing(rows) {
  const kept = rows.filter(row => Number(row.value) > 0).sort((a, b) => Number(b.value) - Number(a.value));
  return { rows: kept, total: kept.reduce((sum, row) => sum + Number(row.value), 0) };
}

/** The average value of an order in piasters, or null when nothing was ordered. */
export function averageOrder(goodsPiasters, orders) {
  const [goods, count] = [Number(goodsPiasters), Number(orders)];
  if (!Number.isSafeInteger(goods) || !Number.isSafeInteger(count) || count <= 0) return null;
  return Math.round(goods / count);
}
