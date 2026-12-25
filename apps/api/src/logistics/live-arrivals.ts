import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit } from '../identity/identity';
import { Point, RoadRouting, Stop } from './routing';

const keepMs = 60_000, keepSize = 500;

/**
 * When a Rider reaches each stop still ahead, from where their phone is now (ETA-01, docs/production/TRACKING.md).
 *
 * One road request answers for every stop of the route, so all the customers on it share it: each reads their own stop.
 * It is kept for a minute per route version and ~100 m of movement, and each route has a request budget, so customers
 * who look often cannot multiply road requests. With the budget used up, the newest answer of the last minute stands.
 */
@Injectable()
export class LiveArrivals {
  private readonly budget = new AttemptLimit('track:eta-route', 6, 'ETA budget reached');
  private readonly kept = new Map<string, { route: string; expires: number; computedAt: number; arrivals: Promise<number[] | null> }>();
  constructor(private readonly db: PrismaService, private readonly routing: RoadRouting) {}

  /** The arrival at `stops[index]` along the order of [stops], or null when it is not known. `route` names one version of them. */
  async at(route: string, budget: string, vehicle: Parameters<RoadRouting['matrix']>[1], from: Point, stops: Stop[], index: number, now: number) {
    const key = `${route}:${from.lat.toFixed(3)}:${from.lng.toFixed(3)}`;
    for (const [k, entry] of this.kept) if (entry.expires <= now) this.kept.delete(k);
    let entry = this.kept.get(key);
    if (!entry && this.kept.size < keepSize && await this.budget.hit(this.db, budget).then(() => true, () => false)) {
      // Another customer of the route may have asked while the budget was counted.
      entry = this.kept.get(key);
      if (!entry) this.kept.set(key, entry = { route, expires: now + keepMs, computedAt: now, arrivals: this.read(vehicle, from, stops, now).catch(() => null) });
    }
    entry ??= [...this.kept.values()].filter(e => e.route === route).sort((a, b) => b.computedAt - a.computedAt)[0];
    const at = (await entry?.arrivals)?.[index];
    return entry && at !== undefined && at > now ? { arrivesAt: new Date(at).toISOString(), computedAt: new Date(entry.computedAt).toISOString() } : null;
  }

  private async read(vehicle: Parameters<RoadRouting['matrix']>[1], from: Point, stops: Stop[], now: number) {
    const points = [from, ...stops.map(s => ({ lat: s.lat, lng: s.lng }))], matrix = await this.routing.matrix(points, vehicle);
    let at = now;
    const arrivals = stops.map((stop, i) => {
      at += matrix.seconds[i][i + 1] * 1000;
      if (stop.kind === 'PICKUP' && Number.isSafeInteger(stop.readyAt) && stop.readyAt > at) at = stop.readyAt;
      return at;
    });
    return arrivals.every(Number.isSafeInteger) ? arrivals : null;
  }
}
