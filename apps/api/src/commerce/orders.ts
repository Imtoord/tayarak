import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { OrderStatus, Prisma, VendorOrderStatus } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { coordinate, integer, object, text } from '../validation';
import { QuoteService } from '../logistics/quotes';
import { freezeForCancellation } from '../logistics/safety';
import { branchScope, currentCustomer, customer } from './access';
import { available, cartInclude, checkedMoney } from './cart';
import { emitOrderNotice } from './order-notices';
import { assertOwnedSandboxCheckout, checkoutBranches, checkoutChoices, checkoutFundingOptions, checkoutReviewVersion, matchCheckoutChoices, sandboxQuoteDestination, sandboxQuoteId } from './sandbox-checkout';
import { fundingTermsVersion } from '../finance/funding-terms';

const orderView = { id: true, status: true, version: true, isSandbox: true, regionId: true, currency: true, productsTotalPiasters: true,
  vendorOrders: { select: { id: true, branchId: true, status: true, version: true, itemTotalPiasters: true,
    items: { select: { id: true, productId: true, productNameSnapshot: true, qty: true, unitPricePiasters: true, totalPiasters: true } } } } } as const;

// Only merchant preparation states belong to this phase. Pickup, delivery,
// financial resolution and final master cancellation are deliberately absent.
const nextVendorState: Partial<Record<VendorOrderStatus, VendorOrderStatus>> = { PENDING: 'ACCEPTED', ACCEPTED: 'PREPARING', PREPARING: 'READY' };

