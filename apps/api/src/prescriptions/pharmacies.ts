import { Controller, Get, Header, Injectable, Module, Req } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { customer } from '../commerce/access';
import { hoursInclude, openState } from '../commerce/hours';

/**
 * The pharmacies a customer can actually use. They are kept out of the shop catalogue on purpose (Tayarak does not
 * sell medicines), so they need their own short list: which pharmacy serves this area, and whether it is open now.
 * The goods arrive through the pharmacy's invoice code, never through a catalogue.
 */
@Injectable()
export class Pharmacies {
  constructor(private readonly db: PrismaService) {}

  async list(user: Principal) {
    customer(user);
    const cart = await this.db.cart.findUnique({ where: { customerId: user.id }, select: { regionId: true } });
    const order = cart ? null : await this.db.order.findFirst({ where: { customerId: user.id }, orderBy: { createdAt: 'desc' }, select: { regionId: true } });
    const regionId = cart?.regionId ?? order?.regionId ?? null;
    if (!regionId) return { regionId: null, pharmacies: [] };
    const branches = await this.db.vendorBranch.findMany({
      where: { regionId, isActive: true, vendor: { isActive: true, category: 'PHARMACY' } },
      orderBy: [{ label: 'asc' }],
      take: 50,
      select: { id: true, vendorId: true, label: true, addressText: true, latitude: true, longitude: true, readyInSeconds: true, isActive: true, ...hoursInclude, vendor: { select: { name: true, isActive: true } } },
    });
    return {
      regionId,
      pharmacies: branches.map(branch => {
        const state = openState(branch);
        return { branchId: branch.id, vendorId: branch.vendorId, name: branch.vendor.name, label: branch.label, addressText: branch.addressText, latitude: Number(branch.latitude), longitude: Number(branch.longitude), openNow: state.open, nextOpensAt: state.nextOpensAt, readyInSeconds: branch.readyInSeconds };
      }),
    };
  }
}

@Controller('api/pharmacies')
export class PharmaciesController {
  constructor(private readonly pharmacies: Pharmacies) {}
  @Get() @Header('Cache-Control', 'no-store') list(@Req() r: { principal: Principal }) { return this.pharmacies.list(r.principal); }
}

@Module({ providers: [Pharmacies], controllers: [PharmaciesController] })
export class PharmaciesModule {}
