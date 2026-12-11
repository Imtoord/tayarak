import { ServiceUnavailableException } from '@nestjs/common';
import { ParcelSize, VehicleType } from '@prisma/client';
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

/**
 * The sending rules (owner decision D17, 2026-12-11): the owner chose to follow what Uber (Connect/Courier), DiDi
 * (Entrega) and inDrive (Courier) publish. The comparison and sources are in PARCELS.md. The sender accepts this
 * version when placing a parcel; a change here gets a new version, and the apps show the rules the API sends.
 */
export const parcelPolicy = {
  version: '2026-12-11',
  /** Most a parcel's contents may be worth: EGP 5,000, about USD 100 (inDrive's cap; DiDi about USD 120). */
  maxValuePiasters: 500_000,
  /** Heaviest parcel on a bicycle or motorcycle (inDrive 10 kg; Uber Egypt 10 kg by scooter) and on anything else (inDrive 20 kg by car). */
  twoWheelMaxWeightGrams: 10_000,
  maxWeightGrams: 20_000,
  /** How long after delivery (or return) the sender may report a damaged or incomplete parcel (Uber: three business days). */
  claimHours: 72,
  /** What a failed delivery costs the sender: the trip back, priced as the trip there (Uber charges the sender for the return). */
  returnFee: 'SAME_AS_DELIVERY' as const,
  /** What may not be sent. The apps show the label for each key. */
  prohibited: ['PEOPLE_ANIMALS', 'WEAPONS', 'HAZARDOUS', 'DRUGS', 'ALCOHOL_TOBACCO', 'MEDICINES', 'MONEY', 'VALUABLES', 'OFFICIAL_DOCUMENTS', 'PERISHABLE_FOOD', 'FRAGILE', 'ILLEGAL', 'OBSCENE', 'ANIMAL_PRODUCTS'] as const,
  /** Why a Rider may refuse a parcel at pickup (Uber: "the driver may cancel"); the parcel is then cancelled at no cost. */
  refusals: ['PROHIBITED', 'NOT_SEALED', 'TOO_BIG', 'SENDER_ABSENT'] as const,
  /** What the sender may report after the trip. */
  claims: ['DAMAGED', 'MISSING_ITEMS', 'NOT_RECEIVED'] as const,
};
export type ParcelRefusal = typeof parcelPolicy.refusals[number];
export type ParcelClaim = typeof parcelPolicy.claims[number];
const twoWheelers: VehicleType[] = ['BICYCLE', 'MOTORCYCLE'];
/** The heaviest parcel a vehicle type may carry under the policy (a region's vehicle policy may set less). */
export const parcelWeightCap = (vehicle: VehicleType) => twoWheelers.includes(vehicle) ? parcelPolicy.twoWheelMaxWeightGrams : parcelPolicy.maxWeightGrams;

/** Size bands the customer picks from. Weight and volume are the upper bound of each band, used for vehicle capacity. */
export const parcelSizes: Record<ParcelSize, { weightGrams: number; volumeCm3: number }> = {
  SMALL: { weightGrams: 3_000, volumeCm3: 15_000 },
  MEDIUM: { weightGrams: 10_000, volumeCm3: 45_000 },
  LARGE: { weightGrams: 20_000, volumeCm3: 100_000 },
};
/** Parcels travel as general cargo: a vehicle policy must allow GENERAL for parcels to be offered on it. */
export const parcelCargoClass = 'GENERAL';
/** Wrong handover codes before the code locks and support must unlock it. */
export const parcelCodeTries = 5;
