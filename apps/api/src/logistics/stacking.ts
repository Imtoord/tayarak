/**
 * How many orders one rider may carry at once.
 *
 * The vehicle policy is the base: a motorcycle in a region is allowed a number the owner sets, and a single
 * rider can be given a lower override. That number alone is not a safety rule, because it says nothing about
 * how busy the region is: three orders each are fine on a quiet afternoon and a promise broken three times at
 * dinner. So the cap also reads the region's load, and tightens when the region is under strain.
 *
 * Density is the orders waiting per rider online. At two or more per rider, a second order on a route is only
 * allowed if the policy allows two. At three or more, nobody stacks: one order delivered well beats three
 * delivered late, and the rider is the person who pays for the difference.
 */
export type RegionLoad = { activeOrders: number; onlineRiders: number };

export const busyDensity = 2;
export const strainedDensity = 3;

export function regionDensity(load: RegionLoad): number {
  return load.activeOrders / Math.max(1, load.onlineRiders);
}

/** The cap in force right now: the policy's own number, lowered by the rider's override and by the region's load. */
export function stackCap(policyMaxOrders: number, riderOverride: number | null, load: RegionLoad): number {
  const base = Math.max(1, riderOverride ?? policyMaxOrders);
  const density = regionDensity(load);
  if (density >= strainedDensity) return 1;
  if (density >= busyDensity) return Math.min(base, 2);
  return base;
}

/** Whether one more order fits. */
export function canStack(carried: number, cap: number): boolean {
  return carried < cap;
}
