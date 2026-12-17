/**
 * Expanding search (owner, 16 December 2026): an order or a ride goes to the nearest Riders first. The circle starts at
 * the region's «دايرة البحث في الأول» and grows by «الدايرة بتكبر» every «كل قد إيه» seconds up to «أكبر دايرة بحث»
 * (VehiclePolicy.search*). Only the time since the search started decides it, so a restart simply resumes.
 * Used by shop orders and parcels (dispatch.ts, centre: the pickup points) and personal rides (rides.ts, centre: the
 * customer's pickup point).
 */
export interface SearchPolicy { searchStartMeters: number; searchStepMeters: number; searchStepSeconds: number; searchMaxMeters: number }

export const searchRadius = (p: SearchPolicy, elapsedMs: number) =>
  Math.min(p.searchMaxMeters, p.searchStartMeters + p.searchStepMeters * Math.floor(Math.max(0, elapsedMs) / (p.searchStepSeconds * 1000)));
/** How long the circle grows before it reaches its largest size. */
export const growthMs = (p: SearchPolicy) => Math.ceil(Math.max(0, p.searchMaxMeters - p.searchStartMeters) / p.searchStepMeters) * p.searchStepSeconds * 1000;
/** The one-second loop keeps looking a little after the last step, for a late tick. */
export const growMarginMs = 5000;
/** The defaults of the migration; the portal changes them per region and vehicle. */
export const searchDefaults: SearchPolicy = { searchStartMeters: 1000, searchStepMeters: 1000, searchStepSeconds: 1, searchMaxMeters: 15_000 };
/** Rejects settings that would never reach anyone or grow for hours. */
export const unsafeSearch = (p: SearchPolicy) =>
  p.searchStartMeters < 100 || p.searchStartMeters > 50_000 || p.searchStepMeters < 1 || p.searchStepMeters > 50_000 || p.searchStepSeconds < 1 || p.searchStepSeconds > 600
  || p.searchMaxMeters < p.searchStartMeters || p.searchMaxMeters > 50_000 || growthMs(p) > 3_600_000;

/** Straight-line metres (haversine). Only a first filter: the road decides the order. */
export function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * An automatic offer does not run out (owner, 16 December 2026): it stays until a Rider accepts, the Rider says no, the
 * order is cancelled or staff take over. The column still needs a time, so it is set about ten years ahead; each new
 * offer gets its own time, so a Rider offered again is notified again. Staff's own offer keeps offerTtlSeconds.
 */
export const openOfferMs = 3650 * 86_400_000;
