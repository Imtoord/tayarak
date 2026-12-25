import { BadRequestException, ConflictException } from '@nestjs/common';
import { OrderFulfilment, Prisma } from '@prisma/client';
import { assertSwitchedOn } from '../management/region-services';

/**
 * «استلام من المحل» (owner, 15 December 2026; docs/production/SHOP_PICKUP.md). The customer collects a one-shop order
 * at the shop and pays the shop cash there. Nothing here moves or records money for the platform: no delivery price,
 * no fee or commission on one, no Rider and no cash ledger row (the database refuses the last two as well).
 */

/** The ready times a shop may promise when it accepts a pickup order, in minutes. */
export const pickupReadyMinutes = [10, 15, 20, 30, 45] as const;
/** The shop may cancel for "the customer did not come" this long after the goods were ready. */
export const noShowAfterMs = 2 * 3600_000;
/** The reason written on a no-show cancellation, in the shop's words. */
export const noShowReason = 'العميل ما جاش';

/** The checkout's choice; absent means delivery, as before. */
export function fulfilmentInput(value: unknown): OrderFulfilment {
  if (value === undefined || value === null || value === 'DELIVERY') return 'DELIVERY';
  if (value === 'PICKUP') return 'PICKUP';
  throw new BadRequestException('fulfilment must be DELIVERY or PICKUP');
}

/** A ready time is required when a shop accepts a pickup order, and refused on a delivered one (the quote sets it). */
export function readyMinutesInput(value: unknown, pickup: boolean): number | null {
  if (!pickup) {
    if (value !== undefined && value !== null) throw new BadRequestException('Only a pickup order takes a ready time');
    return null;
  }
  if (!pickupReadyMinutes.includes(value as typeof pickupReadyMinutes[number])) throw new BadRequestException(`readyInMinutes must be one of ${pickupReadyMinutes.join(', ')}`);
  return value as number;
}

export async function assertPickupOpen(db: Parameters<typeof assertSwitchedOn>[0], regionId: string) {
  await assertSwitchedOn(db, regionId, 'SHOP_PICKUP', 'Pickup from the shop is not open in this region');
}

/** Pickup is offered only for a cart from one shop branch; the shop's address becomes the order's place. */
export function pickupPlace(branches: { id: string; addressText: string | null; latitude: Prisma.Decimal | number; longitude: Prisma.Decimal | number }[]) {
  const unique = [...new Map(branches.map(b => [b.id, b])).values()];
  if (unique.length !== 1) throw new ConflictException('Pickup is only for an order from one shop');
  const [branch] = unique;
  return { destinationText: branch.addressText?.trim() || 'Shop pickup', destinationLat: Number(branch.latitude), destinationLng: Number(branch.longitude) };
}

/** When the shop may cancel for "the customer did not come": two hours after the later of its promise and its ready mark. */
export function noShowOpensAt(vendor: { expectedReadyAt: Date | null; readyAt: Date | null }): Date | null {
  if (!vendor.readyAt) return null;
  const from = Math.max(vendor.readyAt.valueOf(), vendor.expectedReadyAt?.valueOf() ?? 0);
  return new Date(from + noShowAfterMs);
}

/** What the customer's screens show for a pickup order: where to go, when, and the map point. Null for a delivery. */
export function pickupView(order: { fulfilment: OrderFulfilment }, vendor?: { status: string; expectedReadyAt: Date | null; readyAt: Date | null; branch: { label: string; addressText: string | null; latitude: Prisma.Decimal | number; longitude: Prisma.Decimal | number; vendor: { name: string } } }) {
  if (order.fulfilment !== 'PICKUP' || !vendor) return null;
  const b = vendor.branch;
  return { shopName: b.vendor.name, branchLabel: b.label, addressText: b.addressText ?? '', latitude: Number(b.latitude), longitude: Number(b.longitude),
    readyBy: vendor.expectedReadyAt, readyAt: vendor.readyAt, status: vendor.status, paymentAt: 'SHOP' as const };
}

/** The customer cancels a pickup order alone only until the shop accepts it, like a delivery before preparation. */
export function customerMayCancelPickup(order: { fulfilment: OrderFulfilment; vendorOrders: { status: string }[] }) {
  return order.fulfilment !== 'PICKUP' || order.vendorOrders.every(v => ['PENDING', 'CANCELLED'].includes(v.status));
}
