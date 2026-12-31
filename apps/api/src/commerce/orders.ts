import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { OrderStatus, Prisma, VendorOrderStatus } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { putBack } from './stock';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { coordinate, integer, object, text } from '../validation';
import { QuoteService } from '../logistics/quotes';
import type { Plan, Stop } from '../logistics/routing';
import { freezeForCancellation } from '../logistics/safety';
import { assertOrderingOpen, branchScope, currentCustomer, customer } from './access';
import { assertInsideRegion } from './service-area';
import { available, cartInclude, checkedMoney, productQty } from './cart';
import { priced } from './options';
import { assertBranchOpen } from './hours';
import { emitDispatchNotices } from '../logistics/dispatch-notices';
import { emitOrderNotice } from './order-notices';
import { assertOwnedSandboxCheckout, checkoutBranches, checkoutChoices, checkoutFundingOptions, checkoutReviewVersion, matchCheckoutChoices, sandboxQuoteDestination, sandboxQuoteId } from './sandbox-checkout';
import { fundingTermsVersion } from '../finance/funding-terms';
import { assertLiveRegion, endedOrderStatuses } from '../cod/live-config';
import { assertSwitchedOn } from '../management/region-services';
import { CartGoods, claimPromotion, codeAttempts, PromotionRefused, promotionSnapshot, recordRedemption, releasePromotion } from '../promotions/promotions';
import { promotionsApproved, realOrderPromotion } from '../promotions/gate';
import { assertNoPendingSubstitution, closeOpenSubstitutions } from './substitution-rules';
import { substitutionPreference } from './substitutions';
import { assertSlotOffered, requireRules, scheduledInput, shiftedFromQuote, takeSlot } from './scheduled';
import { requestOrigin } from '../request-context';
import { currentShopRates } from '../cod/shop-commission';
import { assertInvoicesOrderable, cartBranches, cartEmpty, invoiceCargo, invoiceLineName, refuseInvoices } from './invoice-cart';
import { assertPickupOpen, customerMayCancelPickup, fulfilmentInput, pickupPlace, readyMinutesInput } from './pickup';

const orderView = { id: true, status: true, version: true, isSandbox: true, regionId: true, currency: true, productsTotalPiasters: true, substitutionPreference: true, scheduledFor: true, dispatchAt: true,
  vendorOrders: { select: { id: true, branchId: true, status: true, version: true, itemTotalPiasters: true, shopDiscountPiasters: true,
    items: { select: { id: true, productId: true, productNameSnapshot: true, optionsSnapshot: true, qty: true, unitPricePiasters: true, totalPiasters: true } } } } } as const;

// Only merchant preparation states belong to this phase. Pickup, delivery,
// financial resolution and final master cancellation are deliberately absent.
// Two taps for a shop: take the order (preparation starts with it), then ready. ACCEPTED stays for an order taken ahead
// of its time (a scheduled one) and for older clients that still send every step.
const nextVendorState: Partial<Record<VendorOrderStatus, VendorOrderStatus[]>> = { PENDING: ['ACCEPTED', 'PREPARING'], ACCEPTED: ['PREPARING', 'READY'], PREPARING: ['READY'] };

