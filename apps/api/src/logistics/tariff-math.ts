import { checkedMoney } from '../commerce/cart';

/** The numbers a tariff version needs (PricingRule). */
export type TariffNumbers = { basePiasters: number; perStartedKmPiasters: number; extraPickupPiasters: number; minPiasters: number; commissionBps: number };

/**
 * The delivery fee and the platform's commission on it, in whole piasters (one rule for quotes and previews, P3-01):
 * fee = max(minimum, base + started km × per km + extra pickups × per pickup); commission = fee × bps / 10000, rounded
 * down. Same as src/domain/pricing.mjs and the portal's tariffExample.
 */
export function tariffPrice(tariff: TariffNumbers, meters: number, pickups: number): { fee: number; commission: number } {
  const fee = checkedMoney(Math.max(tariff.minPiasters, tariff.basePiasters + Math.ceil(meters / 1000) * tariff.perStartedKmPiasters + (pickups - 1) * tariff.extraPickupPiasters));
  return { fee, commission: Number(BigInt(fee) * BigInt(tariff.commissionBps) / 10000n) };
}
