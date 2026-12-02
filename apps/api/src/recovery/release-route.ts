import type { Plan, RoadMatrix } from '../logistics/routing';

/** Pure projection of a frozen shared route without one cancelled master.
 * Sibling stops keep their exact facts and order; only road totals and arrival
 * estimates are recomputed. The first stop keeps its previous estimate because
 * no trusted current vehicle position is assumed here. */
export function releaseMasterFromRoute(plan: Plan, orderId: string, now: number, matrix: RoadMatrix | null): Plan {
  const stops = plan.stops.filter(stop => stop.orderId !== orderId);
  if (stops.length === plan.stops.length) throw new RangeError('Cancelled master is not on this route');
  if (stops.length > 1) {
    if (!matrix || matrix.provider !== plan.road.provider || matrix.profile !== plan.road.profile || matrix.isMock !== plan.road.isMock) throw new RangeError('Matching road matrix required');
    if ([matrix.meters, matrix.seconds].some(rows => rows.length !== stops.length || rows.some(row => row.length !== stops.length || row.some(n => !Number.isSafeInteger(n) || n < 0)))) throw new RangeError('Complete road matrix required');
  }
  let meters = 0, at = now;
  const arrivals: Record<string, number> = {};
  stops.forEach((stop, i) => {
    if (i === 0) at = Math.max(now, plan.arrivals[stop.key] ?? now);
    else { meters += matrix!.meters[i - 1][i]; at = Math.max(at + matrix!.seconds[i - 1][i] * 1000, stop.kind === 'PICKUP' ? stop.readyAt : 0); }
    arrivals[stop.key] = at;
  });
  return { stops, meters, seconds: Math.ceil((at - now) / 1000), arrivals, road: { provider: plan.road.provider, profile: plan.road.profile, isMock: plan.road.isMock, obtainedAt: matrix?.obtainedAt ?? now } };
}