@Injectable()
export class OrdersService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations, private readonly quotes: QuoteService) {}
  async sandboxCheckoutReview(user: Principal, query: unknown) {
    await currentCustomer(this.db, user); await assertOwnedSandboxCheckout(this.db);
    const input = object(query, ['quoteId']), quoteId = sandboxQuoteId(input.quoteId);
    const result = await this.db.$transaction(async tx => {
      await currentCustomer(tx, user); await assertOwnedSandboxCheckout(tx);
      const cart = await tx.cart.findUnique({ where: { customerId: user.id }, include: cartInclude });
      if (!cart || cartEmpty(cart)) throw new ConflictException('Cart empty; review again');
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
  /**
   * `live`: a real cash-on-delivery order (roadmap F3b). Only in a region named in LIVE_COD_REGIONS, only with a real
   * (non-mock) quote, and only within the owner's limits. Otherwise the same stock, price and cart rules as the sandbox.
   */
  async create(user: Principal, key: unknown, body: unknown, funded = false, live = false) {
    await currentCustomer(this.db, user);
    if (funded) await assertOwnedSandboxCheckout(this.db);
    let testDatabase = false;
    try { testDatabase = new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'); } catch { /* closed by default */ }
    let rules: ReturnType<typeof assertLiveRegion> | null = null;
    if (live) {
      // A repeat of a placed order (its answer was lost) gets that order back, whatever closed or filled up since, also
      // because of the order itself. Counted before the stored answer is read, so a repeat that races its own first try
      // finds the order, and never one order too many.
      const open = await this.db.order.count({ where: { customerId: user.id, isSandbox: false, ride: null, status: { notIn: endedOrderStatuses } } });
      const placed = await this.mutations.replay(user, key, 'order:create:live', body);
      if (placed) { await currentCustomer(this.db, user); return placed; }
      const cart = await this.db.cart.findUnique({ where: { customerId: user.id }, select: { regionId: true } });
      if (!cart) throw new ConflictException('Cart empty or changed; reload it');
      rules = assertLiveRegion(cart.regionId);
      await assertOrderingOpen(this.db, user.id);
      await assertSwitchedOn(this.db, cart.regionId, 'SHOP_ORDERS', 'Real orders are not open in this region');
      if (open >= rules.maxOpenOrders) throw new ConflictException('Finish your open orders first');
    } else if (process.env.NODE_ENV !== 'test' || process.env.PHASE2_TEST_CHECKOUT !== 'true' || !testDatabase) throw new ServiceUnavailableException('Live checkout remains blocked pending verified routing and operational safeguards');
    const input = object(body, [...(live ? ['cartVersion', 'quoteId', 'fulfilment'] : funded ? ['cartVersion','quoteId','reviewVersion','termsVersion','consent','branches'] : ['cartVersion', 'destinationText', 'destinationLat', 'destinationLng','quoteId']), 'promotionCode', 'substitutionPreference', 'scheduledFor']);
    // One promotion per order (no stacking until owner decision D12). Real orders refuse codes until D12 is approved.
    if (input.promotionCode !== undefined && (typeof input.promotionCode !== 'string' || !input.promotionCode.trim() || input.promotionCode.length > 64)) throw new BadRequestException('Invalid promotionCode');
    const promotionCode = input.promotionCode as string | undefined;
    // «استلام من المحل»: a real one-shop order the customer collects and pays at the shop (commerce/pickup.ts).
    const pickup = live && fulfilmentInput(input.fulfilment) === 'PICKUP';
    if (promotionCode !== undefined && live && !promotionsApproved()) throw new ConflictException('Promotions are not enabled for real orders');
    // The shop takes the money itself, so a platform discount has nobody to account for it.
    if (promotionCode !== undefined && pickup) throw new ConflictException('Promotions are not available for pickup orders');
    if (promotionCode !== undefined) await codeAttempts.hit(this.db, user.id);
    // F10.9: what to do about a missing item. Optional; absent means CONTACT_ME.
    const preference = substitutionPreference(input.substitutionPreference);
    // A pickup order has no delivery price and no delivery slot.
    if (pickup && input.quoteId !== undefined) throw new BadRequestException('A pickup order has no delivery price');
    if (pickup && input.scheduledFor !== undefined && input.scheduledFor !== null) throw new BadRequestException('A pickup order is not scheduled');
    // A scheduled order (F10.7) names the start of a slot; while the owner has not set D15 it is refused.
    const scheduledFor = scheduledInput(input.scheduledFor), schedule = scheduledFor ? requireRules() : null;
    if (live && !pickup && (typeof input.quoteId !== 'string')) throw new BadRequestException('A delivery price (quoteId) is required');
    if (funded) sandboxQuoteId(input.quoteId);
    if (input.quoteId !== undefined && (typeof input.quoteId !== 'string' || !/^[a-z0-9]{20,40}$/.test(input.quoteId))) throw new BadRequestException('Invalid quoteId');
    const cartVersion = integer(input.cartVersion, 'cartVersion');
    const legacyDestination = funded || live ? null : { destinationText: text(input.destinationText, 'destinationText', 500), destinationLat: coordinate(input.destinationLat, 'destinationLat', 90), destinationLng: coordinate(input.destinationLng, 'destinationLng', 180) };
    const choices = funded ? checkoutChoices(input) : null;
    // An old cart is refused anyway, so it does not wait between real buyers.
    const goods = await this.db.cartItem.findMany({ where: { cart: { customerId: user.id, version: cartVersion } }, select: { productId: true } });
    const result = await this.mutations.run(user, key, live ? 'order:create:live' : funded ? 'order:create:sandbox-funded' : 'order:create:sandbox', body, async tx => {
      await currentCustomer(tx, user);
      if (funded) await assertOwnedSandboxCheckout(tx);
      const cart = await tx.cart.findUnique({ where: { customerId: user.id }, include: cartInclude });
      if (!cart || cart.version !== cartVersion || cartEmpty(cart)) throw new ConflictException('Cart empty or changed; reload it');
      if (live) {
        assertLiveRegion(cart.regionId);
        await assertSwitchedOn(tx, cart.regionId, 'SHOP_ORDERS', 'Real orders are not open in this region');
        if ((await tx.region.findUnique({ where: { id: cart.regionId }, select: { livePausedAt: true } }))?.livePausedAt) throw new ServiceUnavailableException('New real orders are paused in this region');
        if (pickup) await assertPickupOpen(tx, cart.regionId);
        await assertInvoicesOrderable(tx, cart);
      } else refuseInvoices(cart);
      // A pickup order's place is the shop itself: nobody carries it anywhere, so no customer location is asked for.
      const destination = pickup ? pickupPlace(cartBranches(cart)) : funded ? await sandboxQuoteDestination(tx, user, input.quoteId as string) : live ? await liveQuoteDestination(tx, user, input.quoteId as string) : legacyDestination!;
      if (!pickup) await assertInsideRegion(tx, cart.regionId, destination.destinationLat, destination.destinationLng);
      const bound = input.quoteId ? await this.quotes.bind(tx,user,cart,input.quoteId as string,destination) : null;
      if (choices) matchCheckoutChoices(cart, choices);
      // The slot is checked again here, against the branches' hours and closures as they are now, and a place in it is
      // taken atomically: a full slot refuses the whole order.
      const dispatchAt = scheduledFor && schedule ? new Date(scheduledFor.getTime() - schedule.dispatchLeadMinutes * 60_000) : null;
      if (scheduledFor && schedule) {
        if (!bound) throw new ConflictException('A scheduled order needs a delivery price (quoteId)');
        assertSlotOffered(schedule, cartBranches(cart), scheduledFor);
        await takeSlot(tx, cart.regionId, scheduledFor, schedule.slotCapacity);
      }
      // Without SCHEDULED_HOLD_STOCK the goods are only checked now and taken when dispatch starts.
      const reserveNow = !schedule || schedule.holdStock;
      const groups = new Map<string, Prisma.VendorOrderCreateWithoutOrderInput>();
      let total = 0;
      // Lines of one product with other choices share its stock and its version (docs/production/VARIANTS.md).
      const versions = new Map<string, number>(), invoiceLines: { id: string; orderItemId: string }[] = [];
      /** Adds one line to its shop's part of the order. */
      const put = (branchId: string, amount: number, item: Prisma.OrderItemCreateWithoutVendorOrderInput) => {
        total = checkedMoney(total + amount);
        let group = groups.get(branchId);
        if (!group) { const ready = bound?.snapshot.plan.stops.find(s => s.kind === 'PICKUP' && s.key === branchId)?.readyAt; group = { branch: { connect: { id: branchId } }, itemTotalPiasters: 0, items: { create: [] }, ...(ready ? { expectedReadyAt: dispatchAt ? shiftedFromQuote(bound!.snapshot.consentAt, dispatchAt, ready) : new Date(ready) } : {}) }; groups.set(branchId, group); }
        group.itemTotalPiasters = checkedMoney(group.itemTotalPiasters + amount);
        (group.items!.create as Prisma.OrderItemCreateWithoutVendorOrderInput[]).push(item);
      };
      for (const line of cart.items) {
        const product = line.product;
        // A scheduled basket was checked against the slot time above.
        if (!scheduledFor) assertBranchOpen(product.branch);
        if (!available(product, productQty(cart, product.id), cart.regionId, scheduledFor ?? undefined)) throw new ConflictException('Product unavailable or insufficient stock');
        // The server prices the choice again now; the snapshot below keeps what was chosen and at what price.
        const choice = priced(product, line.optionIds);
        if (choice.unitPricePiasters !== line.observedUnitPricePiasters) throw new ConflictException('Product price changed; update the cart to acknowledge it');
        // The Rider pays each shop its goods in cash, so a shop part worth 0 could never be picked up. New prices start at
        // one piaster (catalog.ts, options.ts); this stops a product saved at 0 before that rule.
        if (live && choice.unitPricePiasters < 1) throw new ConflictException('Product has no price yet');
        const amount = checkedMoney(choice.unitPricePiasters * line.qty);
        const version = versions.get(product.id) ?? product.version;
        const changed = reserveNow ? await tx.product.updateMany({ where: { id: product.id, version, stockQuantity: { gte: line.qty }, isAvailable: true, isApproved: true }, data: { stockQuantity: { decrement: line.qty }, version: { increment: 1 } } }) : { count: 1 };
        if (changed.count !== 1) throw new ConflictException('Stock changed; reload the cart');
        if (reserveNow) versions.set(product.id, version + 1);
        put(product.branchId, amount, { product: { connect: { id: product.id } }, productNameSnapshot: product.name, optionsSnapshot: choice.options, qty: line.qty, unitPricePiasters: choice.unitPricePiasters, totalPiasters: amount, weightGramsSnapshot: product.weightGrams, volumeCm3Snapshot: product.volumeCm3, cargoClassSnapshot: product.cargoClass });
      }
      // An invoice goes in whole, once: the medicines stay on it, and the order holds only its number and its amount.
      for (const invoice of cart.invoices) {
        if (!scheduledFor) assertBranchOpen(invoice.branch);
        const line = randomUUID();
        put(invoice.branchId, invoice.totalPiasters, { id: line, productNameSnapshot: invoiceLineName(invoice.number), qty: 1, unitPricePiasters: invoice.totalPiasters, totalPiasters: invoice.totalPiasters,
          weightGramsSnapshot: invoiceCargo.weightGrams, volumeCm3Snapshot: invoiceCargo.volumeCm3, cargoClassSnapshot: invoiceCargo.cargoClass });
        invoiceLines.push({ id: invoice.id, orderItemId: line });
      }
      // Actor-scoped hash respects the baseline's globally unique storage key.
      if (funded && (!bound || total !== bound.quote.productsPiasters)) throw new ConflictException('Exact synthetic quote goods required');
      // A pickup order's total is its goods: there is no fee.
      const grandTotal = bound ? checkedMoney(total + bound.quote.feePiasters) : pickup ? total : null;
      if (live && !pickup && (!bound || bound.quote.isMock || total !== bound.quote.productsPiasters)) throw new ConflictException('A current real delivery price is required; requote');
      if (live && grandTotal! > rules!.maxOrderPiasters) throw new ConflictException('Order total is above the cash-on-delivery limit');
      // The discount is its own amount: goods, shop totals, fee and commission stay exactly as quoted.
      if (promotionCode !== undefined && live && !promotionsApproved()) throw new ConflictException('Promotions are not enabled for real orders');
      const goodsByBranch: CartGoods = { total, byBranch: new Map([...groups].map(([branchId, group]) => [branchId, group.itemTotalPiasters as number])) };
      const claim = promotionCode === undefined ? null : await claimPromotion(tx, user.id, cart.regionId, promotionCode, goodsByBranch, bound?.quote.feePiasters ?? 0, new Date(), live);
      // A real order takes only a product discount its shop funds (promotions/gate.ts). That shop's part carries it:
      // the Rider pays the shop, and collects from the customer, the shop's goods minus the discount.
      if (claim && live) {
        if (!realOrderPromotion(claim.promotion)) throw new PromotionRefused('NOT_FOR_REAL_ORDERS');
        const group = groups.get(claim.promotion.branchId!)!;
        group.shopDiscountPiasters = claim.discount.goodsDiscountPiasters;
      }
      // The shop's commission percentage of this moment stays on its part, whatever staff set later (cod/shop-commission.ts).
      if (live) { const rates = await currentShopRates(tx, [...groups.keys()]); for (const [branchId, group] of groups) group.commissionBpsSnapshot = rates.get(branchId) ?? 0; }
      const idempotencyKey = createHash('sha256').update(`${user.id}:${key}`).digest('hex');
      const order = await tx.order.create({ data: { ...destination, ...promotionSnapshot(claim), ...(bound ? { quoteId: bound.quote.id, deliveryBy: dispatchAt ? shiftedFromQuote(bound.snapshot.consentAt, dispatchAt, bound.snapshot.deliveryBy) : new Date(bound.snapshot.deliveryBy), locationConsentAt: new Date(bound.snapshot.consentAt), chosenVehicleType: bound.quote.vehicleType, routeMeters: bound.quote.routeMeters, pricingRuleVersion: bound.quote.tariffVersion, deliveryFeePiasters: bound.quote.feePiasters, commissionBpsSnapshot: bound.quote.commissionBps, commissionPiasters: bound.quote.commissionPiasters } : {}), customerId: user.id, regionId: cart.regionId, status: 'PENDING_CONFIRMATION', isSandbox: !live, fulfilment: pickup ? 'PICKUP' : 'DELIVERY', productsTotalPiasters: total, substitutionPreference: preference, idempotencyKey, ...(scheduledFor ? { scheduledFor, dispatchAt, slotHeld: true, stockReserved: reserveNow } : {}), vendorOrders: { create: [...groups.values()] } }, select: orderView });
      if (claim) await recordRedemption(tx, claim, order.id, user.id, !live);
      const discount = claim ? claim.discount.goodsDiscountPiasters + claim.discount.deliveryDiscountPiasters : 0;
      const promotion = claim ? { code: claim.promotion.code, kind: claim.promotion.kind, ...claim.discount, discountPiasters: discount, payablePiasters: checkedMoney((grandTotal ?? total) - discount), rounding: 'FLOOR' } : null;
      const fundingConsents = [];
      if (choices) for (const vendor of order.vendorOrders) {
        const choice = choices.find(c => c.branchId === vendor.branchId)!;
        const intent = await tx.sandboxFundingIntent.create({ data: { vendorOrderId: vendor.id, orderVersion: order.version, expectedPiasters: vendor.itemTotalPiasters,
          mode: choice.mode, createdById: user.id, consent: { create: { customerId: user.id, merchantBranchId: vendor.branchId, rail: choice.rail, termsVersion: fundingTermsVersion } } },
          select: { id: true, consent: { select: { acceptedAt: true } } } });
        await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'SANDBOX_FUNDING_CONSENT_RECORDED', entityKind: 'SandboxFundingIntent', entityId: intent.id,
          detailJson: { mode: choice.mode, rail: choice.rail, termsVersion: fundingTermsVersion, expectedPiasters: vendor.itemTotalPiasters, orderVersion: order.version, quoteId: bound!.quote.id, reviewVersion: checkoutReviewVersion } } });
        fundingConsents.push({ intentId: intent.id, vendorOrderId: vendor.id, branchId: vendor.branchId, mode: choice.mode, rail: choice.rail, goodsPiasters: vendor.itemTotalPiasters, acceptedAt: intent.consent!.acceptedAt });
      }
      // A scheduled order is dispatched by the worker at its dispatch start (activateScheduledOrders), never now.
      // A pickup order has no quote, so it never gets a dispatch job (the database refuses one as well).
      if (bound && !scheduledFor && !pickup) {
        const job = await tx.dispatchJob.create({ data: { orderId: order.id, regionId: cart.regionId, reason: 'Quoted order queued for dispatch' } });
        await tx.dispatchEvent.create({ data: { jobId: job.id, actorId: user.id, action: 'ORDER_QUEUED', detail: { orderId: order.id } } });
      }
      for (const { id, orderItemId } of invoiceLines) {
        const taken = await tx.pharmacyInvoice.updateMany({ where: { id, customerId: user.id, cartId: cart.id, status: 'SENT' }, data: { status: 'ORDERED', orderItemId, cartId: null, closedAt: new Date(), version: { increment: 1 } } });
        if (taken.count !== 1) throw new ConflictException('This invoice changed; reload it');
      }
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      const consumed = await tx.cart.updateMany({ where: { id: cart.id, version: cartVersion }, data: { version: { increment: 1 } } });
      if (consumed.count !== 1) throw new ConflictException('Cart already consumed');
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: live ? 'LIVE_ORDER_CREATED' : 'SANDBOX_ORDER_CREATED', entityKind: 'Order', entityId: order.id, detailJson: { cartId: cart.id, cartVersion, productsTotalPiasters: total, ...(pickup ? { fulfilment: 'PICKUP' } : {}), ...(claim ? { promotionCode: claim.promotion.code, discountPiasters: discount } : {}), ...(scheduledFor ? { scheduledFor: scheduledFor.toISOString(), stockHeld: reserveNow } : {}) } } });
      await emitOrderNotice(tx, order.id, 'ORDER_CREATED', `created:${order.id}`);
      return { ...order, deliveryQuote: funded ? { id: bound!.quote.id, vehicleType: bound!.quote.vehicleType, currency: 'EGP', productsTotalPiasters: total, deliveryFeePiasters: bound!.quote.feePiasters, grandTotalPiasters: grandTotal } : null,
        ...(live ? { paymentMethod: pickup ? 'CASH_AT_SHOP' : 'CASH_ON_DELIVERY', fulfilment: pickup ? 'PICKUP' : 'DELIVERY', grandTotalPiasters: grandTotal, deliveryFeePiasters: bound?.quote.feePiasters ?? 0 } : {}),
        ...(promotion ? { promotion } : {}),
        ...(funded ? { sandboxOrderCreated: true, realCheckoutEnabled: false, providerRequestSent: false, verifiedFunds: false, reviewVersion: checkoutReviewVersion, termsVersion: fundingTermsVersion, fundingConsents } : {}), finalCheckoutAvailable: false };
    }, { turn: [...goods.map(row => row.productId), ...(promotionCode === undefined ? [] : [`promotion:${promotionCode.trim().toUpperCase()}`])] });
    // A historical commit/replay is evidence, never renewed read authority.
    if (funded) await assertOwnedSandboxCheckout(this.db);
    await currentCustomer(this.db, user);
    return result;
  }
  private async ownedOrder(user: Principal, id: string, tx: Prisma.TransactionClient = this.db) {
    customer(user);
    const order = await tx.order.findFirst({ where: { id, customerId: user.id, kind: 'STORE', ride: null } });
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
      // A real order never waits in the sandbox review queue, which staff cannot use for it: it would stay open for
      // ever and count against the customer's open orders.
      if (!order.isSandbox) {
        // B9: a delivered real order is not cancelled any more; returns (api/live/orders/:id/returns) are the path.
        if (['DELIVERED', 'DISPUTED'].includes(order.status)) throw new ConflictException('Delivered order: ask for a return instead');
        if (order.status === 'CANCELLED') throw new ConflictException('Order is already cancelled');
        assertLiveRegion(order.regionId);
        return cancelLiveOrder(tx, user, await tx.order.findUniqueOrThrow({ where: { id }, include: { vendorOrders: true } }), reason);
      }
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
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'ORDER_CANCELLATION_REQUESTED', entityKind: 'Order', entityId: id, detailJson: { requestId: request.id, statusBefore: order.status } } });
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
    const input = object(body, ['status', 'expectedVersion', 'reason', 'readyInMinutes']);
    const target = text(input.status, 'status', 30) as VendorOrderStatus;
    const expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    const reason = text(input.reason, 'reason', 500);
    if (!['ACCEPTED', 'PREPARING', 'READY', 'CANCELLED'].includes(target)) throw new ConflictException('Transition is outside Phase 2');
    const result = await this.mutations.run(user, key, `vendor-order:${id}:transition`, body, async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${accessible.orderId} FOR UPDATE`;
      await this.preparationScope(tx, user, accessible, true);
      const child = await tx.vendorOrder.findFirst({ where: { id, orderId: accessible.orderId, branchId: accessible.branchId, branch: branchScope(user) }, include: { order: true, branch: { include: { vendor: true, region: true } } } });
      if (!child) throw new NotFoundException();
      const parent = child.order;
      if (!parent.isSandbox) assertLiveRegion(parent.regionId);
      if (target === 'CANCELLED') {
        // A shop that cannot fill its part refuses it (roadmap F3c): only a real order, before the Rider pays for it.
        if (parent.isSandbox) throw new ConflictException('Sandbox shops use the cancellation workflow');
        if (child.version !== expectedVersion || !['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].includes(child.status)) throw new ConflictException('Invalid or stale transition');
        // Ready pickup goods wait for the customer: only "the customer did not come", two hours on, ends them (live-cod.ts).
        if (parent.fulfilment === 'PICKUP' && child.status === 'READY') throw new ConflictException('The goods are ready for the customer; wait for them or cancel as a no-show later');
        if (await tx.cashLedgerEntry.count({ where: { vendorOrderId: id, kind: 'MERCHANT_GOODS_PAYMENT', reversedBy: null } })) throw new ConflictException('The Rider already paid for these goods; record a refund first');
        await refuseVendorOrder(tx, user, parent.id, id, reason);
        return tx.vendorOrder.findUniqueOrThrow({ where: { id }, select: { id: true, branchId: true, status: true, version: true } });
      }
      if (!['PENDING_CONFIRMATION', 'CONFIRMED', 'PICKING_UP'].includes(parent.status) || await tx.cancellationRequest.count({ where: { orderId: parent.id, status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } } })) throw new ConflictException('Order is frozen or not ready for merchant preparation');
      if (!child.branch.isActive || !child.branch.vendor.isActive || !child.branch.region.isActive) throw new ConflictException('Branch unavailable');
      if (child.version !== expectedVersion || !nextVendorState[child.status]?.includes(target)) throw new ConflictException('Invalid or stale transition');
      // A pickup order is accepted with the time it will be ready (10 to 45 minutes), which the customer is shown.
      const pickup = parent.fulfilment === 'PICKUP', accepting = child.status === 'PENDING';
      const readyIn = readyMinutesInput(input.readyInMinutes, pickup && accepting);
      // F10.9: the goods handed to the Rider are final at READY, so a product change waiting for the customer blocks it.
      if (target === 'READY') await assertNoPendingSubstitution(tx, id);
      const now = new Date();
      const changed = await tx.vendorOrder.updateMany({ where: { id, status: child.status, version: expectedVersion }, data: { status: target, version: { increment: 1 },
        ...(readyIn ? { expectedReadyAt: new Date(now.valueOf() + readyIn * 60_000) } : {}), ...(pickup && target === 'READY' ? { readyAt: now } : {}) } });
      if (changed.count !== 1) throw new ConflictException('Vendor order changed');
      // A shop that refused its part no longer has anything to accept.
      const unaccepted = await tx.vendorOrder.count({ where: { orderId: parent.id, status: { notIn: ['ACCEPTED', 'PREPARING', 'READY', 'CANCELLED', 'RETURNED'] } } });
      await tx.order.update({ where: { id: parent.id }, data: { ...(parent.status === 'PENDING_CONFIRMATION' && unaccepted === 0 ? { status: 'CONFIRMED' } : {}), version: { increment: 1 } } });
      if (parent.status === 'PENDING_CONFIRMATION' && unaccepted === 0) await searchFromNow(tx, parent.id);
      // A pickup customer hears "accepted, ready at …" and "ready, come and collect it" (push and in-app).
      const notice = pickup ? (target === 'READY' ? 'PICKUP_READY' : accepting ? 'PICKUP_ACCEPTED' : 'VENDOR_STATUS') : target === 'READY' ? 'VENDOR_READY' : 'VENDOR_STATUS';
      await emitOrderNotice(tx, parent.id, notice, `vendor:${id}:${expectedVersion + 1}`, id);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'VENDOR_ORDER_TRANSITIONED', entityKind: 'VendorOrder', entityId: id, detailJson: { from: child.status, to: target, reason, ...(readyIn ? { readyInMinutes: readyIn } : {}) } } });
      return tx.vendorOrder.findUniqueOrThrow({ where: { id }, select: { id: true, branchId: true, status: true, version: true } });
    });
    await this.preparationScope(this.db, user, accessible);
    return result;
  }
}

/** The destination a real quote was priced for. A mock quote never prices a real order. */
export async function liveQuoteDestination(db: Prisma.TransactionClient, user: Principal, quoteId: string) {
  if (!/^[a-z0-9]{20,40}$/.test(quoteId)) throw new BadRequestException('Invalid quoteId');
  const quote = await db.deliveryQuote.findFirst({ where: { id: quoteId, customerId: user.id, kind: 'STORE' } });
  if (!quote) throw new NotFoundException();
  if (quote.isMock) throw new ConflictException('A real delivery price is required; requote');
  const d = (quote.snapshot as unknown as { destination?: { destinationText?: unknown; lat?: unknown; lng?: unknown } } | null)?.destination;
  if (!d || typeof d.destinationText !== 'string' || typeof d.lat !== 'number' || typeof d.lng !== 'number') throw new ConflictException('Quote destination unavailable; requote');
  return { destinationText: d.destinationText, destinationLat: d.lat, destinationLng: d.lng };
}

/**
 * Takes one shop's part out of a real order: its goods go back on the shelf, and if no shop is left the whole order is
 * cancelled and taken off dispatch. Idempotent through the status check: a part is restocked once.
 */
export async function refuseVendorOrder(tx: Prisma.TransactionClient, user: Principal, orderId: string, vendorOrderId: string, reason: string) {
  const child = await tx.vendorOrder.findUniqueOrThrow({ where: { id: vendorOrderId }, include: { items: true } });
  if (['CANCELLED', 'RETURNED', 'DELIVERED'].includes(child.status)) return;
  const changed = await tx.vendorOrder.updateMany({ where: { id: vendorOrderId, version: child.version }, data: { status: 'CANCELLED', version: { increment: 1 } } });
  if (changed.count !== 1) throw new ConflictException('Shop order changed');
  // Only what the line still holds: units removed by a substitution were restocked when it was applied.
  // A scheduled order whose goods were never taken (SCHEDULED_HOLD_STOCK=false) has nothing to put back.
  const { stockReserved } = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { stockReserved: true } });
  if (stockReserved) await putBack(tx, child.items.map(item => ({ productId: item.productId, qty: item.qty - item.removedQty })));
  await closeOpenSubstitutions(tx, user, vendorOrderId);
  const left = await tx.vendorOrder.findMany({ where: { orderId, status: { notIn: ['CANCELLED', 'RETURNED'] } }, select: { status: true } });
  if (!left.length) {
    // Told first: closing ends the assignment, and the Rider on the way would not hear about it. Written once per order.
    await emitOrderNotice(tx, orderId, 'ORDER_CANCELLATION', `live-cancel:${orderId}`);
    await closeLiveOrder(tx, orderId, 'CANCELLED');
  } else {
    // The order goes on without this shop: no stop there, and it moves on if this was the answer or pickup it waited for.
    await dropStops(tx, orderId, stop => stop.kind === 'PICKUP' && (stop.vendorOrderId === vendorOrderId || stop.key === child.branchId));
    const { status } = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } });
    const next: OrderStatus | null = status === 'PENDING_CONFIRMATION' && left.every(v => ['ACCEPTED', 'PREPARING', 'READY'].includes(v.status)) ? 'CONFIRMED'
      : ['CONFIRMED', 'PICKING_UP'].includes(status) && left.every(v => v.status === 'PICKED_UP') ? 'OUT_FOR_DELIVERY' : null;
    await tx.order.update({ where: { id: orderId }, data: { ...(next ? { status: next } : {}), version: { increment: 1 } } });
    if (next === 'CONFIRMED') await searchFromNow(tx, orderId);
  }
  await emitOrderNotice(tx, orderId, 'VENDOR_STATUS', `vendor:${vendorOrderId}:refused`, vendorOrderId);
  await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_VENDOR_ORDER_REFUSED', entityKind: 'VendorOrder', entityId: vendorOrderId, detailJson: { reason, restockedItems: child.items.length, orderClosed: !left.length } } });
}

/** Removes stops of one order from its Rider's route once they are done or refused, so the next stop is the right one. */
export async function dropStops(tx: Prisma.TransactionClient, orderId: string, match: (stop: { kind?: string; vendorOrderId?: string; key?: string }) => boolean) {
  const assignment = await tx.dispatchAssignment.findUnique({ where: { orderId }, include: { route: true } });
  if (!assignment?.active) return;
  const plan = assignment.route.plan as unknown as { stops?: { orderId?: string; kind?: string; vendorOrderId?: string; key?: string }[] } & Record<string, unknown>;
  if (!Array.isArray(plan?.stops)) return;
  const stops = plan.stops.filter(stop => !(stop.orderId === orderId && match(stop)));
  if (stops.length !== plan.stops.length) await tx.dispatchRoute.update({ where: { id: assignment.routeId }, data: { plan: JSON.parse(JSON.stringify({ ...plan, stops })), version: { increment: 1 } } });
}

/**
 * Puts a shop back first on its Rider's route when its payment is undone: the goods wait there again. The worker times
 * the route afresh (dispatch.ts retimeRoutes); until then the arrival at the customer is the old one.
 */
export async function restorePickupStop(tx: Prisma.TransactionClient, vendorOrderId: string) {
  const shop = await tx.vendorOrder.findUniqueOrThrow({ where: { id: vendorOrderId }, select: { orderId: true, branchId: true, items: true, order: { select: { quote: { select: { snapshot: true } }, dispatchAssignment: { include: { route: true } } } } } });
  const { quote, dispatchAssignment: assignment } = shop.order;
  if (!assignment?.active) return;
  const plan = assignment.route.plan as unknown as Plan, drop = plan?.stops?.find(stop => stop.orderId === shop.orderId && stop.kind === 'DROPOFF');
  // The point the customer's delivery was priced with, as dispatch itself plans it.
  const point = (quote?.snapshot as unknown as { plan?: Plan } | undefined)?.plan?.stops.find(stop => stop.kind === 'PICKUP' && stop.key === shop.branchId);
  if (!drop || !point || plan.stops.some(stop => stop.key === vendorOrderId)) return;
  const load = (unit: 'weightGramsSnapshot' | 'volumeCm3Snapshot') => shop.items.reduce((sum, item) => sum + (item.qty - item.removedQty) * (item[unit] ?? 0), 0);
  const stop: Stop = { key: vendorOrderId, vendorOrderId, orderId: shop.orderId, kind: 'PICKUP', lat: point.lat, lng: point.lng, weightGrams: load('weightGramsSnapshot'), volumeCm3: load('volumeCm3Snapshot'), readyAt: Date.now(), deadline: drop.deadline };
  await tx.dispatchRoute.update({ where: { id: assignment.routeId }, data: { plan: JSON.parse(JSON.stringify({ ...plan, stops: [stop, ...plan.stops] })), version: { increment: 1 } } });
}

/**
 * Puts a customer's cancellation after a pickup in front of support: one open delivery request per order. An earlier
 * one, even about something else or already answered, gets the new message and waits for staff again.
 */
export async function askSupportToCancel(tx: Prisma.TransactionClient, user: Principal, order: { id: string; regionId: string }, body: string) {
  const now = new Date(), message = { authorId: user.id, fromStaff: false, body, createdAt: now };
  const open = await tx.supportTicket.findFirst({ where: { orderId: order.id, openedById: user.id, topic: 'DELIVERY', status: { not: 'RESOLVED' } }, select: { id: true, status: true, messages: { where: { internal: false }, orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, fromStaff: true } } } });
  if (!open) return (await tx.supportTicket.create({ data: { regionId: order.regionId, openedById: user.id, orderId: order.id, topic: 'DELIVERY', createdAt: now, lastMessageAt: now, openerReadAt: now, messages: { create: message } }, select: { id: true } })).id;
  // The same words again while they still wait for an answer add nothing, nor does more than a person writes (support.ts).
  if (open.status === 'OPEN' && open.messages[0]?.body === body) return open.id;
  if (await tx.supportMessage.count({ where: { authorId: user.id, createdAt: { gt: new Date(now.valueOf() - 60_000) } } }) >= 20) return open.id;
  await tx.supportTicket.update({ where: { id: open.id }, data: { status: 'OPEN', lastMessageAt: now, openerReadAt: now, version: { increment: 1 }, messages: { create: message } } });
  return open.id;
}

/**
 * Cancels a real cash order whose parent row the caller has locked and whose reader the caller has checked. Unpaid shop
 * parts are restocked now; paid ones wait for the shop's refund and return. One rule for both customer routes
 * (api/live/orders/:id/cancel and api/orders/:id/cancellation-requests).
 *
 * Asking again while the order waits is safe: it finishes only what can end on its recorded facts (an unpaid part, or an
 * order with no part left) and otherwise changes nothing. Staff close the orders the old route left waiting this way.
 */
export async function cancelLiveOrder(tx: Prisma.TransactionClient, user: Principal, order: Prisma.OrderGetPayload<{ include: { vendorOrders: true } }>, reason: string) {
  const orderId = order.id, repeated = order.status === 'CANCELLATION_REQUESTED';
  // A pickup order the shop has accepted is being prepared for the customer: they cancel through the shop or support.
  if (user.role === 'CUSTOMER' && !customerMayCancelPickup(order)) throw new ConflictException('The shop already accepted this pickup order; contact the shop or support');
  // FIN-01: once the Rider carries goods, the customer cannot stop the order alone. The request becomes one open
  // support request on the order: no status change, no refund, no money row. Staff decide with this same endpoint.
  if (!repeated && user.role === 'CUSTOMER' && order.vendorOrders.some(v => v.status === 'PICKED_UP')) {
    const supportTicketId = await askSupportToCancel(tx, user, order, `Cancellation requested after pickup: ${reason}`);
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_CANCELLATION_AFTER_PICKUP_REQUESTED', entityKind: 'Order', entityId: orderId, detailJson: { reason, supportTicketId } } });
    return { orderId, status: order.status, awaitingReturn: [] as string[], needsSupport: true, supportTicketId };
  }
  if (!repeated) await tx.order.update({ where: { id: orderId }, data: { status: 'CANCELLATION_REQUESTED', version: { increment: 1 } } });
  // Before any part closes, while the Rider is still on the order. Each person gets it once, however often this runs.
  await emitOrderNotice(tx, orderId, 'ORDER_CANCELLATION', `live-cancel:${orderId}`);
  let changed = !repeated;
  const waiting: string[] = [];
  for (const v of order.vendorOrders) {
    if (['CANCELLED', 'RETURNED', 'DELIVERED'].includes(v.status)) continue;
    const paid = await tx.cashLedgerEntry.count({ where: { vendorOrderId: v.id, kind: 'MERCHANT_GOODS_PAYMENT', reversedBy: null } });
    if (!paid && v.status !== 'PICKED_UP') { await refuseVendorOrder(tx, user, orderId, v.id, `Order cancelled: ${reason}`); changed = true; }
    else waiting.push(v.id);
  }
  if (!waiting.length && (await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status !== 'CANCELLED') { await closeLiveOrder(tx, orderId, 'CANCELLED'); changed = true; }
  if (changed) await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_ORDER_CANCELLATION', entityKind: 'Order', entityId: orderId, detailJson: { reason, awaitingReturn: waiting } } });
  const current = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } });
  return { orderId, status: current.status, awaitingReturn: waiting };
}

/** Ends a real order's dispatch: the assignment stops, its stops leave the Rider's route, and the job is closed. */
export async function closeLiveOrder(tx: Prisma.TransactionClient, orderId: string, status: OrderStatus) {
  await tx.order.update({ where: { id: orderId }, data: { status, version: { increment: 1 } } });
  // A whole-order cancellation gives the promotion's use back, once (a partial refusal or return keeps it).
  if (status === 'CANCELLED') {
    await releasePromotion(tx, orderId, null, 'ORDER_CANCELLED');
    // Requests recorded before real orders left the sandbox queue end with their order.
    await tx.cancellationRequest.updateMany({ where: { orderId, status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } }, data: { status: 'RESOLVED', activeOrderId: null, resolvedAt: new Date() } });
  }
  const assignment = await tx.dispatchAssignment.findUnique({ where: { orderId }, include: { route: true } });
  if (assignment?.active) {
    await tx.dispatchAssignment.update({ where: { orderId }, data: { active: false } });
    const plan = assignment.route.plan as unknown as { stops?: { orderId?: string }[] } & Record<string, unknown>;
    const stops = Array.isArray(plan?.stops) ? plan.stops.filter(stop => stop.orderId !== orderId) : plan?.stops;
    // An old request also froze the Rider's route. Whichever order ends last frees it: no other order on it is being
    // cancelled, and none is a sandbox order, whose recovery decides for itself.
    const unfreeze = assignment.route.isFrozen && !await tx.dispatchAssignment.count({ where: { routeId: assignment.routeId, active: true, order: { OR: [{ isSandbox: true }, { status: 'CANCELLATION_REQUESTED' }, { cancellations: { some: { status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } } } }] } } });
    await tx.dispatchRoute.update({ where: { id: assignment.routeId }, data: { plan: JSON.parse(JSON.stringify({ ...plan, stops })), ...(unfreeze ? { isFrozen: false } : {}), version: { increment: 1 } } });
  }
  const job = await tx.dispatchJob.findUnique({ where: { orderId } });
  if (job && job.state !== 'COMPLETED') {
    await tx.dispatchOffer.updateMany({ where: { jobId: job.id, state: 'OFFERED' }, data: { state: 'REVOKED' } });
    await tx.dispatchJob.update({ where: { id: job.id }, data: { state: 'COMPLETED', version: { increment: 1 } } });
    await tx.dispatchEvent.create({ data: { jobId: job.id, action: status === 'DELIVERED' ? 'LIVE_ORDER_DELIVERED' : 'LIVE_ORDER_CLOSED', detail: { status } } });
    // A Rider still looking at this offer hears that it closed.
    if (status === 'CANCELLED') await emitDispatchNotices(tx, job.id);
  }
}

/**
 * The shops all accepted: the Riders' search starts now, in the same transaction (review of #228, 2026-12-17). Left to
 * the worker, the job kept no start for up to a round, and the staff bell and overview counted the shops' own wait as
 * "nobody took it". The worker still sets it for a job it finds without one.
 */
async function searchFromNow(tx: Prisma.TransactionClient, orderId: string) {
  await tx.dispatchJob.updateMany({ where: { orderId, searchFrom: null, state: { in: ['SINGLE', 'GROUP'] }, order: { isSandbox: false, kind: 'STORE' } }, data: { searchFrom: new Date() } });
}
