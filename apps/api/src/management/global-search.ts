import { BadRequestException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { latinDigits, object, text } from '../validation';
import { requestOrigin } from '../request-context';

/**
 * One search box for administrators (Phase 6, ADMIN-02), inside one region they belong to:
 * - a 6-character order number, or a full phone (the customer's orders and the account);
 * - otherwise names: accounts and shops whose name contains the words.
 * At most 10 of each. Every search is audited (it can reveal who has an account), and limited to 60 a minute.
 */
const perUser = new AttemptLimit('admin-search', 60, 'Too many searches; wait a minute');
const code = (id: string) => id.slice(-6).toUpperCase();

@Injectable()
export class GlobalSearch {
  constructor(private readonly db: PrismaService) {}
  async find(user: Principal, query: unknown) {
    if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException();
    const input = object(query ?? {}, ['regionId', 'q']), regionId = text(input.regionId, 'regionId', 64), q = text(input.q, 'q', 60).trim();
    if (q.length < 2) throw new BadRequestException('Type two letters or more');
    if (!await this.db.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new ForbiddenException();
    if (user.role !== 'SUPER_ADMIN' && !await this.db.regionMembership.findFirst({ where: { userId: user.id, regionId } })) throw new NotFoundException();
    await perUser.hit(this.db, user.id);
    const compact = latinDigits(q).replace(/[\s#-]/g, '');
    const phone = /^\+?\d{10,15}$/.test(compact) ? (compact.startsWith('+') ? compact : compact.startsWith('0') ? `+2${compact}` : `+${compact}`) : null;
    let orderWhere: Prisma.OrderWhereInput | null = null;
    if (phone) orderWhere = { customer: { phone } };
    else if (/^[A-Za-z0-9]{6}$/.test(compact)) orderWhere = { id: { in: (await this.db.$queryRaw<{ id: string }[]>`SELECT id FROM "Order" WHERE upper(right(id, 6)) = ${compact.toUpperCase()} AND "regionId" = ${regionId} LIMIT 10`).map(r => r.id) } };
    const inRegion: Prisma.UserWhereInput = { OR: [{ regions: { some: { regionId } } }, { rider: { regionId } }, { branches: { some: { branch: { regionId } } } }, { role: 'CUSTOMER', orders: { some: { regionId } } }] };
    const [orders, accounts, shops] = await Promise.all([
      orderWhere ? this.db.order.findMany({ where: { AND: [{ regionId, status: { not: 'DRAFT' } }, orderWhere] }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, kind: true, ride: { select: { orderId: true } }, status: true, isSandbox: true, createdAt: true, customer: { select: { displayName: true } } } }) : [],
      this.db.user.findMany({ where: { AND: [inRegion, phone ? { phone } : { displayName: { contains: q, mode: 'insensitive' } }] }, orderBy: { displayName: 'asc' }, take: 10, select: { id: true, displayName: true, role: true, isActive: true } }),
      phone ? [] : this.db.vendorBranch.findMany({ where: { regionId, OR: [{ label: { contains: q, mode: 'insensitive' } }, { vendor: { name: { contains: q, mode: 'insensitive' } } }] }, orderBy: { label: 'asc' }, take: 10, select: { id: true, label: true, isActive: true, vendor: { select: { id: true, name: true, category: true } } } }),
    ]);
    await this.db.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'ADMIN_GLOBAL_SEARCH', entityKind: 'Region', entityId: regionId, detailJson: { kind: phone ? 'PHONE' : orderWhere ? 'ORDER_CODE' : 'NAME', results: orders.length + accounts.length + shops.length } } });
    return {
      // Each kind opens on its own page: a shop order, a parcel or a personal ride.
      orders: orders.map(o => ({ id: o.id, code: code(o.id), kind: o.ride ? 'RIDE' : o.kind, status: o.status, isSandbox: o.isSandbox, createdAt: o.createdAt, customerName: o.customer.displayName })),
      accounts, shops: shops.map(s => ({ id: s.id, label: s.label, isActive: s.isActive, vendorId: s.vendor.id, vendorName: s.vendor.name, category: s.vendor.category })),
    };
  }
}

@Controller('api/admin')
class GlobalSearchController {
  constructor(private readonly search: GlobalSearch) {}
  @Get('search') @Header('Cache-Control', 'no-store') find(@Req() r: AuthRequest, @Query() q: unknown) { return this.search.find(r.principal, q); }
}

@Module({ controllers: [GlobalSearchController], providers: [GlobalSearch] })
export class GlobalSearchModule {}
