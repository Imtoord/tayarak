import { BadRequestException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { rating } from '../reviews/reviews';
import { object, text } from '../validation';

const maxDays = 92, defaultDays = 30, day = 86_400_000, staffRoles = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'];
const note = 'Informational only. Nothing here changes offers, dispatch, pay, status or access, and no Rider is ranked against another.';

/** Every figure, where it comes from and what is not recorded. Returned with each answer and written out in docs/production/RIDER_PERFORMANCE.md. */
export const definitions = [
  { key: 'completedDeliveries', source: 'AuditLog LIVE_ORDER_DELIVERED written by the Rider (the real cash-on-delivery handover)', boundary: 'the time that row was written, in the Cairo-day period', calculation: 'count of real orders (isSandbox=false) the Rider delivered' },
  { key: 'offers', source: 'DispatchOffer rows of real orders', boundary: 'DispatchOffer.createdAt (the time the offer was made); the response time is not recorded', calculation: 'received = every offer made; accepted, rejected, expired, revoked by final state; an offer still OFFERED past its expiry counts as expired because accepting it is no longer possible; open = still answerable. Revoked offers (another Rider accepted, Rider went offline, order frozen or cancelled) are the system\'s doing and stay out of the rate' },
  { key: 'acceptanceRateBps', source: 'the offer counts above', boundary: 'same as offers', calculation: 'accepted / (accepted + rejected + expired), in basis points, rounded to a whole number; null when there were no such offers' },
  { key: 'failedDeliveryRate', source: 'none', boundary: 'none', calculation: 'always null: the platform records no failed-delivery outcome, and a cancelled order is usually the customer\'s or the shop\'s doing, so it is not counted against the Rider' },
  { key: 'onTime', source: 'Order.deliveryBy (the delivery time shown to the customer when the order was placed) and the delivery time above', boundary: 'delivery time in the period', calculation: 'on time = delivered at or before deliveryBy; rate in basis points over delivered orders that have a deliveryBy; null when none has one' },
  { key: 'averageDeliverySeconds', source: 'AuditLog LIVE_GOODS_HANDED_OVER (latest shop handover of the order) and LIVE_ORDER_DELIVERED', boundary: 'delivery time in the period', calculation: 'mean of (delivered - last pickup) in seconds, over delivered orders that have a pickup time not after the delivery time; null when there is no such order' },
  { key: 'rating', source: 'Review rows of kind RIDER, status PUBLISHED, isSandbox=false', boundary: 'all time, not limited to the period', calculation: 'average of the stars, one decimal, and the count' }
] as const;

const dayText = (value: unknown, name: string) => {
  const raw = text(value, name, 10);
  const at = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : null;
  if (!at || Number.isNaN(at.valueOf()) || at.toISOString().slice(0, 10) !== raw) throw new BadRequestException(`Invalid ${name}`);
  return { raw, at };
};
const share = (part: number, whole: number) => Math.round((part * 10_000) / whole);

@Injectable()
export class RiderPerformance {
  constructor(private readonly db: PrismaService) {}

  private period(raw: unknown) {
    const input = object(raw, ['from', 'to']);
    if ((input.from === undefined) !== (input.to === undefined)) throw new BadRequestException('Give both from and to, or neither');
    let to = input.to === undefined ? null : dayText(input.to, 'to'), from = input.from === undefined ? null : dayText(input.from, 'from');
    if (!from || !to) {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
      to = dayText(today, 'to'); from = dayText(new Date(to.at.valueOf() - (defaultDays - 1) * day).toISOString().slice(0, 10), 'from');
    }
    const days = (to.at.valueOf() - from.at.valueOf()) / day + 1;
    if (days < 1) throw new BadRequestException('to must not be before from');
    if (days > maxDays) throw new BadRequestException(`The period is at most ${maxDays} days`);
    return { from: from.raw, to: to.raw, days };
  }

  async figures(riderId: string, raw: unknown) {
    const p = this.period(raw);
    const [bounds] = await this.db.$queryRaw<{ s: Date; e: Date }[]>`SELECT (${p.from}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS s, ((${p.to}::date + 1)::timestamp) AT TIME ZONE 'Africa/Cairo' AS e`;
    const { s, e } = bounds, now = new Date();
    const offerWhere: Prisma.DispatchOfferWhereInput = { riderId, createdAt: { gte: s, lt: e }, job: { order: { isSandbox: false } } };
    const [byState, lapsed, deliveries, stars] = await Promise.all([
      this.db.dispatchOffer.groupBy({ by: ['state'], where: offerWhere, _count: { _all: true } }),
      this.db.dispatchOffer.count({ where: { ...offerWhere, state: 'OFFERED', expiresAt: { lte: now } } }),
      this.db.$queryRaw<{ deliveryBy: Date | null; deliveredAt: Date; pickedUpAt: Date | null }[]>`
        SELECT o."deliveryBy", a."createdAt" AS "deliveredAt",
          (SELECT max(h."createdAt") FROM "VendorOrder" v JOIN "AuditLog" h ON h."entityKind"='VendorOrder' AND h."entityId"=v.id AND h.action='LIVE_GOODS_HANDED_OVER' WHERE v."orderId"=o.id) AS "pickedUpAt"
        FROM "AuditLog" a JOIN "Order" o ON o.id=a."entityId" JOIN "Rider" r ON r."userId"=a."actorId"
        WHERE a.action='LIVE_ORDER_DELIVERED' AND a."entityKind"='Order' AND r.id=${riderId} AND o."isSandbox"=false AND a."createdAt">=${s} AND a."createdAt"<${e}`,
      rating(this.db, 'RIDER', riderId)
    ]);
    const count = (state: string) => byState.find(row => row.state === state)?._count._all ?? 0;
    const accepted = count('ACCEPTED'), rejected = count('REJECTED'), revoked = count('REVOKED'), expired = count('EXPIRED') + lapsed, open = count('OFFERED') - lapsed;
    const answered = accepted + rejected + expired;
    const dated = deliveries.filter(d => d.deliveryBy), onTime = dated.filter(d => d.deliveredAt.getTime() <= d.deliveryBy!.getTime()).length;
    const timed = deliveries.filter(d => d.pickedUpAt && d.pickedUpAt.getTime() <= d.deliveredAt.getTime());
    const seconds = timed.reduce((sum, d) => sum + (d.deliveredAt.getTime() - d.pickedUpAt!.getTime()) / 1000, 0);
    return {
      period: { from: p.from, to: p.to, days: p.days, timeZone: 'Africa/Cairo', startsAt: s.toISOString(), endsBefore: e.toISOString() },
      informationalOnly: true, note,
      completedDeliveries: deliveries.length,
      offers: { received: accepted + rejected + expired + revoked + open, accepted, rejected, expired, revoked, open, acceptanceRateBps: answered ? share(accepted, answered) : null, acceptanceRateReason: answered ? null : 'No offer was accepted, rejected or expired in this period' },
      failedDeliveryRate: { value: null, reason: 'The platform does not record a failed delivery, so no rate is given' },
      onTime: { eligible: dated.length, onTime: dated.length ? onTime : null, rateBps: dated.length ? share(onTime, dated.length) : null, reason: dated.length ? null : 'No delivered order in this period had a committed delivery time' },
      deliveryDuration: { samples: timed.length, averageSeconds: timed.length ? Math.round(seconds / timed.length) : null, reason: timed.length ? null : 'No delivered order in this period has both a pickup time and a delivery time' },
      rating: { average: stars.average, count: stars.count, scope: 'ALL_TIME' as const },
      definitions
    };
  }

  async own(user: Principal, query: unknown) {
    if (user.role !== 'RIDER') throw new ForbiddenException();
    const rider = await this.db.rider.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (!rider) throw new NotFoundException();
    return this.figures(rider.id, query);
  }

  async forStaff(user: Principal, rawRegion: string, rawRider: string, query: unknown) {
    if (!staffRoles.includes(user.role)) throw new ForbiddenException();
    const regionId = text(rawRegion, 'regionId', 64), riderId = text(rawRider, 'riderId', 64);
    if (!await this.db.region.findFirst({ where: { id: regionId, ...(user.role === 'SUPER_ADMIN' ? {} : { members: { some: { userId: user.id } } }) }, select: { id: true } })) throw new NotFoundException();
    if (!await this.db.rider.findFirst({ where: { id: riderId, regionId }, select: { id: true } })) throw new NotFoundException();
    return this.figures(riderId, query);
  }
}

@Controller('api')
class RiderPerformanceController {
  constructor(private readonly performance: RiderPerformance) {}
  @Get('rider/performance') @Header('Cache-Control', 'no-store') own(@Req() r: AuthRequest, @Query() q: unknown) { return this.performance.own(r.principal, q); }
  @Get('admin/regions/:id/riders/:riderId/performance') @Header('Cache-Control', 'no-store') staff(@Req() r: AuthRequest, @Param('id') id: string, @Param('riderId') riderId: string, @Query() q: unknown) { return this.performance.forStaff(r.principal, id, riderId, q); }
}

@Module({ controllers: [RiderPerformanceController], providers: [RiderPerformance] })
export class RiderPerformanceModule {}
