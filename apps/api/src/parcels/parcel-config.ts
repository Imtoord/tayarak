import { ServiceUnavailableException } from '@nestjs/common';
import { ParcelSize } from '@prisma/client';
import { assertLiveRegion, LiveCodRules, liveCodRegions } from '../cod/live-config';

/**
 * Parcel delivery (docs/production/PARCELS.md). Off unless the owner names regions.
 *
 * - PARCEL_REGIONS: comma-separated region IDs where customers may send new parcels. Empty (the default) means none:
 *   the customer app keeps showing "not available yet" and every new-parcel route answers 503.
 * - A parcel is a real cash order, so each listed region must also be in LIVE_COD_REGIONS (with its money rules).
 *   Removing a region from PARCEL_REGIONS stops new parcels only; parcels already placed still finish.
 */
type Env = Record<string, string | undefined>;
const regionId = /^[a-z0-9]{20,40}$/;

export function parcelRegions(env: Env = process.env): string[] {
  const raw = env.PARCEL_REGIONS?.trim() ?? '';
  if (!raw) return [];
  const ids = raw.split(',').map(id => id.trim());
  if (ids.some(id => !regionId.test(id)) || ids.length > 50) throw new Error('PARCEL_REGIONS must be a comma-separated list of region IDs');
  return [...new Set(ids)];
}

/** Startup check (config.ts): a malformed list, or a parcel region where real cash orders are not open, stops the API. */
export function parcelProblems(env: Env = process.env): string[] {
  let regions: string[];
  try { regions = parcelRegions(env); } catch (error) { return [(error as Error).message]; }
  if (!regions.length) return [];
  let live: string[] = [];
  try { live = liveCodRegions(env); } catch { return []; } // reported by liveCodProblems
  const outside = regions.filter(id => !live.includes(id));
  return outside.length ? ['PARCEL_REGIONS may only name regions that are also in LIVE_COD_REGIONS'] : [];
}

/** Throws 503 unless new parcels may be sent from this region; returns the region's real-order money rules. */
export function assertParcelRegion(region: string): LiveCodRules {
  let regions: string[];
  try { regions = parcelRegions(); } catch { throw new ServiceUnavailableException('Parcels are not configured correctly'); }
  if (!regions.includes(region)) throw new ServiceUnavailableException('Parcel delivery is not open in this region');
  return assertLiveRegion(region);
}

export const isParcelRegion = (region: string): boolean => { try { return parcelRegions().includes(region); } catch { return false; } };

/** Size bands the customer picks from. Weight and volume are the upper bound of each band, used for vehicle capacity. */
export const parcelSizes: Record<ParcelSize, { weightGrams: number; volumeCm3: number }> = {
  SMALL: { weightGrams: 3_000, volumeCm3: 15_000 },
  MEDIUM: { weightGrams: 8_000, volumeCm3: 45_000 },
  LARGE: { weightGrams: 20_000, volumeCm3: 100_000 },
};
/** Parcels travel as general cargo: a vehicle policy must allow GENERAL for parcels to be offered on it. */
export const parcelCargoClass = 'GENERAL';
/** Wrong handover codes before the code locks and support must unlock it. */
export const parcelCodeTries = 5;
