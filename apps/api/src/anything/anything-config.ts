import { ServiceUnavailableException } from '@nestjs/common';
import { assertLiveRegion, LiveCodRules, liveCodRegions } from '../cod/live-config';

/**
 * "اطلب أي حاجة" (order anything), docs/production/ANYTHING_ORDERS.md. Off unless the owner turns it on, region by
 * region, and only where real cash-on-delivery orders are already open (LIVE_COD_REGIONS with its money rules).
 *
 * - ANYTHING_ORDERS_REGIONS: comma-separated region IDs. Empty (the default) means none: every route answers 503.
 * - ANYTHING_MAX_GOODS_PIASTERS: the most a Rider may spend on one request (owner decision D19, no default). Required
 *   while any region is listed.
 * - ANYTHING_UNPINNED_ROUTE_METERS: the distance priced when the customer names no shop on the map (D19, no default).
 *   Unset: the customer must pin where to buy.
 */
type Env = Record<string, string | undefined>;
const regionId = /^[a-z0-9]{20,40}$/;

export function anythingRegions(env: Env = process.env): string[] {
  const raw = env.ANYTHING_ORDERS_REGIONS?.trim() ?? '';
  if (!raw) return [];
  const ids = raw.split(',').map(id => id.trim());
  if (ids.some(id => !regionId.test(id)) || ids.length > 50) throw new Error('ANYTHING_ORDERS_REGIONS must be a comma-separated list of region IDs');
  return [...new Set(ids)];
}

function whole(env: Env, name: string, min: number, max: number): number | null {
  const raw = env[name]?.trim();
  if (!raw || !/^\d{1,12}$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}
export const anythingMaxGoods = (env: Env = process.env) => whole(env, 'ANYTHING_MAX_GOODS_PIASTERS', 100, 100_000_000);
export const anythingUnpinnedMeters = (env: Env = process.env) => whole(env, 'ANYTHING_UNPINNED_ROUTE_METERS', 100, 50_000);

/** Startup check (config.ts): names only the settings, never their values. */
export function anythingProblems(env: Env = process.env): string[] {
  let regions: string[];
  try { regions = anythingRegions(env); } catch (error) { return [(error as Error).message]; }
  const problems: string[] = [];
  const unpinned = env.ANYTHING_UNPINNED_ROUTE_METERS;
  if (unpinned !== undefined && unpinned.trim() !== '' && anythingUnpinnedMeters(env) === null) problems.push('ANYTHING_UNPINNED_ROUTE_METERS must be whole meters from 100 to 50000, or unset (the customer pins the shop)');
  const max = env.ANYTHING_MAX_GOODS_PIASTERS;
  if (max !== undefined && max.trim() !== '' && anythingMaxGoods(env) === null) problems.push('ANYTHING_MAX_GOODS_PIASTERS must be whole piasters from 100 to 100000000');
  if (!regions.length) return problems;
  if (anythingMaxGoods(env) === null && !problems.some(p => p.startsWith('ANYTHING_MAX_GOODS_PIASTERS'))) problems.push('ANYTHING_ORDERS_REGIONS is set, so ANYTHING_MAX_GOODS_PIASTERS must be set');
  let live: string[] = [];
  try { live = liveCodRegions(env); } catch { /* reported by liveCodProblems */ }
  if (regions.some(id => !live.includes(id))) problems.push('Every region in ANYTHING_ORDERS_REGIONS must also be in LIVE_COD_REGIONS');
  return problems;
}

/**
 * How long after delivery the customer may confirm or dispute the receipt in the app (docs/production/ANYTHING_ORDERS.md
 * "Receipt answer window"). After that the receipt counts as accepted for disputes; support can still help. It is
 * shorter than the receipt photos are kept (RETENTION_ANYTHING_RECEIPTS_DAYS, D19: 90 days), so a photo is never
 * cleared while the customer may still dispute it (scripts/retention.mjs).
 */
export const receiptAnswerDays = 7;
export const receiptAnswerUntil = (deliveredAt: Date | null): Date | null => deliveredAt ? new Date(deliveredAt.getTime() + receiptAnswerDays * 86_400_000) : null;

/** Why a request ended after the customer refused goods already bought (D19): the words both sides may read. Support's own note stays with staff. */
export const refusedGoods = 'Customer refused the bought goods';

export interface AnythingRules { live: LiveCodRules; maxGoodsPiasters: number; unpinnedMeters: number | null }

/** Throws 503 unless order-anything is open in this region with every rule set. */
export function assertAnythingRegion(region: string): AnythingRules {
  let regions: string[];
  try { regions = anythingRegions(); } catch { throw new ServiceUnavailableException('Order anything is not configured correctly'); }
  if (!regions.includes(region)) throw new ServiceUnavailableException('Order anything is not open in this region');
  const live = assertLiveRegion(region);
  const maxGoodsPiasters = anythingMaxGoods();
  if (maxGoodsPiasters === null) throw new ServiceUnavailableException('Order anything is not configured correctly');
  return { live, maxGoodsPiasters, unpinnedMeters: anythingUnpinnedMeters() };
}
