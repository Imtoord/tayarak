import { assertInvoiceDeliverable } from '../prescriptions/basket';
import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Principal } from '../identity/identity';
import { assertSandboxFinance } from '../finance/gate';
import { fundingDirections, fundingRails, fundingTermsVersion } from '../finance/funding-terms';
import { assertSandboxJourney } from '../logistics/sandbox-journey-gate';
import { integer, object, text } from '../validation';
import { available, cartInclude, checkedMoney, lineUnitPrice, productQty } from './cart';
import { assertBranchOrderable } from './hours';

export const checkoutReviewVersion = 'SANDBOX_CHECKOUT_REVIEW_V1';
export async function assertOwnedSandboxCheckout(db: Prisma.TransactionClient) {
  assertSandboxJourney(); assertSandboxFinance(true);
  let schema: string | null = null;
  try { schema = new URL(process.env.DATABASE_URL ?? '').searchParams.get('schema'); } catch { /* closed */ }
  if (process.env.CUSTOMER_SANDBOX_CHECKOUT_ENABLED !== 'true' || process.env.PHASE2_TEST_CHECKOUT !== 'true' ||
      !schema || !/^tayarak_finance_demo_[a-f0-9]{24}$/.test(schema)) throw new ServiceUnavailableException('Owned synthetic checkout disabled');
  const proof = await db.$queryRaw<{ schema: string; nonce: string | null }[]>`SELECT current_schema() AS schema, obj_description(oid, 'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=current_schema()`;
  if (proof.length !== 1 || proof[0].schema !== schema || !/^tayarak-owned-finance-lab:[a-f0-9]{64}$/.test(proof[0].nonce ?? '')) throw new ServiceUnavailableException('Owned synthetic checkout context required');
}

export function sandboxQuoteId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z0-9]{20,40}$/.test(value)) throw new BadRequestException('Exact quoteId required');
  return value;
}
export async function sandboxQuoteDestination(db: Prisma.TransactionClient, user: Principal, quoteId: string) {
  const quote = await db.deliveryQuote.findFirst({ where: { id: quoteId, customerId: user.id } });
  if (!quote) throw new NotFoundException();
  if (!quote.isMock) throw new ServiceUnavailableException('Synthetic quote required');
  if (!quote.snapshot || typeof quote.snapshot !== 'object' || Array.isArray(quote.snapshot)) throw new ConflictException('Quote destination unavailable; requote');
  const value = quote.snapshot as unknown as { destination?: { destinationText?: unknown; lat?: unknown; lng?: unknown } };
  const d = value.destination;
  if (!d || typeof d.destinationText !== 'string' || !d.destinationText || typeof d.lat !== 'number' || !Number.isFinite(d.lat) || Math.abs(d.lat) > 90 || typeof d.lng !== 'number' || !Number.isFinite(d.lng) || Math.abs(d.lng) > 180) throw new ConflictException('Quote destination unavailable; requote');
  return { destinationText: d.destinationText, destinationLat: d.lat, destinationLng: d.lng };
}

type CartData = Prisma.CartGetPayload<{ include: typeof cartInclude }>;
export function checkoutBranches(cart: CartData) {
  const groups = new Map<string, { branchId: string; branchLabel: string; vendorName: string; goodsPiasters: number; funded: boolean }>();
  for (const line of cart.items) {
    const p = line.product;
    assertBranchOrderable(p.branch);
    const unit = lineUnitPrice(line);
    if (!available(p, productQty(cart, p.id), cart.regionId) || unit === null || unit !== line.observedUnitPricePiasters) throw new ConflictException('Cart products changed; review again');
    const branch = groups.get(p.branchId) ?? { branchId: p.branchId, branchLabel: p.branch.label, vendorName: p.branch.vendor.name, goodsPiasters: 0, funded: true };
    branch.goodsPiasters = checkedMoney(branch.goodsPiasters + checkedMoney(unit * line.qty)); groups.set(p.branchId, branch);
  }
  // Pharmacy lines are part of the same review: the pharmacy is a seller in this basket and its branch a pickup stop.
  // Its goods are never funded through the platform (the database refuses it, by design): the customer settles the
  // pharmacy directly, so this leg carries no funding consent.
  for (const line of cart.invoiceLines) {
    const branch = assertInvoiceDeliverable(line.invoice, cart.regionId);
    const group = groups.get(branch.id) ?? { branchId: branch.id, branchLabel: branch.label, vendorName: branch.vendor.name, goodsPiasters: 0, funded: false };
    group.goodsPiasters = checkedMoney(group.goodsPiasters + checkedMoney(line.unitPricePiasters * line.qty)); groups.set(branch.id, group);
  }
  return [...groups.values()];
}
export const checkoutFundingOptions = () => Object.entries(fundingRails).map(([mode, rail]) => ({ mode, rail, ...fundingDirections[mode] }));
export type CheckoutFundingChoice = { branchId: string; mode: string; rail: string; expectedGoodsPiasters: number };
export function checkoutChoices(input: Record<string, unknown>): CheckoutFundingChoice[] {
  if (input.reviewVersion !== checkoutReviewVersion || input.termsVersion !== fundingTermsVersion || input.consent !== true || !Array.isArray(input.branches) || !input.branches.length) throw new BadRequestException('Exact synthetic checkout/funding terms and consent required');
  const seen = new Set<string>();
  return input.branches.map(raw => {
    const row = object(raw, ['branchId','mode','rail','expectedGoodsPiasters']);
    const branchId = text(row.branchId, 'branchId', 64), mode = text(row.mode, 'mode', 40), rail = text(row.rail, 'rail', 40);
    if (!Object.hasOwn(fundingRails, mode) || fundingRails[mode] !== rail || seen.has(branchId)) throw new BadRequestException('Unique branches and exact funding rails required');
    seen.add(branchId);
    return { branchId, mode, rail, expectedGoodsPiasters: integer(row.expectedGoodsPiasters, 'expectedGoodsPiasters') };
  });
}
export function matchCheckoutChoices(cart: CartData, choices: CheckoutFundingChoice[]) {
  // A pharmacy leg is settled directly with the pharmacy, so it asks for no funding direction.
  const branches = checkoutBranches(cart).filter(b => b.funded);
  if (branches.length !== choices.length || branches.some(b => !choices.some(c => c.branchId === b.branchId && c.expectedGoodsPiasters === b.goodsPiasters))) throw new ConflictException('Every current branch and exact goods consent required');
  return checkoutBranches(cart);
}
