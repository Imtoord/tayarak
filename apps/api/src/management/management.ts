import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Prisma, UserRole, VendorCategory } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, isAdmin, Principal } from '../identity/identity';
import { coordinate, integer, object, text } from '../validation';
import { Mutations } from './mutations';
import { branchScope, masterOrderScope } from '../commerce/access';
import { billedView, cancelling, canRequestCancellation } from '../commerce/substitution-rules';
import { customerMayCancelPickup, pickupView } from '../commerce/pickup';
import { OrderDiscoveryController, OrderDiscoveryService } from './order-discovery';
import { BranchHoursController, BranchHoursService } from './branch-hours';
import { AuditExplorerController, AuditExplorerService } from './audit-explorer';
import { MetricsController, MetricsService } from './metrics';
import { OverviewController, OverviewService } from './overview';
import { InboxController, InboxService } from './inbox';
import { hoursSelect, withOpen } from '../commerce/hours';
import { insideRegion } from '../commerce/service-area';
import { cuisineList } from '../commerce/cuisines';
import { kindSelect, liveKind } from '../commerce/shop-kinds';
import { RegionBoundaryController, RegionBoundaryService } from './region-boundary';
import { requestOrigin } from '../request-context';
import { shopImageRows, shopImageState } from '../media/shop-images';

type Place = { latitude: number; longitude: number };
/** The audit log keeps both places, so a wrong move can be put back. */
const moved = (from: { latitude: Prisma.Decimal; longitude: Prisma.Decimal }, to: Place) => ({ from: [Number(from.latitude), Number(from.longitude)], to: [to.latitude, to.longitude] });
const branchSelect = { id: true, vendorId: true, regionId: true, label: true, addressText: true, latitude: true, longitude: true, isActive: true, closedByStaff: true, readyInSeconds: true } as const;
type Db = Prisma.TransactionClient;

