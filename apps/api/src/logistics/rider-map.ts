import { Controller, Get, Header, Injectable, Module, Param, Req } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { text } from '../validation';
import { regionAdmin } from './controls';
import { requestOrigin } from '../request-context';

/**
 * The operations map (Phase 6): every online Rider of a region with a fresh position, for its administrators only.
 * Positions are rounded to about 11 m (4 decimals), like customer tracking, and only those taken within the vehicle
 * policy's freshness limit are shown. A Rider who is offline, without consent or with a stale position is not on it.
 * Each look is audited without the positions themselves; 240 looks an hour per person (a 30-second refresh).
 */
const perUser = new AttemptLimit('admin:rider-map', 240, 'Too many map refreshes; wait a little', 429, 3600);
const round = (value: unknown) => Math.round(Number(value) * 10_000) / 10_000;

@Injectable()
export class RiderMap {
  constructor(private readonly db: PrismaService) {}
  async read(user: Principal, rawRegionId: string) {
    const regionId = text(rawRegionId, 'regionId', 64);
    await regionAdmin(this.db, user, regionId);
    await perUser.hit(this.db, user.id);
    const [policies, riders] = await Promise.all([
      this.db.vehiclePolicy.findMany({ where: { regionId }, select: { vehicleType: true, locationMaxAgeSeconds: true } }),
      this.db.rider.findMany({ where: { regionId, online: true, status: 'ACTIVE', locationConsentAt: { not: null }, locationAt: { not: null }, latitude: { not: null }, longitude: { not: null }, user: { isActive: true } },
        select: { id: true, vehicleType: true, latitude: true, longitude: true, locationAt: true, user: { select: { displayName: true } }, dispatchRoute: { select: { isFrozen: true, _count: { select: { assignments: { where: { active: true } } } } } } } }),
    ]);
    const maxAge = new Map(policies.map(p => [p.vehicleType, p.locationMaxAgeSeconds]));
    const now = Date.now();
    const shown = riders.flatMap(r => {
      const age = Math.floor((now - r.locationAt!.valueOf()) / 1000), limit = maxAge.get(r.vehicleType);
      if (limit === undefined || age < 0 || age > limit) return [];
      return [{ riderId: r.id, name: r.user.displayName, vehicleType: r.vehicleType, lat: round(r.latitude), lng: round(r.longitude), ageSeconds: age, activeOrders: r.dispatchRoute?._count.assignments ?? 0, frozen: r.dispatchRoute?.isFrozen ?? false }];
    });
    await this.db.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'ADMIN_RIDER_MAP_VIEWED', entityKind: 'Region', entityId: regionId, detailJson: { riders: shown.length } } });
    return { regionId, checkedAt: new Date(), riders: shown, hiddenStaleOrNoConsent: riders.length - shown.length };
  }
}

@Controller('api/admin')
class RiderMapController {
  constructor(private readonly map: RiderMap) {}
  @Get('regions/:id/riders/map') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('id') id: string) { return this.map.read(r.principal, id); }
}

@Module({ controllers: [RiderMapController], providers: [RiderMap] })
export class RiderMapModule {}
