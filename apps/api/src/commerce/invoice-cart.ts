import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isLiveRegion } from '../cod/live-config';
import { switchedOff } from '../management/region-services';
import { assertBranchOrderable, hoursInclude, openState, orderable } from './hours';

/**
 * A pharmacy's invoice inside the normal cart (docs/production/PHARMACY_INVOICES.md): one line beside the other shops'
 * products, always whole, at the total the pharmacy wrote. The conversation side is chat/pharmacy-invoices.ts.
 *
 * Closed by default twice: PHARMACY_INVOICES_ENABLED=true on the server, and the region's PHARMACY_INVOICES switch.
 * It also needs what it works inside: pharmacy chat, chat, and real shop orders in that region.
 */
export const pharmacyInvoicesEnabled = () => process.env.PHARMACY_INVOICES_ENABLED === 'true';
type Db = { regionServiceSwitch: Prisma.TransactionClient['regionServiceSwitch'] };
export async function pharmacyInvoicesOpen(db: Db, regionId: string): Promise<boolean> {
  if (!pharmacyInvoicesEnabled() || process.env.LIVE_CHAT_ENABLED !== 'true' || !isLiveRegion(regionId)) return false;
  for (const service of ['PHARMACY_INVOICES', 'PHARMACY_CHAT', 'CHAT', 'SHOP_ORDERS'] as const) if (await switchedOff(db, regionId, service)) return false;
  return true;
}
export const invoicesClosed = 'Pharmacy invoices are not open in this region';

/** What the Rider carries for one invoice: a small sealed bag. Medicines have no catalog weight, so every one counts the same. */
export const invoiceCargo = { weightGrams: 500, volumeCm3: 2000, cargoClass: 'GENERAL' } as const;
/** The order line's name, for everybody who sees the order. Never a medicine. */
export const invoiceLineName = (number: string) => `طلب صيدلية ${number}`;

export const cartInvoices = { orderBy: { id: 'asc' as const }, include: { lines: { where: { unavailable: false }, select: { position: true } }, branch: { include: { vendor: true, region: { select: { id: true, name: true, slug: true, isActive: true, createdAt: true } }, ...hoursInclude } } } } satisfies Prisma.Cart$invoicesArgs;
export type CartInvoice = Prisma.PharmacyInvoiceGetPayload<typeof cartInvoices>;

/** The pharmacy's own state; the switches are checked apart (they are not part of the row). */
export function invoiceUsable({ status, branch }: Pick<CartInvoice, 'status' | 'branch'>, regionId: string, now = new Date()): boolean {
  return status === 'SENT' && branch.isActive && branch.vendor.isActive && branch.vendor.category === 'PHARMACY' && branch.region.isActive && branch.regionId === regionId && orderable(branch, now);
}
/** Refuses a cart whose invoices cannot be ordered now, with the reason. A cart without one passes untouched. */
export async function assertInvoicesOrderable(db: Db, cart: { regionId: string; invoices: CartInvoice[] }): Promise<void> {
  if (!cart.invoices.length) return;
  if (!await pharmacyInvoicesOpen(db, cart.regionId)) throw new ServiceUnavailableException(invoicesClosed);
  for (const invoice of cart.invoices) {
    assertBranchOrderable(invoice.branch);
    if (!invoiceUsable(invoice, cart.regionId)) throw new ConflictException('A pharmacy invoice in the cart is not available now; remove it');
  }
}
/** Only real orders carry an invoice; the synthetic checkouts refuse it. */
export function refuseInvoices(cart: { invoices: unknown[] }): void {
  if (cart.invoices.length) throw new ConflictException('Pharmacy invoices are only for real orders');
}
/** In the cart without the medicines' names: the customer opens the invoice itself to read them. */
export const cartInvoiceView = (invoice: CartInvoice, regionId: string) => ({ id: invoice.id, number: invoice.number, branchId: invoice.branchId, branchLabel: invoice.branch.label, vendorName: invoice.branch.vendor.name,
  medicineCount: invoice.lines.length, totalPiasters: invoice.totalPiasters, available: invoiceUsable(invoice, regionId), branchOpenNow: openState(invoice.branch).open, nextOpensAt: openState(invoice.branch).nextOpensAt });

type Branches<B> = { items: { product: { branch: B } }[]; invoices: { branch: B }[] };
export const cartEmpty = (cart: { items: unknown[]; invoices: unknown[] }) => !cart.items.length && !cart.invoices.length;
/** Every shop of the cart once, products and invoices together. */
export function cartBranches<B extends { id: string }>(cart: Branches<B>): B[] {
  return [...new Map([...cart.items.map(i => i.product.branch), ...cart.invoices.map(i => i.branch)].map(b => [b.id, b])).values()];
}