@Injectable()
export class ManagementService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  private admin(user: Principal): void { if (!isAdmin(user)) throw new ForbiddenException(); }
  private async region(user: Principal, regionId: string, db: Db = this.db): Promise<void> {
    this.admin(user);
    const found = await db.region.findFirst({ where: { id: regionId, ...(user.role === UserRole.SUPER_ADMIN ? {} : { members: { some: { userId: user.id } } }) } });
    if (!found) throw new NotFoundException();
  }
  /** Once a region has a boundary, a branch can only be placed inside it. */
  private async withinBoundary(db: Db, branch: { regionId: string; latitude: number; longitude: number }) {
    if (!await insideRegion(db, branch.regionId, branch.latitude, branch.longitude)) throw new ConflictException('Branch location is outside the region boundary');
  }
  private branchWhere(user: Principal): Prisma.VendorBranchWhereInput {
    return branchScope(user);
  }
  /** Every region of this person, because screens choose from this list: one left out could not be opened or chosen anywhere. */
  async regions(user: Principal) {
    if (user.role === UserRole.CUSTOMER) {
      // The middle of the region's boundary box, so the address map opens over the customer's own town.
      const rows = await this.db.region.findMany({ where: { isActive: true }, select: { id: true, name: true, slug: true, boundaryMinLat: true, boundaryMinLng: true, boundaryMaxLat: true, boundaryMaxLng: true }, take: 1000, orderBy: { id: 'asc' } });
      return rows.map(({ boundaryMinLat: s, boundaryMinLng: w, boundaryMaxLat: n, boundaryMaxLng: e, ...region }) => ({
        ...region, center: s === null || w === null || n === null || e === null ? null : { lat: Math.round((s + n) * 5e5) / 1e6, lng: Math.round((w + e) * 5e5) / 1e6 },
      }));
    }
    const where: Prisma.RegionWhereInput = user.role === UserRole.SUPER_ADMIN ? {} : user.role === UserRole.MERCHANT ? { branches: { some: { members: { some: { userId: user.id } } } } } : { members: { some: { userId: user.id } } };
    return this.db.region.findMany({ where, select: { id: true, name: true, slug: true, isActive: true }, take: 1000, orderBy: { id: 'asc' } });
  }
  async createRegion(user: Principal, key: unknown, body: unknown) {
    if (user.role !== UserRole.SUPER_ADMIN) throw new ForbiddenException();
    const input = object(body, ['name', 'slug', 'reason']);
    const data = { name: text(input.name, 'name'), slug: text(input.slug, 'slug', 80) };
    const reason = text(input.reason, 'reason', 500);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.slug)) throw new BadRequestException('Invalid slug');
    return this.mutations.run(user, key, 'region:create', body, async tx => {
      const region = await tx.region.create({ data });
      await this.audit(tx, user, 'REGION_CREATED', 'Region', region.id, reason);
      return region;
    });
  }
  /** Each branch says whether its hours and closures leave it open now and when it opens next, besides its own switch (`isActive`). */
  async vendors(user: Principal, regionId?: string, cursor?: string) {
    const scope = this.branchWhere(user);
    const rows = await this.db.vendor.findMany({
      where: { branches: { some: { AND: [scope, regionId ? { regionId } : {}] } }, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, name: true, category: true, kind: { select: kindSelect }, cuisines: true, isActive: true, branches: { where: { AND: [scope, regionId ? { regionId } : {}] }, select: { ...branchSelect, ...hoursSelect } }, images: shopImageRows },
      take: 50, orderBy: { id: 'asc' },
    });
    return rows.map(({ images, branches, ...vendor }) => ({ ...vendor, branches: branches.map(branch => withOpen(branch)), pictures: shopImageState(images) }));
  }
  async createVendor(user: Principal, key: unknown, body: unknown) {
    this.admin(user);
    const input = object(body, ['name', 'category', 'kindId', 'branch', 'reason']);
    const name = text(input.name, 'name');
    if (!Object.values(VendorCategory).includes(input.category as VendorCategory)) throw new BadRequestException('Invalid vendor category');
    // A kind the staff added (docs/production/SHOP_KINDS.md) goes with the category OTHER only.
    const kindId = input.kindId === undefined ? undefined : text(input.kindId, 'kindId', 64);
    if (kindId && input.category !== 'OTHER') throw new BadRequestException('Invalid vendor category');
    const branch = this.parseBranch(input.branch);
    const reason = text(input.reason, 'reason', 500);
    await this.region(user, branch.regionId);
    return this.mutations.run(user, key, 'vendor:create', body, async tx => {
      await this.region(user, branch.regionId, tx); await this.withinBoundary(tx, branch);
      if (kindId) await liveKind(tx, kindId);
      const vendor = await tx.vendor.create({ data: { name, category: input.category as VendorCategory, kindId, branches: { create: branch } }, include: { branches: { select: branchSelect } } });
      await this.audit(tx, user, 'VENDOR_CREATED', 'Vendor', vendor.id, reason);
      return vendor;
    });
  }
  /**
   * «أنواع الأكل»: staff for any shop they manage, or the shop's own merchant. The list replaces the old one; the
   * request carries the list it last saw, so two people editing at once cannot silently undo each other.
   */
  async setCuisines(user: Principal, vendorId: string, key: unknown, body: unknown) {
    if (!isAdmin(user) && user.role !== UserRole.MERCHANT) throw new ForbiddenException();
    const input = object(body, ['cuisines', 'expectedCuisines', 'reason']);
    const cuisines = cuisineList(input.cuisines), expected = cuisineList(input.expectedCuisines);
    const reason = input.reason === undefined ? 'Cuisines' : text(input.reason, 'reason', 500);
    const where = { id: vendorId, ...(user.role === UserRole.SUPER_ADMIN ? {} : { branches: { some: this.branchWhere(user) } }) };
    if (!await this.db.vendor.findFirst({ where, select: { id: true } })) throw new NotFoundException();
    return this.mutations.run(user, key, `vendor:${vendorId}:cuisines`, body, async tx => {
      const [row] = await tx.$queryRaw<{ cuisines: string[] }[]>`SELECT cuisines FROM "Vendor" WHERE id=${vendorId} FOR UPDATE`;
      if (!row || !await tx.vendor.findFirst({ where, select: { id: true } })) throw new NotFoundException();
      if (row.cuisines.join() !== expected.join()) throw new ConflictException('The cuisines changed; refresh');
      const vendor = await tx.vendor.update({ where: { id: vendorId }, data: { cuisines }, select: { id: true, cuisines: true } });
      await this.audit(tx, user, 'VENDOR_CUISINES_SET', 'Vendor', vendorId, reason);
      return vendor;
    });
  }
  private preparation(value: unknown) { const seconds = integer(value, 'readyInSeconds'); if (seconds > 86400) throw new BadRequestException('Invalid readyInSeconds'); return seconds; }
  private place(input: Record<string, unknown>) { return { latitude: coordinate(input.latitude, 'latitude', 90), longitude: coordinate(input.longitude, 'longitude', 180) }; }
  private parseBranch(body: unknown) {
    const input = object(body, ['regionId', 'label', 'addressText', 'latitude', 'longitude', 'readyInSeconds']);
    // Without a preparation time no customer can get a delivery price from this branch.
    return { ...(input.readyInSeconds === undefined ? {} : { readyInSeconds: this.preparation(input.readyInSeconds) }), regionId: text(input.regionId, 'regionId', 64), label: text(input.label, 'label'), addressText: text(input.addressText, 'addressText', 500), ...this.place(input) };
  }
  async addBranch(user: Principal, vendorId: string, key: unknown, body: unknown) {
    this.admin(user);
    const input = object(body, ['branch', 'reason']);
    const data = this.parseBranch(input.branch);
    const reason = text(input.reason, 'reason', 500);
    await this.region(user, data.regionId);
    // A region admin cannot attach a branch to a vendor they cannot already manage.
    const reachable = async (db: Db) => { if (!await db.vendor.findFirst({ where: { id: vendorId, ...(user.role === UserRole.SUPER_ADMIN ? {} : { branches: { some: this.branchWhere(user) } }) } })) throw new NotFoundException(); };
    await reachable(this.db);
    return this.mutations.run(user, key, `vendor:${vendorId}:branch:create`, body, async tx => {
      await this.region(user, data.regionId, tx); await reachable(tx); await this.withinBoundary(tx, data);
      const branch = await tx.vendorBranch.create({ data: { ...data, vendorId }, select: branchSelect });
      await this.audit(tx, user, 'BRANCH_CREATED', 'VendorBranch', branch.id, reason);
      return branch;
    });
  }
  async branch(user: Principal, id: string) {
    const branch = await this.db.vendorBranch.findFirst({ where: { AND: [{ id }, this.branchWhere(user)] }, select: branchSelect });
    if (!branch) throw new NotFoundException();
    return branch;
  }
  async updateBranch(user: Principal, id: string, key: unknown, body: unknown) {
    this.admin(user);
    const input = object(body, ['label', 'addressText', 'latitude', 'longitude', 'isActive', 'reason', 'readyInSeconds']);
    const data: Prisma.VendorBranchUpdateInput = {}, place = input.latitude === undefined && input.longitude === undefined ? null : this.place(input);
    if (place) Object.assign(data, place);
    if (input.readyInSeconds !== undefined) data.readyInSeconds = this.preparation(input.readyInSeconds);
    if (input.label !== undefined) data.label = text(input.label, 'label');
    if (input.addressText !== undefined) data.addressText = text(input.addressText, 'addressText', 500);
    if (input.isActive !== undefined) {
      if (typeof input.isActive !== 'boolean') throw new BadRequestException('Invalid isActive');
    }
    if (!Object.keys(data).length && input.isActive === undefined) throw new BadRequestException('No changes');
    const reason = text(input.reason, 'reason', 500);
    await this.branch(user, id);
    return this.mutations.run(user, key, `branch:${id}:update`, body, async tx => {
      const current = await tx.vendorBranch.findFirst({ where: { AND: [{ id }, this.branchWhere(user)] }, select: branchSelect });
      if (!current) throw new NotFoundException();
      // Only a real change is a staff decision. A form that repeats the state must not lock a shop that closed itself.
      if (input.isActive !== undefined && input.isActive !== current.isActive) { data.isActive = input.isActive as boolean; data.closedByStaff = !input.isActive; }
      if (place) await this.withinBoundary(tx, { regionId: current.regionId, ...place });
      const branch = await tx.vendorBranch.update({ where: { id }, data, select: branchSelect });
      await this.audit(tx, user, 'BRANCH_UPDATED', 'VendorBranch', id, reason, place ? moved(current, place) : {});
      return branch;
    });
  }
  /**
   * The shop's own place on the map, set by a member of the branch who is standing in it. Always inside the region's
   * boundary. A Rider on the way to the branch follows the old pin, so the open orders finish first. Staff can correct
   * it at any time (updateBranch): the orders already placed keep the place they were priced with (dispatch.ts).
   */
  async setPlace(user: Principal, id: string, key: unknown, body: unknown) {
    if (user.role !== UserRole.MERCHANT) throw new ForbiddenException();
    const place = this.place(object(body, ['latitude', 'longitude']));
    await this.branch(user, id);
    return this.mutations.run(user, key, `branch:${id}:place`, body, async tx => {
      const current = await tx.vendorBranch.findFirst({ where: { AND: [{ id }, this.branchWhere(user)] }, select: branchSelect });
      if (!current) throw new NotFoundException();
      await this.withinBoundary(tx, { regionId: current.regionId, ...place });
      if (await tx.vendorOrder.count({ where: { branchId: id, status: { in: ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'] }, order: { status: { notIn: ['CANCELLED', 'DELIVERED'] } } } })) throw new ConflictException('Finish the open orders before moving the shop');
      const branch = await tx.vendorBranch.update({ where: { id }, data: place, select: branchSelect });
      await this.audit(tx, user, 'BRANCH_PLACE_SET', 'VendorBranch', id, 'Shop place', moved(current, place));
      return branch;
    });
  }
  /** The shop's own switch: opening hours and preparation time, nothing else. */
  async setOpening(user: Principal, id: string, key: unknown, body: unknown) {
    if (user.role !== UserRole.MERCHANT) throw new ForbiddenException();
    const input = object(body, ['open', 'readyInSeconds']);
    if (typeof input.open !== 'boolean') throw new BadRequestException('Invalid open');
    const readyInSeconds = input.readyInSeconds === undefined ? undefined : this.preparation(input.readyInSeconds);
    await this.branch(user, id);
    return this.mutations.run(user, key, `branch:${id}:opening`, body, async tx => {
      const current = await tx.vendorBranch.findFirst({ where: { AND: [{ id }, this.branchWhere(user)] }, select: branchSelect });
      if (!current) throw new NotFoundException();
      if (input.open && current.closedByStaff) throw new ConflictException('Staff closed this branch');
      // Closing would stop the orders that are still here, so they finish first.
      if (!input.open && current.isActive && await tx.vendorOrder.count({ where: { branchId: id, status: { in: ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'] }, order: { status: { notIn: ['CANCELLED', 'DELIVERED'] } } } })) throw new ConflictException('Finish the open orders first');
      const branch = await tx.vendorBranch.update({ where: { id }, data: { isActive: input.open as boolean, ...(readyInSeconds === undefined ? {} : { readyInSeconds }) }, select: branchSelect });
      if (current.isActive !== input.open) await this.audit(tx, user, input.open ? 'BRANCH_OPENED' : 'BRANCH_CLOSED', 'VendorBranch', id, 'Shop switch');
      return branch;
    });
  }
  async order(user: Principal, id: string) {
    const scope = masterOrderScope(user);
    const order = await this.db.order.findFirst({ where: { AND: [{ id }, scope, { ride: null }] }, select: {
      id: true, regionId: true, status: true, version: true, isSandbox: true, fulfilment: true, paymentMethod: true, paymentVerification: true, currency: true, productsTotalPiasters: true, deliveryFeePiasters: true, quoteId: true, chosenVehicleType: true, createdAt: true,
      cancellations: { select: { id: true, status: true, statusBefore: true, createdAt: true } },
      vendorOrders: { select: { id: true, branchId: true, branch: { select: { label: true, addressText: true, latitude: true, longitude: true, vendor: { select: { name: true } } } }, status: true, itemTotalPiasters: true, expectedReadyAt: true, readyAt: true, items: { select: { id: true, productNameSnapshot: true, optionsSnapshot: true, qty: true, removedQty: true, unitPricePiasters: true, totalPiasters: true, replacesItemId: true, pharmacyInvoice: { select: { id: true, number: true } } } } } },
    } });
    if (!order) throw new NotFoundException();
    // The fee is fixed on the order with its quote; without one there is no fee to show, not a free delivery.
    const { quoteId, deliveryFeePiasters, ...view } = order;
    // B9: the app hides «cancel the whole order» from this flag; the request itself is refused after delivery too.
    // «استلام من المحل»: where and when to collect it; the customer cancels alone only before the shop accepts.
    const { goodsPiasters, isBilled } = billedView(order.status, order.vendorOrders);
    return { ...view, goodsPiasters, pickup: pickupView(order, order.vendorOrders[0]), canRequestCancellation: canRequestCancellation(order.status, order.cancellations.some(c => ['REQUESTED', 'PROCESSING', 'DISPUTED'].includes(c.status))) && customerMayCancelPickup(order), deliveryFeePiasters: quoteId ? deliveryFeePiasters : null,
      vendorOrders: order.vendorOrders.map(shop => { const { branch, expectedReadyAt, readyAt, ...child } = shop; return { ...child, billed: isBilled(shop), vendorName: branch.vendor.name, branchLabel: branch.label, ...(order.fulfilment === 'PICKUP' ? { expectedReadyAt, readyAt } : {}) }; }), deliveryQuote: null, finalCheckoutAvailable: false };
  }
  async vendorOrder(user: Principal, id: string) {
    const scope = this.branchWhere(user);
    const order = await this.db.vendorOrder.findFirst({ where: { AND: [{ id, branch: scope }, user.role === 'ADMIN' ? { order: masterOrderScope(user) } : {}] }, select: { id: true, branchId: true, status: true, version: true, itemTotalPiasters: true, items: { select: { productNameSnapshot: true, optionsSnapshot: true, qty: true, removedQty: true, unitPricePiasters: true, totalPiasters: true, replacesItemId: true, pharmacyInvoice: { select: { id: true, number: true } } } }, order: { select: { status: true, isSandbox: true, _count: { select: { cancellations: { where: { status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } } } } } } } } });
    if (!order) throw new NotFoundException();
    const { order: parent, ...child } = order;
    return { ...child, masterStatus: parent.status, isSandbox: parent.isSandbox, cancellationRequested: cancelling(parent, parent._count.cancellations) };
  }
  private audit(tx: Db, user: Principal, action: string, entityKind: string, entityId: string, reason: string, more: Record<string, Prisma.InputJsonValue> = {}) {
    return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind, entityId, detailJson: { reason, ...more } } });
  }
}

@Controller('api')
class ManagementController {
  constructor(private readonly service: ManagementService) {}
  @Get('regions') regions(@Req() r: AuthRequest) { return this.service.regions(r.principal); }
  @Post('regions') createRegion(@Req() r: AuthRequest, @Body() body: unknown) { return this.service.createRegion(r.principal, r.headers['idempotency-key'], body); }
  @Get('vendors') vendors(@Req() r: AuthRequest, @Query('regionId') regionId?: string, @Query('cursor') cursor?: string) {
    if (regionId !== undefined) text(regionId, 'regionId', 64);
    if (cursor !== undefined) text(cursor, 'cursor', 64);
    return this.service.vendors(r.principal, regionId, cursor);
  }
  @Post('vendors') createVendor(@Req() r: AuthRequest, @Body() body: unknown) { return this.service.createVendor(r.principal, r.headers['idempotency-key'], body); }
  @Patch('vendors/:id/cuisines') setCuisines(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.service.setCuisines(r.principal, id, r.headers['idempotency-key'], body); }
  @Post('vendors/:id/branches') addBranch(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.service.addBranch(r.principal, id, r.headers['idempotency-key'], body); }
  @Get('branches/:id') branch(@Req() r: AuthRequest, @Param('id') id: string) { return this.service.branch(r.principal, id); }
  @Patch('branches/:id/opening') setOpening(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.service.setOpening(r.principal, id, r.headers['idempotency-key'], body); }
  @Patch('branches/:id/place') setPlace(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.service.setPlace(r.principal, id, r.headers['idempotency-key'], body); }
  @Patch('branches/:id') updateBranch(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.service.updateBranch(r.principal, id, r.headers['idempotency-key'], body); }
  @Get('orders/:id') order(@Req() r: AuthRequest, @Param('id') id: string) { return this.service.order(r.principal, id); }
  @Get('vendor-orders/:id') vendorOrder(@Req() r: AuthRequest, @Param('id') id: string) { return this.service.vendorOrder(r.principal, id); }
}

@Module({ controllers: [ManagementController, OrderDiscoveryController, OverviewController, InboxController, RegionBoundaryController, MetricsController, AuditExplorerController, BranchHoursController], providers: [InboxService, ManagementService, BranchHoursService, OrderDiscoveryService, OverviewService, RegionBoundaryService, MetricsService, AuditExplorerService, Mutations] })
export class ManagementModule {}
