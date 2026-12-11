import { ServiceUnavailableException } from '@nestjs/common';
import { assertLiveRegion, liveCodRegions, LiveCodRules } from '../cod/live-config';

/**
 * Personal rides (مشوار شخصي, docs/production/PERSONAL_RIDE.md): a customer asks for a Rider to take them from a
 * pickup point to a destination and pays the fare in cash. Off unless the owner turns it on, region by region.
 *
 * - LIVE_RIDE_REGIONS: comma-separated region IDs where rides may be asked for. Empty (the default) means none: every
 *   ride route answers 503 and the rest of the API behaves exactly as before.
 * - A ride region must also be a real-order region (LIVE_COD_REGIONS): the fare and the commission are written to the
 *   same cash ledger and follow the same money rules (LIVE_COD_MAX_ORDER_PIASTERS caps a fare).
 * - A region also needs a ride tariff for the vehicle (set by staff in the portal); there is no default fare.
 */
type Env = Record<string, string | undefined>;
const regionId = /^[a-z0-9]{20,40}$/;

export function liveRideRegions(env: Env = process.env): string[] {
  const raw = env.LIVE_RIDE_REGIONS?.trim() ?? '';
  if (!raw) return [];
  const ids = raw.split(',').map(id => id.trim());
  if (ids.some(id => !regionId.test(id)) || ids.length > 50) throw new Error('LIVE_RIDE_REGIONS must be a comma-separated list of region IDs');
  return [...new Set(ids)];
}

/** Startup check (config.ts): a malformed list, or a ride region that is not a real-order region, stops the API. */
export function rideProblems(env: Env = process.env): string[] {
  let rides: string[] = [];
  try { rides = liveRideRegions(env); } catch (error) { return [(error as Error).message]; }
  if (!rides.length) return [];
  let live: string[] = [];
  try { live = liveCodRegions(env); } catch { return []; } // liveCodProblems reports that one
  return rides.every(id => live.includes(id)) ? [] : ['Every region in LIVE_RIDE_REGIONS must also be in LIVE_COD_REGIONS'];
}

export const isRideRegion = (region: string): boolean => { try { return liveRideRegions().includes(region); } catch { return false; } };

/** Throws 503 unless rides are open in this region and its money rules are set. */
export function assertRideRegion(region: string): LiveCodRules {
  if (!isRideRegion(region)) throw new ServiceUnavailableException('Personal rides are not open in this region');
  return assertLiveRegion(region);
}
