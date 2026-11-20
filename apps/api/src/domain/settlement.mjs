/**
 * Pure commission settlement helper. Only delivery fee contributes to platform
 * commission; product purchase value and merchant refunds are NOT commission.
 * Monetary amounts are integer EGP piasters.
 * This is a unit-tested arithmetic primitive, NOT a live ledger.
 */
export function calculateRiderTripSettlement({deliveryFeePiasters, commissionBps}) {
  if (!Number.isSafeInteger(deliveryFeePiasters) || deliveryFeePiasters < 0)
    throw new RangeError('Invalid delivery fee');
  if (!Number.isSafeInteger(commissionBps) || commissionBps < 0 || commissionBps > 10000)
    throw new RangeError('Invalid commission rate');
  const commission = BigInt(deliveryFeePiasters) * BigInt(commissionBps) / 10000n;
  const commissionPiasters = Number(commission);
  if (!Number.isSafeInteger(commissionPiasters)) throw new RangeError('Commission overflow');
  return Object.freeze({
    deliveryFeePiasters,
    commissionPiasters,
    riderNetDeliveryPiasters: deliveryFeePiasters - commissionPiasters,
  });
}
