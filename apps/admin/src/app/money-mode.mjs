// 1.0.0 QA B12: the top bar says whether real cash orders are on, instead of always "Demo • no real money".

/**
 * The badge for the regions the account can see, from GET api/live/regions/:id/status answers. Real cash orders on in
 * at least one region (paused or not) wins; nothing known (no regions, every read failed) shows no claim at all.
 * @param {({ liveCashOnDelivery?: unknown, paused?: unknown } | null)[]} statuses
 * @returns {{ tone: 'live' | 'paused' | 'demo' | 'unknown', label: string | null, count: number }}
 */
export function moneyMode(statuses) {
  const known = statuses.filter(s => s && typeof s.liveCashOnDelivery === 'boolean');
  if (!known.length) return { tone: 'unknown', label: null, count: 0 };
  const live = known.filter(s => s.liveCashOnDelivery === true);
  if (!live.length) return { tone: 'demo', label: 'تجريبي • مفيش فلوس حقيقية', count: 0 };
  const running = live.filter(s => s.paused !== true).length;
  if (!running) return { tone: 'paused', label: 'الطلبات الحقيقية بالكاش متوقفة مؤقتًا', count: live.length };
  return { tone: 'live', label: 'طلبات حقيقية بالكاش شغالة في {count} منطقة', count: running };
}
