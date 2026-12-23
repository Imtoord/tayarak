// 1.0.0 QA B12: the top bar says whether real cash orders are on, instead of always "Demo • no real money".

/**
 * The status of every region, ten reads at a time; a read that failed is null. [go] stops it when nobody waits any more.
 * @template R, S
 * @param {R[]} regions
 * @param {(region: R) => Promise<S>} read
 * @param {() => boolean} go
 * @returns {Promise<(S | null)[]>}
 */
export async function readStatuses(regions, read, go = () => true) {
  const out = [];
  for (let from = 0; from < regions.length && go(); from += 10) out.push(...await Promise.all(regions.slice(from, from + 10).map(region => read(region).catch(() => null))));
  return out;
}

/**
 * The badge for the regions the account can see, from GET api/live/regions/:id/status answers. Real cash orders on in
 * at least one region (paused or not) wins; when nothing is on and a region did not answer, it makes no claim at all.
 * @param {({ liveCashOnDelivery?: unknown, paused?: unknown } | null)[]} statuses
 * @returns {{ tone: 'live' | 'paused' | 'demo' | 'unknown', label: string | null, count: number }}
 */
export function moneyMode(statuses) {
  const known = statuses.filter(s => s && typeof s.liveCashOnDelivery === 'boolean');
  if (!known.length) return { tone: 'unknown', label: null, count: 0 };
  const live = known.filter(s => s.liveCashOnDelivery === true);
  // «No real money» needs an answer from every region.
  if (!live.length && known.length < statuses.length) return { tone: 'unknown', label: null, count: 0 };
  if (!live.length) return { tone: 'demo', label: 'تجريبي • مفيش فلوس حقيقية', count: 0 };
  const running = live.filter(s => s.paused !== true).length;
  if (!running) return { tone: 'paused', label: 'الطلبات الحقيقية بالكاش متوقفة مؤقتًا', count: live.length };
  return { tone: 'live', label: 'طلبات حقيقية بالكاش شغالة في {count} منطقة', count: running };
}
