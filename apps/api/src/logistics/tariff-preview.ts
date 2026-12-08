import { BadRequestException, Body, Controller, Header, Injectable, Module, Param, Post, Req } from '@nestjs/common';
import { VehicleType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { integer, object, text } from '../validation';
import { regionAdmin } from './controls';
import { tariffPrice, TariffNumbers } from './tariff-math';

/**
 * Before saving a new tariff version (Phase 6, ADMIN-01): what the recent orders of this region and vehicle would have
 * cost the customer, and earned the platform, under it, next to what they did cost. Read-only. Uses each order's
 * recorded road meters and number of shops; real and test orders are counted apart; at most 5000 orders.
 */
const vehicles: VehicleType[] = ['BICYCLE', 'MOTORCYCLE', 'TUKTUK', 'CAR'];

@Injectable()
export class TariffPreview {
  constructor(private readonly db: PrismaService) {}
  async preview(user: Principal, rawRegionId: string, rawVehicle: string, body: unknown) {
    const regionId = text(rawRegionId, 'regionId', 64), vehicle = rawVehicle as VehicleType;
    if (!vehicles.includes(vehicle)) throw new BadRequestException('Invalid vehicle');
    await regionAdmin(this.db, user, regionId);
    const input = object(body, ['basePiasters', 'perStartedKmPiasters', 'extraPickupPiasters', 'minPiasters', 'commissionBps', 'days']);
    const tariff: TariffNumbers = { basePiasters: integer(input.basePiasters, 'basePiasters'), perStartedKmPiasters: integer(input.perStartedKmPiasters, 'perStartedKmPiasters'), extraPickupPiasters: integer(input.extraPickupPiasters, 'extraPickupPiasters'), minPiasters: integer(input.minPiasters, 'minPiasters'), commissionBps: integer(input.commissionBps, 'commissionBps') };
    if (tariff.commissionBps > 10_000) throw new BadRequestException('commissionBps must be at most 10000');
    const days = input.days === undefined ? 30 : integer(input.days, 'days', 1);
    if (days > 90) throw new BadRequestException('days must be 1 to 90');
    const orders = await this.db.order.findMany({ where: { regionId, chosenVehicleType: vehicle, routeMeters: { not: null }, quoteId: { not: null }, status: { not: 'DRAFT' }, createdAt: { gte: new Date(Date.now() - days * 86_400_000) } },
      orderBy: { createdAt: 'desc' }, take: 5000, select: { isSandbox: true, routeMeters: true, deliveryFeePiasters: true, commissionPiasters: true, _count: { select: { vendorOrders: true } } } });
    const sum = (rows: typeof orders) => {
      let fee = 0, commission = 0, newFee = 0, newCommission = 0, higher = 0, lower = 0;
      for (const o of rows) {
        const next = tariffPrice(tariff, o.routeMeters!, Math.max(1, o._count.vendorOrders));
        fee += o.deliveryFeePiasters; commission += o.commissionPiasters; newFee += next.fee; newCommission += next.commission;
        if (next.fee > o.deliveryFeePiasters) higher++; else if (next.fee < o.deliveryFeePiasters) lower++;
      }
      return { orders: rows.length, feesPiasters: fee, newFeesPiasters: newFee, commissionPiasters: commission, newCommissionPiasters: newCommission, ordersCostingMore: higher, ordersCostingLess: lower };
    };
    // A fixed example next to the history: 3 km, one shop and three shops.
    const examples = [[3000, 1], [3000, 3], [8000, 1]].map(([meters, shops]) => ({ meters, shops, ...tariffPrice(tariff, meters, shops) }));
    return { regionId, vehicle, days, live: sum(orders.filter(o => !o.isSandbox)), test: sum(orders.filter(o => o.isSandbox)), truncated: orders.length === 5000, examples };
  }
}

@Controller('api/admin')
class TariffPreviewController {
  constructor(private readonly tariffs: TariffPreview) {}
  @Post('regions/:id/vehicles/:vehicle/tariffs/preview') @Header('Cache-Control', 'no-store') preview(@Req() r: AuthRequest, @Param('id') id: string, @Param('vehicle') v: string, @Body() b: unknown) { return this.tariffs.preview(r.principal, id, v, b); }
}

@Module({ controllers: [TariffPreviewController], providers: [TariffPreview] })
export class TariffPreviewModule {}
