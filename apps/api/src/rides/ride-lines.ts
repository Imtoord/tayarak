import { Injectable } from '@nestjs/common';
import { VehicleType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, Principal } from '../identity/identity';
import { DirectionsRouting } from '../logistics/directions';
import { Point } from '../logistics/routing';

/** Five decimals are about a metre, and a point twice in a row says nothing. */
const drawn = (line: [number, number][]) => line.map(([lng, lat]) => [Number(lng.toFixed(5)), Number(lat.toFixed(5))]).filter((at, i, all) => !i || at[0] !== all[i - 1][0] || at[1] !== all[i - 1][1]);

/** The road between two places as a line for a customer's map. No price, time or step of a ride depends on it. */
@Injectable()
export class RideLines {
  /** The budgets of the Rider's map (logistics/route-views.ts): a provider that charges for a line draws six a minute for one person. */
  private readonly paid = new AttemptLimit('route:geometry', 6, 'Geometry refresh budget reached; retry later');
  private readonly own = new AttemptLimit('route:geometry', 40, 'Geometry refresh budget reached; retry later');
  constructor(private readonly db: PrismaService, private readonly directions: DirectionsRouting) {}

  /** Null when the budget is spent or the road service gives none. [road] names the graph that priced the trip. */
  async between(user: Principal, points: Point[], kind: VehicleType, road: { profile: string; isMock: boolean }): Promise<number[][] | null> {
    try {
      await (process.env.ROUTES_PROVIDER === 'osrm' ? this.own : this.paid).hit(this.db, user.id);
      return drawn((await this.directions.directions(points, kind, road.profile, road.isMock)).coordinates);
    } catch { return null; }
  }
}