@Injectable()
export class OrdersService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations, private readonly quotes: QuoteService) {}
  async sandboxCheckoutReview(user: Principal, query: unknown) {
    await currentCustomer(this.db, user); await assertOwnedSandboxCheckout(this.db);
    const input = object(query, ['quoteId']), quoteId = sandboxQuoteId(input.quoteId);
    const result = await this.db.$transaction(async tx => {
      await currentCustomer(tx, user); await assertOwnedSandboxCheckout(tx);
      const cart = await tx.cart.findUnique({ where: { customerId: user.id }, include: cartInclude });
      if (!cart || !cart.items.length) throw new ConflictException('Cart empty; review again');
      const destination = await sandboxQuoteDestination(tx, user, quoteId);
      const bound = await this.quotes.bind(tx, user, cart, quoteId, destination);
      const branches = checkoutBranches(cart), goods = branches.reduce((sum,b) => checkedMoney(sum + b.goodsPiasters), 0);
      if (goods !== bound.quote.productsPiasters) throw new ConflictException('Quote goods changed');
      return { isSandbox: true, sandboxCheckoutEnabled: true, realCheckoutEnabled: false, providerRequestSent: false, verifiedFunds: false,
        reviewVersion: checkoutReviewVersion, termsVersion: fundingTermsVersion, cartVersion: cart.version,
        quote: { id: quoteId, vehicleType: bound.quote.vehicleType, expiresAt: bound.quote.expiresAt, currency: 'EGP', productsTotalPiasters: goods,
          deliveryFeePiasters: bound.quote.feePiasters, grandTotalPiasters: checkedMoney(goods + bound.quote.feePiasters), isMock: true },
        destinationLabel: destination.destinationText, branches, options: checkoutFundingOptions() };
    }, { isolationLevel: 'RepeatableRead' });
    await assertOwnedSandboxCheckout(this.db); await currentCustomer(this.db, user);
    return result;
  }
  async create(user: Principal, key: unknown, body: unknown, funded = false) {
    await currentCustomer(this.db, user);
    if (funded) await assertOwnedSandboxCheckout(this.db);
    let testDatabase = false;
    try { testDatabase = new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'); } catch { /* closed by default */ }
    if (process.env.NODE_ENV !== 'test' || process.env.PHASE2_TEST_CHECKOUT !== 'true' || !testDatabase) throw new ServiceUnavailableException('Live checkout remains blocked pending verified routing and operational safeguards');
    const input = object(body, funded ? ['cartVersion','quoteId','reviewVersion','termsVersion','consent','branches'] : ['cartVersion', 'destinationText', 'destinationLat', 'destinationLng','quoteId']);
    if (funded) sandboxQuoteId(input.quoteId);
    if (input.quoteId !== undefined && (typeof input.quoteId !== 'string' || !/^[a-z0-9]{20,40}$/.test(input.quoteId))) throw new BadRequestException('Invalid quoteId');
    const cartVersion = integer(input.cartVersion, 'cartVersion');
    const legacyDestination = funded ? null : { destinationText: text(input.destinationText, 'destinationText', 500), destinationLat: coordinate(input.destinationLat, 'destinationLat', 90), destinationLng: coordinate(input.destinationLng, 'destinationLng', 180) };
    const choices = funded ? checkoutChoices(input) : null;
    // An old cart is refused anyway, so it does not wait between real buyers.
    const goods = await this.db.cartItem.findMany({ where: { cart: { customerId: user.id, version: cartVersion } }, select: { productId: true } });
    const result = await this.mutations.run(user, key, funded ? 'order:create:sandbox-funded' : 'order:create:sandbox', body, async tx => {
      await currentCustomer(tx, user);
      if (funded) await assertOwnedSandboxCheckout(tx);
      const cart = await tx.cart.findUnique({ where: { customerId: user.id }, include: cartInclude });
      if (!cart || cart.version !== cartVersion || !cart.items.length) throw new ConflictException('Cart empty or changed; reload it');
      const destination = funded ? await sandboxQuoteDestination(tx, user, input.quoteId as string) : legacyDestination!;
      const bound = input.quoteId ? await this.quotes.bind(tx,user,cart,input.quoteId as string,destination) : null;
      if (choices) matchCheckoutChoices(cart, choices);
      const groups = new Map<string, Prisma.VendorOrderCreateWithoutOrderInput>();
      let total = 0;
      for (const line of cart.items) {
        const product = line.product;
        if (!available(product, line.qty, cart.regionId)) throw new ConflictException('Product unavailable or insufficient stock');
        if (product.pricePiasters !== line.observedUnitPricePiasters) throw new ConflictException('Product price changed; update the cart to acknowledge it');
        const amount = checkedMoney(product.pricePiasters * line.qty);
        total = checkedMoney(total + amount);
        const changed = await tx.product.updateMany({ where: { id: product.id, version: product.version, stockQuantity: { gte: line.qty }, isAvailable: true, isApproved: true }, data: { stockQuantity: { decrement: line.qty }, version: { increment: 1 } } });
        if (changed.count !== 1) throw new ConflictException('Stock changed; reload the cart');
        let group = groups.get(product.branchId);
        if (!group) { const ready = bound?.snapshot.plan.stops.find(s => s.kind === 'PICKUP' && s.key === product.branchId)?.readyAt; group = { branch: { connect: { id: product.branchId } }, itemTotalPiasters: 0, items: { create: [] }, ...(ready ? { expectedReadyAt: new Date(ready) } : {}) }; groups.set(product.branchId, group); }
        group.itemTotalPiasters = checkedMoney(group.itemTotalPiasters + amount);
        (group.items!.create as Prisma.OrderItemCreateWithoutVendorOrderInput[]).push({ product: { connect: { id: product.id } }, productNameSnapshot: product.name, qty: line.qty, unitPricePiasters: product.pricePiasters, totalPiasters: amount, weightGramsSnapshot: product.weightGrams, volumeCm3Snapshot: product.volumeCm3, cargoClassSnapshot: product.cargoClass });
      }
      // Actor-scoped hash respects the baseline's globally unique storage key.
      if (funded && (!bound || total !== bound.quote.productsPiasters)) throw new ConflictException('Exact synthetic quote goods required');
      const grandTotal = bound ? checkedMoney(total + bound.quote.feePiasters) : null;
      const idempotencyKey = createHash('sha256').update(`${user.id}:${key}`).digest('hex');
      const order = await tx.order.create({ data: { ...destination, ...(bound ? { quoteId: bound.quote.id, deliveryBy: new Date(bound.snapshot.deliveryBy), locationConsentAt: new Date(bound.snapshot.consentAt), chosenVehicleType: bound.quote.vehicleType, routeMeters: bound.quote.routeMeters, pricingRuleVersion: bound.quote.tariffVersion, deliveryFeePiasters: bound.quote.feePiasters, commissionBpsSnapshot: bound.quote.commissionBps, commissionPiasters: bound.quote.commissionPiasters } : {}), customerId: user.id, regionId: cart.regionId, status: 'PENDING_CONFIRMATION', isSandbox: true, productsTotalPiasters: total, idempotencyKey, vendorOrders: { create: [...groups.values()] } }, select: orderView });
      const fundingConsents = [];
      if (choices) for (const vendor of order.vendorOrders) {
        const choice = choices.find(c => c.branchId === vendor.branchId)!;
        const intent = await tx.sandboxFundingIntent.create({ data: { vendorOrderId: vendor.id, orderVersion: order.version, expectedPiasters: vendor.itemTotalPiasters,
          mode: choice.mode, createdById: user.id, consent: { create: { customerId: user.id, merchantBranchId: vendor.branchId, rail: choice.rail, termsVersion: fundingTermsVersion } } },
          select: { id: true, consent: { select: { acceptedAt: true } } } });
        await tx.auditLog.create({ data: { actorId: user.id, action: 'SANDBOX_FUNDING_CONSENT_RECORDED', entityKind: 'SandboxFundingIntent', entityId: intent.id,
          detailJson: { mode: choice.mode, rail: choice.rail, termsVersion: fundingTermsVersion, expectedPiasters: vendor.itemTotalPiasters, orderVersion: order.version, quoteId: bound!.quote.id, reviewVersion: checkoutReviewVersion } } });
        fundingConsents.push({ intentId: intent.id, vendorOrderId: vendor.id, branchId: vendor.branchId, mode: choice.mode, rail: choice.rail, goodsPiasters: vendor.itemTotalPiasters, acceptedAt: intent.consent!.acceptedAt });
      }
      if (bound) {
        const job = await tx.dispatchJob.create({ data: { orderId: order.id, regionId: cart.regionId, reason: 'Quoted order queued for dispatch' } });
        await tx.dispatchEvent.create({ data: { jobId: job.id, actorId: user.id, action: 'ORDER_QUEUED', detail: { orderId: order.id } } });
      }
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      const consumed = await tx.cart.updateMany({ where: { id: cart.id, version: cartVersion }, data: { version: { increment: 1 } } });
      if (consumed.count !== 1) throw new ConflictException('Cart already consumed');
      await tx.auditLog.create({ data: { actorId: user.id, action: 'SANDBOX_ORDER_CREATED', entityKind: 'Order', entityId: order.id, detailJson: { cartId: cart.id, cartVersion, productsTotalPiasters: total } } });
      await emitOrderNotice(tx, order.id, 'ORDER_CREATED', `created:${order.id}`);
      return { ...order, deliveryQuote: funded ? { id: bound!.quote.id, vehicleType: bound!.quote.vehicleType, currency: 'EGP', productsTotalPiasters: total, deliveryFeePiasters: bound!.quote.feePiasters, grandTotalPiasters: grandTotal } : null,
        ...(funded ? { sandboxOrderCreated: true, realCheckoutEnabled: false, providerRequestSent: false, verifiedFunds: false, reviewVersion: checkoutReviewVersion, termsVersion: fundingTermsVersion, fundingConsents } : {}), finalCheckoutAvailable: false };
    }, { turn: goods.map(row => row.productId) });
    // A historical commit/replay is evidence, never renewed read authority.
    if (funded) await assertOwnedSandboxCheckout(this.db);
    await currentCustomer(this.db, user);
    return result;
  }
  private async ownedOrder(user: Principal, id: string, tx: Prisma.TransactionClient = this.db) {
    customer(user);
    const order = await tx.order.findFirst({ where: { id, customerId: user.id } });
    if (!order) throw new NotFoundException();
    return order;
  }
  async cancel(user: Principal, id: string, key: unknown, body: unknown) {
    await this.ownedOrder(user, id);
    const input = object(body, ['reason']);
    const reason = text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `order:${id}:request-cancellation`, body, async tx => {
      // All parent/child transitions lock the same parent before reading states.
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${id} FOR UPDATE`;
      const order = await this.ownedOrder(user, id, tx);
      const active = await tx.cancellationRequest.findFirst({ where: { orderId: id, status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } } });
      if (active) return active;
      // An order this workflow already released has nothing left to stop.
      if (order.status === 'CANCELLED' && await tx.sandboxCancellationRelease.findUnique({ where: { orderId: id }, select: { id: true } })) throw new ConflictException('Order is already cancelled');
      const children = await tx.vendorOrder.findMany({ where: { orderId: id }, select: { id: true, status: true }, orderBy: { id: 'asc' } });
      const request = await tx.cancellationRequest.create({ data: { orderId: id, requestedById: user.id, reason, statusBefore: order.status, snapshot: { orderStatus: order.status, vendorOrders: children }, activeOrderId: id, idempotencyKey: randomUUID() } });
      // Preserve delivered/cancelled/disputed history; a request is not a refund.
      const status: OrderStatus = ['DELIVERED', 'CANCELLED', 'DISPUTED'].includes(order.status) ? order.status : 'CANCELLATION_REQUESTED';
      await tx.order.update({ where: { id }, data: { status, version: { increment: 1 } } });
      await freezeForCancellation(tx,id,user.id);
      await emitOrderNotice(tx, id, 'ORDER_CANCELLATION', `cancellation:${request.id}`);
      await tx.auditLog.create({ data: { actorId: user.id, action: 'ORDER_CANCELLATION_REQUESTED', entityKind: 'Order', entityId: id, detailJson: { requestId: request.id, statusBefore: order.status } } });
      return request;
    });
  }
  private async preparationScope(tx: Prisma.TransactionClient, user: Principal, vendor: { id: string; branchId: string; orderId: string }, lock = false) {
    const { id, branchId, orderId } = vendor;
    // Final publication is a single fresh query. Inside the mutation, lock the
    // actor/branch and exact grant as well, so a stale SERIALIZABLE snapshot
    // cannot authorize a write after a concurrent role/grant revocation.
    const rows = await tx.$queryRaw<{ id: string; regionId: string }[]>(Prisma.sql`SELECT b.id,b."regionId"
      FROM "VendorOrder" v JOIN "VendorBranch" b ON b.id=v."branchId"
      JOIN "Order" o ON o.id=v."orderId" JOIN "User" u ON u.id=${user.id}
      WHERE v.id=${id} AND v."branchId"=${branchId} AND v."orderId"=${orderId}
      AND o."regionId"=b."regionId" AND u."isActive" AND u.role::text=${user.role}
      AND (u.role='SUPER_ADMIN'
        OR (u.role='ADMIN' AND EXISTS(SELECT 1 FROM "RegionMembership" m WHERE m."userId"=u.id AND m."regionId"=b."regionId"))
        OR (u.role='MERCHANT' AND EXISTS(SELECT 1 FROM "BranchMembership" m WHERE m."userId"=u.id AND m."branchId"=b.id)))
      ${lock ? Prisma.sql`FOR SHARE OF v,b,u` : Prisma.empty}`);
    if (!rows.length) throw new NotFoundException();
    if (lock && user.role === 'MERCHANT') {
      if (!(await tx.$queryRaw<{ branchId: string }[]>`SELECT "branchId" FROM "BranchMembership" WHERE "userId"=${user.id} AND "branchId"=${branchId} FOR SHARE`).length) throw new NotFoundException();
    } else if (lock && user.role === 'ADMIN') {
      if (!(await tx.$queryRaw<{ regionId: string }[]>`SELECT "regionId" FROM "RegionMembership" WHERE "userId"=${user.id} AND "regionId"=${rows[0].regionId} FOR SHARE`).length) throw new NotFoundException();
    }
  }
  async transition(user: Principal, id: string, key: unknown, body: unknown) {
    const scope = branchScope(user);
    const accessible = await this.db.vendorOrder.findFirst({ where: { id, branch: scope }, select: { id: true, orderId: true, branchId: true } });
    if (!accessible) throw new NotFoundException();
    await this.preparationScope(this.db, user, accessible);
    const input = object(body, ['status', 'expectedVersion', 'reason']);
    const target = text(input.status, 'status', 30) as VendorOrderStatus;
    const expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    const reason = text(input.reason, 'reason', 500);
    if (!['ACCEPTED', 'PREPARING', 'READY'].includes(target)) throw new ConflictException('Transition is outside Phase 2');
    const result = await this.mutations.run(user, key, `vendor-order:${id}:transition`, body, async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${accessible.orderId} FOR UPDATE`;
      await this.preparationScope(tx, user, accessible, true);
      const child = await tx.vendorOrder.findFirst({ where: { id, orderId: accessible.orderId, branchId: accessible.branchId, branch: branchScope(user) }, include: { order: true, branch: { include: { vendor: true, region: true } } } });
      if (!child) throw new NotFoundException();
      const parent = child.order;
      if (!parent.isSandbox) throw new ServiceUnavailableException('Live order preparation requires the Phase 3 validated-quote integration');
      if (!['PENDING_CONFIRMATION', 'CONFIRMED', 'PICKING_UP'].includes(parent.status) || await tx.cancellationRequest.count({ where: { orderId: parent.id, status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } } })) throw new ConflictException('Order is frozen or not ready for merchant preparation');
      if (!child.branch.isActive || !child.branch.vendor.isActive || !child.branch.region.isActive) throw new ConflictException('Branch unavailable');
      if (child.version !== expectedVersion || nextVendorState[child.status] !== target) throw new ConflictException('Invalid or stale transition');
      const changed = await tx.vendorOrder.updateMany({ where: { id, status: child.status, version: expectedVersion }, data: { status: target, version: { increment: 1 } } });
      if (changed.count !== 1) throw new ConflictException('Vendor order changed');
      const unaccepted = await tx.vendorOrder.count({ where: { orderId: parent.id, status: { notIn: ['ACCEPTED', 'PREPARING', 'READY'] } } });
      await tx.order.update({ where: { id: parent.id }, data: { ...(parent.status === 'PENDING_CONFIRMATION' && unaccepted === 0 ? { status: 'CONFIRMED' } : {}), version: { increment: 1 } } });
      await emitOrderNotice(tx, parent.id, target === 'READY' ? 'VENDOR_READY' : 'VENDOR_STATUS', `vendor:${id}:${expectedVersion + 1}`, id);
      await tx.auditLog.create({ data: { actorId: user.id, action: 'VENDOR_ORDER_TRANSITIONED', entityKind: 'VendorOrder', entityId: id, detailJson: { from: child.status, to: target, reason } } });
      return tx.vendorOrder.findUniqueOrThrow({ where: { id }, select: { id: true, branchId: true, status: true, version: true } });
    });
    await this.preparationScope(this.db, user, accessible);
    return result;
  }
}
