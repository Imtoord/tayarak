import { ConflictException } from '@nestjs/common';

/**
 * A pharmacy's invoice lines ride in the customer's own basket and are collected with the rest of the order
 * (owner decision, 13 December 2026). The pharmacy is the seller and the platform carries and delivers, so a
 * pharmacy leg is a pickup stop like any shop: same rider, same fee over the whole route, one order.
 *
 * Nothing here reserves stock. The pharmacy wrote the invoice, which means it has the goods on its shelf; the
 * platform never holds or counts them.
 */

/** The branch fields a route and an order need, selected the same way wherever an invoice is read for delivery. */
export const invoiceBranchSelect = {
  id: true,
  label: true,
  latitude: true,
  longitude: true,
  readyInSeconds: true,
  isActive: true,
  vendor: { select: { name: true, isActive: true, category: true } },
  region: { select: { id: true, isActive: true } },
} as const;

export type InvoiceBranch = {
  id: string;
  label: string;
  latitude: unknown;
  longitude: unknown;
  readyInSeconds: number | null;
  isActive: boolean;
  vendor: { name: string; isActive: boolean; category: string };
  region: { id: string; isActive: boolean };
};

export type InvoiceForDelivery = {
  id: string;
  vendorId: string;
  branchId: string;
  regionId: string;
  status: string;
  needsPrescription: boolean;
  prescriptionKey: string | null;
  codeUsedAt: Date | null;
  branch: InvoiceBranch | null;
};

/**
 * A basket only takes a pharmacy's lines when that pharmacy can actually deliver into the basket's region: the
 * branch is open, the pharmacy is a live pharmacy, and its region is the basket's region and is itself active.
 * Refusing here is the point: the alternative is a code accepted now and a delivery that fails at the door.
 */
export function assertInvoiceDeliverable(invoice: InvoiceForDelivery, regionId: string): InvoiceBranch {
  const branch = invoice.branch;
  if (!branch || branch.id !== invoice.branchId) throw new ConflictException('The pharmacy branch on this invoice is missing');
  if (branch.region.id !== regionId || invoice.regionId !== regionId) throw new ConflictException('This pharmacy does not deliver to this basket region');
  if (!branch.region.isActive || !branch.isActive || !branch.vendor.isActive || branch.vendor.category !== 'PHARMACY') throw new ConflictException('This pharmacy is not taking orders');
  if (invoice.status !== 'REDEEMED' || !invoice.codeUsedAt) throw new ConflictException('This invoice code has not been redeemed');
  if (invoice.needsPrescription && !invoice.prescriptionKey) throw new ConflictException('A prescription must be attached to this invoice');
  return branch;
}

/** Lines as the basket carries them: the pharmacy's own words for the item and the price it charges for one. */
export type BasketInvoiceLine = { invoiceId: string; name: string; qty: number; unitPricePiasters: number; substituteFor: string | null };

export const invoiceGoods = (lines: BasketInvoiceLine[]): number => lines.reduce((total, line) => total + line.qty * line.unitPricePiasters, 0);

/**
 * What a pharmacy's line weighs, for the vehicle and the route. The invoice does not carry weight, so the pharmacy
 * may state it per line; when it does not, a modest default per unit is used and the cargo is GENERAL. A wrong
 * estimate only affects which vehicle fits: the pharmacy is the seller and it already holds the goods.
 */
export const pharmacyLineDefaults = { weightGrams: 250, volumeCm3: 750, cargoClass: 'GENERAL' } as const;
export type InvoiceLineCargo = { name: string; qty: number; unitPricePiasters: number; weightGrams?: number | null; volumeCm3?: number | null };
export function lineCargo(line: InvoiceLineCargo) {
  const weight = line.weightGrams && line.weightGrams > 0 ? line.weightGrams : pharmacyLineDefaults.weightGrams;
  const volume = line.volumeCm3 && line.volumeCm3 > 0 ? line.volumeCm3 : pharmacyLineDefaults.volumeCm3;
  return { weightGrams: weight, volumeCm3: volume, cargoClass: pharmacyLineDefaults.cargoClass };
}
