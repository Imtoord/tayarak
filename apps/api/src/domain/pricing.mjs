/**
 * Pure illustrative tariff calculation. Do not use a client-provided distance
 * for a real quote. A trusted, server-side routing provider must supply meters.
 * All currency is represented in integer EGP piasters.
 */
const VEHICLES = new Set(['BICYCLE', 'MOTORCYCLE', 'TUKTUK', 'CAR']);

export function calculateDeliveryQuote({
  vehicleType,
  pickupStops,
  roadDistanceMeters,
  tariff,
}) {
  if (!VEHICLES.has(vehicleType)) throw new RangeError('Invalid vehicle type');
  if (!Number.isSafeInteger(pickupStops) || pickupStops < 1)
    throw new RangeError('pickupStops must be a positive integer');
  if (!Number.isSafeInteger(roadDistanceMeters) || roadDistanceMeters < 0)
    throw new RangeError('roadDistanceMeters must be a non-negative integer');
  if (!tariff || tariff.vehicleType !== vehicleType)
    throw new RangeError('Tariff vehicle mismatch');
  for (const key of ['basePiasters','perStartedKmPiasters','extraPickupPiasters','minPiasters']) {
    if (!Number.isSafeInteger(tariff[key]) || tariff[key] < 0)
      throw new RangeError(`Invalid ${key}`);
  }
  if (!Number.isSafeInteger(tariff.commissionBps) || tariff.commissionBps < 0 || tariff.commissionBps > 10000)
    throw new RangeError('Invalid commissionBps');
  // Explicit billing rule: round nonzero road meters up to a started km.
  const billedKm = Math.ceil(roadDistanceMeters / 1000);
  const extraPickups = pickupStops - 1;
  const fee = Math.max(tariff.minPiasters,
    tariff.basePiasters + billedKm * tariff.perStartedKmPiasters + extraPickups * tariff.extraPickupPiasters);
  if (!Number.isSafeInteger(fee)) throw new RangeError('Fee overflow');
  const platformCommissionPiasters = Number((BigInt(fee) * BigInt(tariff.commissionBps)) / 10000n);
  return {
    vehicleType,
    billedKm,
    pickupStops,
    roadDistanceMeters,
    tariffVersion: tariff.version,
    deliveryFeePiasters: fee,
    platformCommissionPiasters,
    riderEarningsPiasters: fee - platformCommissionPiasters,
  };
}
