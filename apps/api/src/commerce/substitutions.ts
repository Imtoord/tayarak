import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { Prisma, SubstitutionAction, SubstitutionKind, SubstitutionPreference, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { assertLiveRegion } from '../cod/live-config';
import { currentCustomer, masterOrderScope } from './access';
import { checkedMoney } from './cart';
import { livePayable } from './substitution-rules';
import { emitOrderNotice } from './order-notices';
import { refuseVendorOrder } from './orders';
import { expireDueSubstitutions, ProposalRow, proposalView, shownProposal } from './substitution-rules';
import { requestOrigin } from '../request-context';
import { mostOff } from '../promotions/math';

/** SEC-01 bounds: proposals per line and per shop order, and requests per user per minute. */
export const maxProposalsPerLine = 5, maxProposalsPerShopOrder = 30;
const proposeLimit = new AttemptLimit('substitution:propose', 60, 'Too many changes; wait a minute');
const decideLimit = new AttemptLimit('substitution:decide', 30, 'Too many answers; wait a minute');

/**
 * Missing items and substitutions (F10.9, docs/production/SUBSTITUTIONS.md).
 *
 * The customer picks a preference at checkout (Order.substitutionPreference). While a shop order is still being
 * prepared, and before any cash for it is recorded, the shop proposes for one line either REMOVE (fewer or none) or
 * REPLACE (another sellable product of the same branch). A proposal is applied at once only when the preference
 * already allows it and the line total does not go up; anything else waits for the customer. Applying keeps the
 * original line, marks its removed units, adds the replacement as its own line with its own price, moves stock once
 * each way, and recomputes the shop and order goods totals. The delivery fee and the commission never change: they
 * were priced on the route and the vehicle, not on the goods.
 *
 * Sizes and add-ons (docs/production/VARIANTS.md): the kept units of a line keep their chosen options (the line is never
 * edited). A replacement line carries no options: it is the replacement product at its own price, so a product that
 * requires a choice (a size, or an add-on group with a minimum) cannot be a replacement.
 */
/** A product that can replace a line: nothing to choose before it can be sold, and a price (a shop part worth 0 could never
 * be picked up, see orders.ts). */
const canReplace = { pricePiasters: { gt: 0 }, optionGroups: { none: { minChoices: { gt: 0 } } } } satisfies Prisma.ProductWhereInput;

type Tx = Prisma.TransactionClient;
export const substitutionPreferences: SubstitutionPreference[] = ['ACCEPT_ALTERNATIVES', 'CONTACT_ME', 'REMOVE_MISSING'];
/** Optional at checkout. Absent means CONTACT_ME: nothing changes without asking. */
export function substitutionPreference(value: unknown): SubstitutionPreference {
  if (value === undefined) return 'CONTACT_ME';
  if (typeof value !== 'string' || !substitutionPreferences.includes(value as SubstitutionPreference)) throw new BadRequestException('Invalid substitutionPreference');
  return value as SubstitutionPreference;
}

export const preparing = ['PENDING', 'ACCEPTED', 'PREPARING'] as const;
export const openOrder = ['PENDING_CONFIRMATION', 'CONFIRMED', 'PICKING_UP'] as const;
const effective = (item: { qty: number; removedQty: number }) => item.qty - item.removedQty;
const itemView = { id: true, productId: true, productNameSnapshot: true, optionsSnapshot: true, qty: true, removedQty: true, unitPricePiasters: true, totalPiasters: true, replacesItemId: true } satisfies Prisma.OrderItemSelect;

export type Editable = Prisma.VendorOrderGetPayload<{ include: { order: true; items: true; branch: { include: { vendor: true; region: true } } } }>;

/**
 * The shop order, if its goods may still change: preparing, open, not frozen, no cash, no sandbox funding. The caller
 * holds the parent order lock. Shared by the shop's substitutions and the customer's item removal (item-removal.ts).
 */
export async function editableShopOrder(tx: Tx, vendorOrderId: string): Promise<Editable> {
  const vendor = await tx.vendorOrder.findUniqueOrThrow({ where: { id: vendorOrderId }, include: { order: true, items: { orderBy: { id: 'asc' } }, branch: { include: { vendor: true, region: true } } } });
  if (!vendor.order.isSandbox) assertLiveRegion(vendor.order.regionId);
  if (!(preparing as readonly string[]).includes(vendor.status)) throw new ConflictException('This shop order is ready or finished; its products cannot change now');
  if (!(openOrder as readonly string[]).includes(vendor.order.status)) throw new ConflictException('This order is being cancelled or is finished');
  if (await tx.cancellationRequest.count({ where: { orderId: vendor.orderId, status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } } })) throw new ConflictException('This order is being cancelled');
  if (await tx.cashLedgerEntry.count({ where: { vendorOrderId } })) throw new ConflictException('Cash is already recorded for this shop order');
  // Sandbox funding fixed these amounts with the customer's consent; they are never re-priced here.
  if (vendor.order.isSandbox && (await tx.sandboxFundingIntent.count({ where: { vendorOrderId } }) || await tx.sandboxCustodyEvent.count({ where: { vendorOrderId } }))) throw new ConflictException('Sandbox funded orders keep their agreed amounts');
  if (!vendor.branch.isActive || !vendor.branch.vendor.isActive || !vendor.branch.region.isActive) throw new ConflictException('Branch unavailable');
  return vendor;
}

