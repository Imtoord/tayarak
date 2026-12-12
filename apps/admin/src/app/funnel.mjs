// Pure helpers for the order funnel on the overview (roadmap F13.13, docs/production/METRICS.md "Order funnel").
import { parseDay } from './insights.mjs';
import { ApiError } from './web-session.mjs';

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
/** Labels and the exact definition text of METRICS.md (the test compares them). */
export const funnelInfo = {
  shopViewed: { label: 'فتحوا محل', definition: 'عدد العملاء اللي فتحوا صفحة محل في المنطقة، كل عميل مرة واحدة في اليوم.' },
  cartAdded: { label: 'حطوا منتج في السلة', definition: 'عدد العملاء اللي حطوا منتج في السلة من محل في المنطقة، كل عميل مرة واحدة في اليوم.' },
  checkoutOpened: { label: 'فتحوا الدفع', definition: 'عدد العملاء اللي فتحوا شاشة تأكيد الطلب وطلبوا سعر التوصيل، كل عميل مرة واحدة في اليوم.' },
  orderPlaced: { label: 'عملوا طلب', definition: 'عدد العملاء اللي عملوا طلب حقيقي من محل في اليوم ده، من غير المسودات.' },
  orderDelivered: { label: 'طلبهم اتسلم', definition: 'عدد العملاء اللي طلبهم الحقيقي من محل اتسلم في اليوم ده، محسوب بيوم التسليم.' },
};
export const funnelOrder = Object.keys(funnelInfo);
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const bps = value => value === null || Number.isSafeInteger(value) && value >= 0 ? value : bad();
const cap = value => value === null ? null : Math.min(value, 10000);
const period = row => { if (!row || parseDay(row.from) === null || parseDay(row.to) === null || !Number.isInteger(row.days)) bad(); return { from: row.from, to: row.to, days: row.days }; };
const steps = list => {
  if (!Array.isArray(list) || list.map(s => s?.step).join() !== funnelOrder.join()) bad();
  return list.map((s, i) => { const conversion = bps(s.conversionBps); if (i === 0 && conversion !== null) bad(); // B11: a step-to-step rate is never shown above 100% (older API answers included); a later step that counted
    // more customers than the one before it is flagged instead.
    const previous = i > 0 && list[i - 1] ? Number(list[i - 1].count) : null;
    return { step: s.step, count: count(s.count), conversionBps: conversion === null ? null : Math.min(conversion, 10000), aboveEarlier: s.aboveEarlier === true || (previous !== null && Number(s.count) > previous) }; });
};
export function parseFunnel(body) {
  if (!body || typeof body !== 'object' || body.unit !== 'customerDays' || !body.overallBps || !Array.isArray(body.series)) bad();
  const result = { period: period(body.period), previousPeriod: period(body.previousPeriod), steps: steps(body.steps), previousSteps: steps(body.previousSteps),
    overallBps: { current: cap(bps(body.overallBps.current)), previous: cap(bps(body.overallBps.previous)) },
    series: body.series.map(row => { if (!row || parseDay(row.date) === null) bad(); return { date: row.date, ...Object.fromEntries(funnelOrder.map(k => [k, count(row[k])])) }; }) };
  if (result.series.length !== result.period.days) bad();
  return result;
}
/** Basis points as a percentage with one decimal; "—" when there is nothing to divide by. */
export function formatBps(value) {
  if (value === null || value === undefined) return '—';
  const tenths = Math.round(value / 10);
  return `${Math.floor(tenths / 10)}${tenths % 10 ? `.${tenths % 10}` : ''}%`;
}
/** Bar widths in percent of the largest step, so the first bar is usually full and an empty funnel shows nothing. */
export function barWidths(list) {
  const max = Math.max(0, ...list.map(s => s.count));
  return list.map(s => max === 0 ? 0 : Math.round(s.count * 1000 / max) / 10);
}
