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
 * - Rides are offered to Riders only while LOGISTICS_DISPATCH_ENABLED=true, and the search runs on its own round every
 *   five seconds while DISPATCH_WORKER_ENABLED=true (the same two switches as shop orders).
 * - LIVE_RIDE_PICKUP_WAIT_MINUTES (1-60): how long a Rider waits at the pickup point before they may close the ride as
 *   "the customer did not come". No default: while unset a Rider cannot, and only the customer or staff cancel.
 * - LIVE_RIDE_SEARCH_MINUTES (1-120): how long a ride may search for a Rider before it is cancelled by the system. No
 *   default: while unset a ride keeps searching and staff are asked to step in.
 */
type Env = Record<string, string | undefined>;
const regionId = /^[a-z0-9]{20,40}$/;

const limits = { LIVE_RIDE_PICKUP_WAIT_MINUTES: 60, LIVE_RIDE_SEARCH_MINUTES: 120 } as const;
function minutes(env: Env, name: keyof typeof limits): number | null {
  const raw = env[name]?.trim();
  if (!raw || !/^\d{1,3}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= limits[name] ? value : null;
}
/** Minutes a Rider waits at the pickup point before "the customer did not come"; null (unset) means never. */
export const ridePickupWaitMinutes = (env: Env = process.env) => minutes(env, 'LIVE_RIDE_PICKUP_WAIT_MINUTES');
/** Minutes a ride may search before the system cancels it; null (unset) means it keeps searching. */
export const rideSearchMinutes = (env: Env = process.env) => minutes(env, 'LIVE_RIDE_SEARCH_MINUTES');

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
  const bad = (['LIVE_RIDE_PICKUP_WAIT_MINUTES', 'LIVE_RIDE_SEARCH_MINUTES'] as const).filter(name => (env[name]?.trim() ?? '') !== '' && minutes(env, name) === null);
  if (bad.length) return bad.map(name => `${name} must be a whole number of minutes from 1 to ${limits[name]}, or unset`);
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