@Injectable()
export class SubstitutionsService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** The locked shop order, if its goods may still change: preparing, open, not frozen, no cash, no sandbox funding. */
  private editable(tx: Tx, vendorOrderId: string): Promise<Editable> { return editableShopOrder(tx, vendorOrderId); }

  /** The shop member's own shop order, with its parent order locked and the membership held. */
  private async shopLock(tx: Tx, user: Principal, vendorOrderId: string) {
    if (user.role !== UserRole.MERCHANT) throw new ForbiddenException('Only the shop proposes product changes');
    const found = await tx.vendorOrder.findFirst({ where: { id: vendorOrderId, branch: { members: { some: { userId: user.id } } } }, select: { orderId: true, branchId: true } });
    if (!found) throw new NotFoundException();
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${found.orderId} FOR UPDATE`;
    if (!(await tx.$queryRaw<{ branchId: string }[]>`SELECT m."branchId" FROM "BranchMembership" m JOIN "User" u ON u.id = m."userId" WHERE m."userId" = ${user.id} AND m."branchId" = ${found.branchId} AND u."isActive" AND u.role = 'MERCHANT' FOR SHARE OF m`).length) throw new NotFoundException();
    return found;
  }

  /** Projected cash the customer owes at the door: every open shop part plus the fee. */
  private async assertCashLimit(tx: Tx, orderId: string) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { vendorOrders: { select: { status: true, itemTotalPiasters: true } } } });
    if (order.isSandbox) return;
    const rules = assertLiveRegion(order.regionId);
    const goods = order.vendorOrders.filter(v => !['CANCELLED', 'RETURNED'].includes(v.status)).reduce((sum, v) => sum + v.itemTotalPiasters, 0);
    if (goods + order.deliveryFeePiasters > rules.maxOrderPiasters) throw new ConflictException('The new total is above the cash-on-delivery limit');
  }

  /**
   * Applies a proposal: `replace` adds the replacement line (an approval), otherwise only the missing units leave the
   * order (a removal, or a refused replacement). The caller holds the parent order lock and has checked `editable`.
   */
  private async apply(tx: Tx, user: Principal, proposalId: string, replace: boolean, action: SubstitutionAction) {
    const p = await tx.substitutionProposal.findUniqueOrThrow({ where: { id: proposalId } });
    const item = await tx.orderItem.findUniqueOrThrow({ where: { id: p.orderItemId } });
    if (effective(item) !== p.oldQty) throw new ConflictException('This line changed since the proposal; the shop proposes again');
    const vendor = await tx.vendorOrder.findUniqueOrThrow({ where: { id: p.vendorOrderId }, include: { order: { select: { id: true, isSandbox: true, version: true, stockReserved: true } } } });
    const removed = p.oldQty - p.keptQty;
    const marked = await tx.orderItem.updateMany({ where: { id: item.id, removedQty: item.removedQty }, data: { removedQty: { increment: removed } } });
    if (marked.count !== 1) throw new ConflictException('This line changed; reload');
    // The removed units go back on the shelf once: the line's removedQty only grows, and a line is restocked only for
    // what it still holds (refuseVendorOrder and returns use qty - removedQty). A scheduled order that took nothing from the
    // shelf yet (scheduled.ts) puts nothing back, and takes the replacement with the rest when its dispatch starts.
    const reserved = vendor.order.stockReserved;
    if (item.productId && reserved) await tx.product.update({ where: { id: item.productId }, data: { stockQuantity: { increment: removed }, version: { increment: 1 } } });
    if (replace && p.kind === 'REPLACE') {
      if (await tx.dispatchAssignment.count({ where: { orderId: vendor.orderId } })) throw new ConflictException('A Rider is already assigned: the shop can only remove items now');
      const product = await tx.product.findFirst({ where: { id: p.replacementProductId!, branchId: vendor.branchId, ...canReplace } });
      if (!product || !product.isApproved || !product.isAvailable) throw new ConflictException('The replacement is no longer available; the shop proposes again');
      if (product.pricePiasters !== p.newUnitPricePiasters || product.name !== p.newNameSnapshot) throw new ConflictException('The replacement changed since the proposal; the shop proposes again');
      const taken = await tx.product.updateMany({ where: { id: product.id, version: product.version, stockQuantity: { gte: p.replacementQty! }, isAvailable: true, isApproved: true }, data: { ...(reserved ? { stockQuantity: { decrement: p.replacementQty! } } : {}), version: { increment: 1 } } });
      if (taken.count !== 1) throw new ConflictException('Not enough of the replacement in stock');
      await tx.orderItem.create({ data: { vendorOrderId: vendor.id, productId: product.id, productNameSnapshot: product.name, qty: p.replacementQty!, unitPricePiasters: product.pricePiasters, totalPiasters: checkedMoney(p.replacementQty! * product.pricePiasters),
        weightGramsSnapshot: product.weightGrams, volumeCm3Snapshot: product.volumeCm3, cargoClassSnapshot: product.cargoClass, replacesItemId: item.id, substitutionId: p.id } });
    }
    const lines = await tx.orderItem.findMany({ where: { vendorOrderId: vendor.id }, select: { qty: true, removedQty: true, unitPricePiasters: true } });
    const shopTotal = lines.reduce((sum, line) => checkedMoney(sum + checkedMoney(effective(line) * line.unitPricePiasters)), 0);
    // A shop-funded discount never exceeds the goods left on the shop's part (a fixed amount on a basket that shrank
    // below it): the shop never pays the customer to take goods, and something stays for the Rider to pay it (mostOff).
    // The order's copy follows by the same amount.
    const discount = Math.min(vendor.shopDiscountPiasters, mostOff(shopTotal)), trimmed = vendor.shopDiscountPiasters - discount;
    const bumped = await tx.vendorOrder.updateMany({ where: { id: vendor.id, version: vendor.version }, data: { itemTotalPiasters: shopTotal, shopDiscountPiasters: discount, version: { increment: 1 } } });
    if (bumped.count !== 1) throw new ConflictException('Shop order changed; reload');
    const shops = await tx.vendorOrder.findMany({ where: { orderId: vendor.orderId }, select: { itemTotalPiasters: true } });
    await tx.order.update({ where: { id: vendor.orderId }, data: { productsTotalPiasters: shops.reduce((sum, s) => checkedMoney(sum + s.itemTotalPiasters), 0), ...(trimmed ? { goodsDiscountPiasters: { decrement: trimmed } } : {}), version: { increment: 1 } } });
    if (shopTotal > vendor.itemTotalPiasters) await this.assertCashLimit(tx, vendor.orderId);
    const decided = await tx.substitutionProposal.updateMany({ where: { id: p.id, status: 'PENDING', version: p.version }, data: { status: action === 'REJECTED' ? 'REJECTED' : 'APPLIED', decidedAt: new Date(), decidedById: user.id, version: { increment: 1 } } });
    if (decided.count !== 1) throw new ConflictException('This proposal was already answered');
    await tx.substitutionEvent.create({ data: { proposalId: p.id, action, actorId: user.id, actorRole: user.role } });
    const left = lines.reduce((sum, line) => sum + effective(line), 0);
    // A shop with nothing left to send follows the existing refusal path: closed, and the whole order if it was the last.
    if (!left) await refuseVendorOrder(tx, user, vendor.orderId, vendor.id, 'Every item of this shop order was missing');
    return { shopTotal, emptied: !left };
  }

  async propose(user: Principal, vendorOrderId: string, key: unknown, body: unknown) {
    await proposeLimit.hit(this.db, user.id);
    const input = object(body, ['orderItemId', 'kind', 'keptQty', 'replacementProductId', 'replacementQty', 'expectedVersion', 'reason']);
    const orderItemId = text(input.orderItemId, 'orderItemId', 64), kind = input.kind as SubstitutionKind, expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    if (!['REMOVE', 'REPLACE'].includes(kind)) throw new BadRequestException('Invalid kind');
    const keptQty = input.keptQty === undefined && kind === 'REPLACE' ? 0 : integer(input.keptQty, 'keptQty');
    const replacementProductId = kind === 'REPLACE' ? text(input.replacementProductId, 'replacementProductId', 64) : null;
    if (kind === 'REMOVE' && (input.replacementProductId !== undefined || input.replacementQty !== undefined)) throw new BadRequestException('A removal names no replacement');
    const replacementQty = kind === 'REPLACE' ? integer(input.replacementQty, 'replacementQty', 1) : null;
    if (replacementQty !== null && replacementQty > 999) throw new BadRequestException('Invalid replacementQty');
    const reason = input.reason === undefined || input.reason === null ? null : text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `vendor-order:${vendorOrderId}:substitution`, body, async tx => {
      const { orderId } = await this.shopLock(tx, user, vendorOrderId);
      await expireDueSubstitutions(tx, vendorOrderId);
      const vendor = await this.editable(tx, vendorOrderId);
      if (vendor.version !== expectedVersion) throw new ConflictException('Shop order changed; reload');
      const item = vendor.items.find(line => line.id === orderItemId);
      if (!item) throw new NotFoundException();
      // An invoice is ordered as it was written: the pharmacy prepares all of it, or refuses its part and sends another.
      if (await tx.pharmacyInvoice.count({ where: { orderItemId } })) throw new ConflictException('A pharmacy invoice cannot be changed after it was ordered');
      const remaining = effective(item);
      if (remaining < 1) throw new ConflictException('Nothing is left on this line');
      if (keptQty >= remaining) throw new BadRequestException('keptQty must be below the quantity still on the line');
      if (await tx.substitutionProposal.count({ where: { orderItemId, status: 'PENDING' } })) throw new ConflictException('This line already has a change waiting for the customer');
      // SEC-01: each proposal notifies the customer, and an expired one changes nothing, so without a cap a shop
      // could ask about the same line forever. Past the cap the shop prepares what it has or refuses its part.
      if (await tx.substitutionProposal.count({ where: { orderItemId } }) >= maxProposalsPerLine) throw new ConflictException(`This line already had ${maxProposalsPerLine} changes; prepare what is left or refuse the shop order`);
      if (await tx.substitutionProposal.count({ where: { vendorOrderId } }) >= maxProposalsPerShopOrder) throw new ConflictException(`This shop order already had ${maxProposalsPerShopOrder} changes; prepare what is left or refuse it`);
      let replacement: { id: string; name: string; pricePiasters: number } | null = null;
      if (kind === 'REPLACE') {
        if (await tx.dispatchAssignment.count({ where: { orderId } })) throw new ConflictException('A Rider is already assigned: the shop can only remove items now');
        const product = await tx.product.findFirst({ where: { id: replacementProductId!, branchId: vendor.branchId, isApproved: true, isAvailable: true, stockQuantity: { gte: replacementQty! }, ...canReplace }, select: { id: true, name: true, pricePiasters: true } });
        if (!product) throw new ConflictException('Choose an approved product of this branch that is in stock and needs no size or required choice');
        if (product.id === item.productId) throw new BadRequestException('Choose a different product, or remove units instead');
        replacement = product;
      }
      if (vendor.order.isSandbox && keptQty === 0 && vendor.items.every(line => line.id === item.id || effective(line) === 0)) throw new ConflictException('Sandbox shops use the cancellation workflow');
      const oldLine = checkedMoney(remaining * item.unitPricePiasters);
      const newLine = checkedMoney(keptQty * item.unitPricePiasters + (replacement ? replacementQty! * replacement.pricePiasters : 0));
      const difference = newLine - oldLine, preference = vendor.order.substitutionPreference;
      // Never a silent increase: a higher line total always waits for the customer (owner decision D14 is not taken here).
      const automatic = kind === 'REMOVE' ? preference !== 'CONTACT_ME' : preference === 'ACCEPT_ALTERNATIVES' && difference <= 0;
      if (difference > 0 && !vendor.order.isSandbox) {
        const rules = assertLiveRegion(vendor.order.regionId);
        const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { vendorOrders: { select: { status: true, itemTotalPiasters: true } } } });
        const owed = order.vendorOrders.filter(v => !['CANCELLED', 'RETURNED'].includes(v.status)).reduce((sum, v) => sum + v.itemTotalPiasters, 0) + order.deliveryFeePiasters + difference;
        if (owed > rules.maxOrderPiasters) throw new ConflictException('The new total would be above the cash-on-delivery limit');
      }
      // A real order's proposal waits as long as a shop has to answer a real order (LIVE_COD_SHOP_ACCEPT_MINUTES).
      const expiresAt = automatic || vendor.order.isSandbox ? null : new Date(Date.now() + assertLiveRegion(vendor.order.regionId).shopAcceptMinutes * 60_000);
      const proposal = await tx.substitutionProposal.create({ data: { orderId, vendorOrderId, orderItemId, kind, preference, oldNameSnapshot: item.productNameSnapshot, oldUnitPricePiasters: item.unitPricePiasters, oldQty: remaining, oldLineTotalPiasters: oldLine, keptQty,
        replacementProductId: replacement?.id ?? null, newNameSnapshot: replacement?.name ?? null, newUnitPricePiasters: replacement?.pricePiasters ?? null, replacementQty, newLineTotalPiasters: newLine, differencePiasters: difference, reason, proposedById: user.id, expiresAt }, select: { id: true } });
      await tx.substitutionEvent.create({ data: { proposalId: proposal.id, action: 'PROPOSED', actorId: user.id, actorRole: user.role } });
      let emptied = false;
      if (automatic) emptied = (await this.apply(tx, user, proposal.id, true, 'APPLIED')).emptied;
      else await tx.vendorOrder.update({ where: { id: vendorOrderId }, data: { version: { increment: 1 } } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: automatic ? 'SUBSTITUTION_APPLIED' : 'SUBSTITUTION_PROPOSED', entityKind: 'VendorOrder', entityId: vendorOrderId,
        detailJson: { proposalId: proposal.id, kind, preference, orderItemId, keptQty, replacementProductId: replacement?.id ?? null, replacementQty, oldLineTotalPiasters: oldLine, newLineTotalPiasters: newLine, differencePiasters: difference, emptied } } });
      await emitOrderNotice(tx, orderId, 'ORDER_SUBSTITUTION', `substitution:${proposal.id}:${automatic ? 'applied' : 'proposed'}`, vendorOrderId);
      return this.shopRead(tx, vendorOrderId);
    });
  }

  async decide(user: Principal, proposalId: string, key: unknown, body: unknown) {
    const input = object(body, ['approve', 'expectedVersion']);
    if (typeof input.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    const approve = input.approve, expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    await currentCustomer(this.db, user);
    await decideLimit.hit(this.db, user.id);
    return this.mutations.run(user, key, `substitution:${proposalId}:decision`, body, async tx => {
      await currentCustomer(tx, user);
      const found = await tx.substitutionProposal.findFirst({ where: { id: proposalId, order: { customerId: user.id } }, select: { orderId: true } });
      if (!found) throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${found.orderId} FOR UPDATE`;
      const p = await tx.substitutionProposal.findUniqueOrThrow({ where: { id: proposalId } });
      if (p.status !== 'PENDING') throw new ConflictException('This change was already answered');
      if (p.expiresAt && p.expiresAt <= new Date()) throw new ConflictException('This change expired; the shop will contact you');
      if (p.version !== expectedVersion) throw new ConflictException('This change was updated; reload');
      if (!approve && p.kind === 'REMOVE') throw new ConflictException('A missing item cannot be refused: the shop does not have it');
      await this.editable(tx, p.vendorOrderId);
      const { emptied } = await this.apply(tx, user, p.id, approve, approve ? 'APPROVED' : 'REJECTED');
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: approve ? 'SUBSTITUTION_APPROVED' : 'SUBSTITUTION_REJECTED', entityKind: 'SubstitutionProposal', entityId: p.id, detailJson: { orderId: p.orderId, vendorOrderId: p.vendorOrderId, kind: p.kind, differencePiasters: p.differencePiasters, emptied } } });
      await emitOrderNotice(tx, p.orderId, 'ORDER_SUBSTITUTION', `substitution:${p.id}:${approve ? 'approved' : 'rejected'}`, p.vendorOrderId);
      return this.customerRead(tx, p.orderId);
    });
  }

  private async shopRead(db: Tx, vendorOrderId: string) {
    const vendor = await db.vendorOrder.findUniqueOrThrow({ where: { id: vendorOrderId }, select: { id: true, branchId: true, status: true, version: true, itemTotalPiasters: true, items: { orderBy: { id: 'asc' }, select: itemView },
      order: { select: { id: true, status: true, isSandbox: true, substitutionPreference: true } }, substitutions: { orderBy: { createdAt: 'desc' }, select: proposalView } } });
    const { order, substitutions, ...rest } = vendor;
    const now = new Date();
    return { ...rest, orderStatus: order.status, isSandbox: order.isSandbox, substitutionPreference: order.substitutionPreference, editable: (preparing as readonly string[]).includes(vendor.status) && (openOrder as readonly string[]).includes(order.status),
      proposals: substitutions.map(row => shownProposal(row, now)) };
  }

  /** The shop's lines, its proposals and the branch's sellable products to choose a replacement from. */
  async shopView(user: Principal, vendorOrderId: string) {
    const scope: Prisma.VendorBranchWhereInput = user.role === 'MERCHANT' ? { members: { some: { userId: user.id } } } : user.role === 'ADMIN' ? { region: { members: { some: { userId: user.id } } } } : user.role === 'SUPER_ADMIN' ? {} : (() => { throw new ForbiddenException(); })();
    const found = await this.db.vendorOrder.findFirst({ where: { id: vendorOrderId, branch: scope }, select: { branchId: true } });
    if (!found) throw new NotFoundException();
    const view = await this.shopRead(this.db, vendorOrderId);
    const alternatives = view.editable ? await this.db.product.findMany({ where: { branchId: found.branchId, isApproved: true, isAvailable: true, stockQuantity: { gt: 0 }, ...canReplace }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 200,
      select: { id: true, name: true, pricePiasters: true, stockQuantity: true } }) : [];
    return { ...view, alternatives };
  }

  private async customerRead(db: Tx, orderId: string) {
    const order = await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, status: true, version: true, isSandbox: true, substitutionPreference: true, productsTotalPiasters: true, deliveryFeePiasters: true,
      vendorOrders: { orderBy: { id: 'asc' }, select: { id: true, status: true, itemTotalPiasters: true, shopDiscountPiasters: true, branch: { select: { label: true, vendor: { select: { name: true } } } }, items: { orderBy: { id: 'asc' }, select: itemView } } },
      substitutions: { orderBy: { createdAt: 'desc' }, select: proposalView } } });
    const now = new Date();
    const open = order.vendorOrders.filter(v => !['CANCELLED', 'RETURNED'].includes(v.status));
    return { ...order, toPayPiasters: livePayable(order.status, open, order.deliveryFeePiasters), substitutions: order.substitutions.map(row => shownProposal(row, now)) };
  }

  /** The customer's order lines, history and proposals; regional staff may read the same. */
  async customerView(user: Principal, orderId: string) {
    if (user.role === 'CUSTOMER') await currentCustomer(this.db, user);
    else if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException();
    if (!await this.db.order.findFirst({ where: { AND: [{ id: orderId }, masterOrderScope(user)] }, select: { id: true } })) throw new NotFoundException();
    return this.customerRead(this.db, orderId);
  }
}

const key = (r: AuthRequest) => r.headers['idempotency-key'];

@Controller('api')
export class SubstitutionsController {
  constructor(private readonly substitutions: SubstitutionsService) {}
  @Get('vendor-orders/:id/substitutions') @Header('Cache-Control', 'no-store') shopView(@Req() r: AuthRequest, @Param('id') id: string) { return this.substitutions.shopView(r.principal, id); }
  @Post('vendor-orders/:id/substitutions') @Header('Cache-Control', 'no-store') propose(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.substitutions.propose(r.principal, id, key(r), b); }
  @Get('orders/:id/substitutions') @Header('Cache-Control', 'no-store') customerView(@Req() r: AuthRequest, @Param('id') id: string) { return this.substitutions.customerView(r.principal, id); }
  @Post('substitutions/:id/decision') @Header('Cache-Control', 'no-store') decide(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.substitutions.decide(r.principal, id, key(r), b); }
}
