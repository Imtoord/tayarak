// «جرّب السعر» (design v5): the delivery fee of one trip with the tariff in the form, line by line. Pure: no network.
// The rule is the service's (apps/api/src/logistics/tariff-math.ts tariffPrice and src/domain/pricing.mjs):
import { keepArabic } from '../l10n/text.mjs';

// fee = max(minimum, base + started km × per km + (shops − 1) × per extra pickup); commission = fee × bps / 10000 down.

/** A typed number with its Arabic or Persian digits as Latin ones. */
const latin = text => String(text ?? '').trim().replace(/[٠-٩]/g, d => String(keepArabic('٠١٢٣٤٥٦٧٨٩').indexOf(d))).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0));
/** The distance typed in km ("3", "2.5", "٣") as whole metres, or null when it is not a distance. */
export function tripMeters(text) {
  const value = latin(text).replace(/[,،٫]/g, '.');
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(value)) return null;
  const meters = Math.round(Number(value) * 1000);
  return meters <= 200_000 ? meters : null;
}
/** How many shops the Rider collects from: 1 to 30. */
export const tripShops = text => { const value = Number(latin(text)); return Number.isInteger(value) && value >= 1 && value <= 30 ? value : null; };
/** What a comparison with past orders was made for: the vehicle and the five numbers. When the draft changes, the old result is not shown under the new numbers. */
export const comparisonKey = (path, { basePiasters, perStartedKmPiasters, extraPickupPiasters, minPiasters, commissionBps }) => [path, basePiasters, perStartedKmPiasters, extraPickupPiasters, minPiasters, commissionBps].join('|');
/** Every line of the price, in piasters, for a tariff and a trip; null when the trip or the tariff is not whole. */
export function priceBreakdown(tariff, meters, shops) {
  const keys = ['basePiasters', 'perStartedKmPiasters', 'extraPickupPiasters', 'minPiasters'];
  if (!tariff || keys.some(key => !Number.isSafeInteger(tariff[key]) || tariff[key] < 0) || !Number.isSafeInteger(tariff.commissionBps) || tariff.commissionBps < 0 || tariff.commissionBps > 10000) return null;
  if (!Number.isSafeInteger(meters) || meters < 0 || !Number.isSafeInteger(shops) || shops < 1) return null;
  const billedKm = Math.ceil(meters / 1000), distance = billedKm * tariff.perStartedKmPiasters, extra = (shops - 1) * tariff.extraPickupPiasters;
  const raw = tariff.basePiasters + distance + extra, fee = Math.max(tariff.minPiasters, raw);
  if (!Number.isSafeInteger(fee)) return null;
  const commission = Number((BigInt(fee) * BigInt(tariff.commissionBps)) / 10000n);
  return { billedKm, base: tariff.basePiasters, distance, extraShops: shops - 1, extra, raw, minimumApplied: fee > raw, fee, commission, rider: fee - commission };
}
