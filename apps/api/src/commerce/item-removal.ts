import { BadRequestException, Body, ConflictException, Controller, Header, Injectable, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { requestOrigin } from '../request-context';
import { integer, object, text } from '../validation';
import { currentCustomer } from './access';
import { checkedMoney } from './cart';
import { emitOrderNotice } from './order-notices';
import { refuseVendorOrder } from './orders';
import { customerMayCancelPickup } from './pickup';
import { canRequestCancellation, expireDueSubstitutions, livePayable } from './substitution-rules';
import { editableShopOrder, openOrder, preparing } from './substitutions';

/**
 * The customer takes an item out of a placed real order (owner, 17 December 2026; docs/production/ORDER_ITEM_REMOVAL.md).
 * Example: rice and vegetables were ordered, the rice ran out, the customer keeps only the vegetables.
 *
 * - Real shop orders only (delivery and pickup), never a sandbox one. Allowed while that shop's part is PENDING, ACCEPTED or
 *   PREPARING and the order is open: the same window and checks as a shop's substitution (editableShopOrder). From READY
 *   on, once a Rider recorded cash for the part, or while the order is being cancelled or is finished, the answer is 409.
 * - A whole line, or fewer units of it (`qty`, default: all that is left). The line stays as history: its removedQty
 *   grows, like a substitution's removal, so every screen already shows it struck out.
 * - The units go back on the shelf once (only when the order holds stock: a scheduled order may not), the shop and order
 *   goods totals are recomputed, and the delivery fee and the commission stay as quoted: the route did not change.
 *   Nothing is paid, refunded or recorded as cash here.
 * - The last unit of a shop's part closes that part through the shop refusal path (refuseVendorOrder), and the whole
 *   order with it when no other shop is left. Emptying the whole order is a cancellation, so it follows the customer's
 *   cancellation rule: never on a pickup order the shop already accepted.
 * - A discounted order keeps its products until the discount accounting rules (D12) exist.
 * - The shop of that part and the assigned Rider are told (ORDER_ITEM_REMOVED, in the app and by push). Audit row
 *   ORDER_ITEM_REMOVED. Idempotency-Key and the shop part's version, under the parent order's row lock.
 */
const removeLimit = new AttemptLimit('order:item-removal', 30, 'Too many changes; wait a minute');
const effective = (item: { qty: number; removedQty: number }) => item.qty - item.removedQty;
type Tx = Prisma.TransactionClient;

/** Whether the customer's screens offer the remove action on a shop part (the service checks everything again). */
export function itemsRemovable(order: { status: string; isSandbox?: boolean; goodsDiscountPiasters?: number }, vendor: { status: string }) {
  return !order.isSandbox && !order.goodsDiscountPiasters && (openOrder as readonly string[]).includes(order.status) && (preparing as readonly string[]).includes(vendor.status);
}

@Injectable()
export class ItemRemovalService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  async remove(user: Principal, orderId: string, itemId: string, key: unknown, body: unknown) {
    text(orderId, 'orderId', 64); text(itemId, 'itemId', 64);
    const input = object(body, ['qty', 'expectedVersion']);
    const expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    const qty = input.qty === undefined || input.qty === null ? null : integer(input.qty, 'qty', 1);
    await currentCustomer(this.db, user);
    await removeLimit.hit(this.db, user.id);
    return this.mutations.run(user, key, `live:order:${orderId}:item:${itemId}:removal`, body, async tx => {
      await currentCustomer(tx, user);
      const mine = await tx.order.findFirst({ where: { id: orderId, customerId: user.id, isSandbox: false, kind: 'STORE', ride: null }, select: { id: true } });
      if (!mine) throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const found = await tx.orderItem.findFirst({ where: { id: itemId, vendorOrder: { orderId } }, select: { vendorOrderId: true } });
      if (!found) throw new NotFoundException();
      await expireDueSubstitutions(tx, found.vendorOrderId);
      const vendor = await editableShopOrder(tx, found.vendorOrderId);
      if (vendor.version !== expectedVersion) throw new ConflictException('This shop order changed; reload');
      const order = vendor.order;
      if (order.goodsDiscountPiasters > 0 || order.deliveryDiscountPiasters > 0) throw new ConflictException('A discounted order keeps its products; contact support');
      const line = vendor.items.find(item => item.id === itemId)!;
      const remaining = effective(line);
      if (remaining < 1) throw new ConflictException('This item is already out of the order');
      const removing = qty ?? remaining;
      if (removing > remaining) throw new BadRequestException('qty is more than what is left on this line');
      const leftInShop = vendor.items.reduce((sum, item) => sum + effective(item), 0) - removing;
      const others = await tx.vendorOrder.count({ where: { orderId, id: { not: vendor.id }, status: { notIn: ['CANCELLED', 'RETURNED'] } } });
      const emptiesOrder = leftInShop === 0 && others === 0;
      if (emptiesOrder) {
        const all = await tx.vendorOrder.findMany({ where: { orderId }, select: { status: true } });
        // Nothing left at all is a cancellation: the customer may only do it where they may cancel alone.
        if (!canRequestCancellation(order.status) || !customerMayCancelPickup({ fulfilment: order.fulfilment, vendorOrders: all })) throw new ConflictException('This is the last item and the shop already accepted the order; contact the shop or support to cancel');
      }
      // A change the shop proposed for this line no longer applies once the customer changed it.
      for (const p of await tx.substitutionProposal.findMany({ where: { orderItemId: line.id, status: 'PENDING' }, select: { id: true, version: true } })) {
        const closed = await tx.substitutionProposal.updateMany({ where: { id: p.id, status: 'PENDING', version: p.version }, data: { status: 'CANCELLED', decidedAt: new Date(), decidedById: user.id, version: { increment: 1 } } });
        if (closed.count === 1) await tx.substitutionEvent.create({ data: { proposalId: p.id, action: 'CANCELLED', actorId: user.id, actorRole: user.role } });
      }
      const marked = await tx.orderItem.updateMany({ where: { id: line.id, removedQty: line.removedQty }, data: { removedQty: { increment: removing } } });
      if (marked.count !== 1) throw new ConflictException('This item changed; reload');
      // Back on the shelf once: removedQty only grows, and a refusal or return restocks only qty - removedQty.
      if (line.productId && order.stockReserved) await tx.product.update({ where: { id: line.productId }, data: { stockQuantity: { increment: removing }, version: { increment: 1 } } });
      const shopTotal = await this.shopTotal(tx, vendor.id);
      const bumped = await tx.vendorOrder.updateMany({ where: { id: vendor.id, version: vendor.version }, data: { itemTotalPiasters: shopTotal, version: { increment: 1 } } });
      if (bumped.count !== 1) throw new ConflictException('This shop order changed; reload');
      const shops = await tx.vendorOrder.findMany({ where: { orderId }, select: { itemTotalPiasters: true } });
      await tx.order.update({ where: { id: orderId }, data: { productsTotalPiasters: shops.reduce((sum, s) => checkedMoney(sum + s.itemTotalPiasters), 0), version: { increment: 1 } } });
      // Told before a refusal can close the order, which ends the Rider's assignment.
      await emitOrderNotice(tx, orderId, 'ORDER_ITEM_REMOVED', `item-removed:${line.id}:${line.removedQty + removing}`, vendor.id);
      if (leftInShop === 0) await refuseVendorOrder(tx, user, orderId, vendor.id, 'The customer removed every item of this shop order');
      const after = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true, productsTotalPiasters: true, deliveryFeePiasters: true, vendorOrders: { select: { id: true, status: true, itemTotalPiasters: true } } } });
      const shop = after.vendorOrders.find(v => v.id === vendor.id)!;
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'ORDER_ITEM_REMOVED', entityKind: 'VendorOrder', entityId: vendor.id,
        detailJson: { orderId, orderItemId: line.id, removedQty: removing, leftOnLine: remaining - removing, restocked: !!line.productId && order.stockReserved, shopGoodsBeforePiasters: vendor.itemTotalPiasters, shopGoodsAfterPiasters: shopTotal, shopCancelled: shop.status === 'CANCELLED', orderCancelled: after.status === 'CANCELLED' } } });
      const open = after.vendorOrders.filter(v => !['CANCELLED', 'RETURNED'].includes(v.status));
      return { orderId, vendorOrderId: vendor.id, orderItemId: line.id, removedQty: removing, leftOnLine: remaining - removing, shopStatus: shop.status, shopGoodsPiasters: shop.itemTotalPiasters,
        orderStatus: after.status, productsTotalPiasters: after.productsTotalPiasters, deliveryFeePiasters: after.deliveryFeePiasters, toPayPiasters: livePayable(after.status, open, order.fulfilment === 'PICKUP' ? 0 : after.deliveryFeePiasters) };
    });
  }

  private async shopTotal(tx: Tx, vendorOrderId: string) {
    const lines = await tx.orderItem.findMany({ where: { vendorOrderId }, select: { qty: true, removedQty: true, unitPricePiasters: true } });
    return lines.reduce((sum, line) => checkedMoney(sum + checkedMoney(effective(line) * line.unitPricePiasters)), 0);
  }
}

@Controller('api/live')
export class ItemRemovalController {
  constructor(private readonly removal: ItemRemovalService) {}
  @Post('orders/:id/items/:itemId/removal') @Header('Cache-Control', 'no-store') remove(@Req() r: AuthRequest, @Param('id') id: string, @Param('itemId') itemId: string, @Body() b: unknown) {
    return this.removal.remove(r.principal, id, itemId, r.headers['idempotency-key'], b);
  }
}
