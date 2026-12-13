import { ServiceUnavailableException } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';

/**
 * Real cash-on-delivery orders (roadmap F3). Everything here is off unless the owner turns it on, region by region.
 *
 * - LIVE_COD_REGIONS: comma-separated region IDs where real orders may be placed. Empty (the default) means none:
 *   every real-order route answers 503 and the API behaves exactly as before.
 * - The money rules are owner decisions (D4 in PRODUCTION_ROADMAP.md), so they have no defaults. While a region is
 *   allowed but a rule is missing or invalid, real orders answer 503 rather than guess:
 *   - LIVE_COD_MAX_ORDER_PIASTERS: the most a customer may owe the Rider for one order (goods plus fee);
 *   - LIVE_COD_MAX_OPEN_ORDERS: how many real orders one customer may have open at once;
 *   - LIVE_COD_SHOP_ACCEPT_MINUTES: how long a shop has to accept before support is alerted;
 *   - LIVE_COD_WEEK_START: the first day of a commission week, 0 (Sunday) to 6 (Saturday), Africa/Cairo time.
 */
type Env = Record<string, string | undefined>;

/**
 * Real orders that no longer use one of the customer's open places (LIVE_COD_MAX_OPEN_ORDERS). A disputed order was
 * delivered and paid for; support follows its request, and nothing about it is still on the way.
 */
export const endedOrderStatuses = ['DELIVERED', 'CANCELLED', 'DISPUTED'] satisfies OrderStatus[];
const regionId = /^[a-z0-9]{20,40}$/;

export function liveCodRegions(env: Env = process.env): string[] {
  const raw = env.LIVE_COD_REGIONS?.trim() ?? '';
  if (!raw) return [];
  const ids = raw.split(',').map(id => id.trim());
  if (ids.some(id => !regionId.test(id)) || ids.length > 50) throw new Error('LIVE_COD_REGIONS must be a comma-separated list of region IDs');
  return [...new Set(ids)];
}

function whole(env: Env, name: string, min: number, max: number): number | null {
  const raw = env[name]?.trim();
  if (!raw || !/^\d{1,12}$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

export interface LiveCodRules { maxOrderPiasters: number; maxOpenOrders: number; shopAcceptMinutes: number; weekStart: number }

/** The owner's money rules, or the names of the missing ones. */
export function liveCodRules(env: Env = process.env): { rules: LiveCodRules | null; missing: string[] } {
  const values = {
    maxOrderPiasters: whole(env, 'LIVE_COD_MAX_ORDER_PIASTERS', 100, 100_000_000),
    maxOpenOrders: whole(env, 'LIVE_COD_MAX_OPEN_ORDERS', 1, 20),
    shopAcceptMinutes: whole(env, 'LIVE_COD_SHOP_ACCEPT_MINUTES', 1, 240),
    weekStart: whole(env, 'LIVE_COD_WEEK_START', 0, 6),
  };
  const names: Record<keyof LiveCodRules, string> = { maxOrderPiasters: 'LIVE_COD_MAX_ORDER_PIASTERS', maxOpenOrders: 'LIVE_COD_MAX_OPEN_ORDERS', shopAcceptMinutes: 'LIVE_COD_SHOP_ACCEPT_MINUTES', weekStart: 'LIVE_COD_WEEK_START' };
  const missing = (Object.keys(values) as (keyof LiveCodRules)[]).filter(key => values[key] === null).map(key => names[key]);
  return { rules: missing.length ? null : values as LiveCodRules, missing };
}

/** Startup check (config.ts): a malformed list or a region without its rules stops the API, naming only the settings. */
export function liveCodProblems(env: Env = process.env): string[] {
  let regions: string[] = [];
  try { regions = liveCodRegions(env); } catch (error) { return [(error as Error).message]; }
  if (!regions.length) return [];
  const { missing } = liveCodRules(env);
  return missing.length ? [`LIVE_COD_REGIONS is set, so these must be set to valid values: ${missing.join(', ')}`] : [];
}

/** Throws 503 unless real orders are allowed in this region and every rule is set. */
export function assertLiveRegion(region: string): LiveCodRules {
  let regions: string[];
  try { regions = liveCodRegions(); } catch { throw new ServiceUnavailableException('Real orders are not configured correctly'); }
  if (!regions.includes(region)) throw new ServiceUnavailableException('Real orders are not open in this region');
  const { rules } = liveCodRules();
  if (!rules) throw new ServiceUnavailableException('Real orders are not configured correctly');
  return rules;
}

export const isLiveRegion = (region: string): boolean => { try { return liveCodRegions().includes(region); } catch { return false; } };
