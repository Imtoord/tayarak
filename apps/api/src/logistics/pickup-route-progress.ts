import type { Limits, Plan, RoadMatrix, Stop } from './routing';

type Master = Readonly<{ id: string; status: string; hasCancellation: boolean }>;
type Vendor = Readonly<{ id: string; orderId: string; status: string; weightGrams: number; volumeCm3: number }>;
export type PickupRouteProgressInput = Readonly<{
  plan: Plan; routeFrozen: boolean; activeOrders: readonly Master[]; vendorOrders: readonly Vendor[];
  vendorOrderId: string; matrix: RoadMatrix; now: number; limits: Limits;
}>;
const maxInt = 2147483647, maxTime = 8640000000000000;
function identifier(value: string) {
  if (typeof value !== 'string' || !value.length || value.length > 128 || value.trim() !== value) throw new RangeError('Exact route identifier required');
}
function integer(value: number, maximum = maxInt, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError('Bounded integer route fact required');
  return value;
}
function sum(a: number, b: number) { return integer(a + b); }
function point(stop: Stop) {
  if (!stop || !Number.isFinite(stop.lat) || Math.abs(stop.lat) > 90 || !Number.isFinite(stop.lng) || Math.abs(stop.lng) > 180) throw new RangeError('Quoted route point required');
}
function copyStop(stop: Stop, readyAt = stop.readyAt) {
  return Object.freeze({ key: stop.key, orderId: stop.orderId, kind: stop.kind, lat: stop.lat, lng: stop.lng,
    ...(stop.vendorOrderId === undefined ? {} : { vendorOrderId: stop.vendorOrderId }),
    weightGrams: stop.weightGrams, volumeCm3: stop.volumeCm3, readyAt, deadline: stop.deadline });
}

/** Pure preparation for a FUTURE independently acknowledged pickup transaction.
 * Caller must supply fresh locked server facts and the road matrix requested in
 * exactly [current first pickup, ...remaining stops] order. This projection is
 * neither custody evidence nor authorization, and performs no state changes. */
export function projectPickupRouteProgress(input: PickupRouteProgressInput) {
  if (!input || input.routeFrozen !== false) throw new RangeError('Open route required');
  const { plan, matrix, now, limits } = input;
  integer(now, maxTime);
  if (!plan || !Array.isArray(plan.stops) || plan.stops.length < 2 || !Array.isArray(input.activeOrders) || !Array.isArray(input.vendorOrders) || !limits) throw new RangeError('Complete remaining-route facts required');
  integer(limits.maxWeightGrams, maxInt, 1); integer(limits.maxVolumeCm3, maxInt, 1); integer(limits.maxReadyWaitSeconds);
  identifier(input.vendorOrderId);
  const masters = new Map<string, Master>();
  for (const order of input.activeOrders) {
    if (!order || typeof order !== 'object') throw new RangeError('Current active master required');
    identifier(order.id);
    if (masters.has(order.id) || order.hasCancellation !== false || !['PENDING_CONFIRMATION', 'CONFIRMED', 'PICKING_UP', 'OUT_FOR_DELIVERY'].includes(order.status)) throw new RangeError('Unique open active masters required');
    masters.set(order.id, order);
  }
  if (!masters.size) throw new RangeError('Active route masters required');
  const vendors = new Map<string, Vendor>(), totals = new Map<string, { weight: number; volume: number; unpicked: number; count: number }>();
  for (const id of masters.keys()) totals.set(id, { weight: 0, volume: 0, unpicked: 0, count: 0 });
  let initialWeight = 0, initialVolume = 0;
  for (const vendor of input.vendorOrders) {
    if (!vendor || typeof vendor !== 'object') throw new RangeError('Current vendor cargo required');
    identifier(vendor.id); identifier(vendor.orderId);
    if (vendors.has(vendor.id) || !masters.has(vendor.orderId) || !['PENDING', 'ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP'].includes(vendor.status)) throw new RangeError('Exact unique active vendor cargo required');
    integer(vendor.weightGrams, maxInt, 1); integer(vendor.volumeCm3, maxInt, 1);
    vendors.set(vendor.id, vendor);
    const total = totals.get(vendor.orderId)!;
    total.count++; total.weight = sum(total.weight, vendor.weightGrams); total.volume = sum(total.volume, vendor.volumeCm3);
    if (vendor.status === 'PICKED_UP') { initialWeight = sum(initialWeight, vendor.weightGrams); initialVolume = sum(initialVolume, vendor.volumeCm3); }
    else total.unpicked++;
  }
  if ([...totals.values()].some(t => !t.count)) throw new RangeError('Every active master needs complete vendor cargo');
  for (const [id, total] of totals) {
    const status = masters.get(id)!.status;
    if (status === 'OUT_FOR_DELIVERY' && total.unpicked !== 0 || ['CONFIRMED', 'PENDING_CONFIRMATION'].includes(status) && total.unpicked !== total.count) throw new RangeError('Parent phase and carried vendor cargo must agree');
  }
  const target = vendors.get(input.vendorOrderId), first = plan.stops[0];
  if (!target || target.status !== 'READY' || !['CONFIRMED', 'PICKING_UP'].includes(masters.get(target.orderId)!.status) || first?.kind !== 'PICKUP' || first.vendorOrderId !== target.id || first.orderId !== target.orderId) throw new RangeError('Exact next ready pickup required');
  const seenKeys = new Set<string>(), seenPickups = new Set<string>(), seenDrops = new Set<string>();
  let weight = initialWeight, volume = initialVolume;
  const capacity = () => { if (weight < 0 || volume < 0 || weight > limits.maxWeightGrams || volume > limits.maxVolumeCm3) throw new RangeError('Remaining cargo exceeds vehicle limits'); };
  capacity();
  // Validate the whole old sequence first: never silently drop a sibling or
  // invent free capacity by forgetting goods already carried for another master.
  for (const stop of plan.stops) {
    if (!stop || typeof stop !== 'object') throw new RangeError('Complete route stop required');
    identifier(stop.key); identifier(stop.orderId); point(stop);
    integer(stop.readyAt, maxTime); integer(stop.deadline, maxTime);
    if (stop.readyAt > stop.deadline || stop === first && stop.deadline < now) throw new RangeError('Valid pickup/readiness deadline required');
    integer(stop.weightGrams, maxInt, 1); integer(stop.volumeCm3, maxInt, 1);
    if (seenKeys.has(stop.key) || !masters.has(stop.orderId)) throw new RangeError('Ambiguous or foreign route stop');
    seenKeys.add(stop.key);
    const total = totals.get(stop.orderId)!;
    if (stop.kind === 'PICKUP') {
      const vendor = stop.vendorOrderId && vendors.get(stop.vendorOrderId);
      if (!vendor || vendor.orderId !== stop.orderId || vendor.status === 'PICKED_UP' || stop.key !== vendor.id || seenPickups.has(vendor.id) || seenDrops.has(stop.orderId) || stop.weightGrams !== vendor.weightGrams || stop.volumeCm3 !== vendor.volumeCm3) throw new RangeError('Pickup must match one outstanding vendor');
      seenPickups.add(vendor.id); total.unpicked--;
      weight = sum(weight, vendor.weightGrams); volume = sum(volume, vendor.volumeCm3);
    } else if (stop.kind === 'DROPOFF') {
      if (stop.vendorOrderId !== undefined || stop.key !== stop.orderId || seenDrops.has(stop.orderId) || total.unpicked !== 0 || stop.weightGrams !== total.weight || stop.volumeCm3 !== total.volume) throw new RangeError('Exact complete-master dropoff required');
      seenDrops.add(stop.orderId); weight -= total.weight; volume -= total.volume;
    } else throw new RangeError('Known route stop kind required');
    capacity();
  }
  if (seenDrops.size !== masters.size || [...vendors.values()].some(v => v.status !== 'PICKED_UP' && !seenPickups.has(v.id)) || weight !== 0 || volume !== 0) throw new RangeError('Complete route cargo/stop coverage required');
  if (!plan.road || !matrix || typeof matrix.provider !== 'string' || !matrix.provider || typeof matrix.profile !== 'string' || !matrix.profile || typeof matrix.isMock !== 'boolean' || matrix.profile !== plan.road.profile || matrix.isMock !== plan.road.isMock || matrix.provider !== plan.road.provider) throw new RangeError('Approved road profile/provider required');
  identifier(matrix.provider); identifier(matrix.profile);
  integer(matrix.obtainedAt, maxTime);
  if (matrix.obtainedAt > now + 1000 || now - matrix.obtainedAt > 15000) throw new RangeError('Fresh road matrix required');
  for (const values of [matrix.meters, matrix.seconds]) {
    if (!Array.isArray(values) || values.length !== plan.stops.length || values.some(row => !Array.isArray(row) || row.length !== plan.stops.length)) throw new RangeError('Complete ordered road matrix required');
    for (let i = 0; i < values.length; i++) for (let j = 0; j < values.length; j++) {
      const value = integer(values[i][j]);
      if (i === j && value !== 0 || i !== j && value === 0 && (plan.stops[i].lat !== plan.stops[j].lat || plan.stops[i].lng !== plan.stops[j].lng)) throw new RangeError('Reliable road leg required');
    }
  }
  let meters = 0, seconds = 0;
  const arrivals: Record<string, number> = Object.create(null) as Record<string, number>;
  // A previously predicted readiness time cannot make a currently READY vendor
  // wait again. Unready siblings retain their own bounded predicted readiness.
  const readyAt = (stop: Stop) => stop.kind === 'PICKUP' && vendors.get(stop.vendorOrderId!)!.status === 'READY' ? Math.min(stop.readyAt, now) : stop.readyAt;
  // Preserve every remaining stop and its order. Recompute from the quoted
  // acknowledged pickup point; no stale totals or guessed straight-line roads.
  for (let i = 1; i < plan.stops.length; i++) {
    const stop = plan.stops[i], travel = matrix.seconds[i - 1][i];
    const wait = Math.max(0, Math.ceil((readyAt(stop) - now) / 1000) - seconds - travel);
    if (wait > limits.maxReadyWaitSeconds) throw new RangeError('Remaining readiness wait exceeds policy');
    meters = sum(meters, matrix.meters[i - 1][i]); seconds = sum(seconds, sum(travel, wait));
    const arrival = integer(now + seconds * 1000, maxTime);
    if (arrival > stop.deadline) throw new RangeError('Remaining delivery deadline exceeded');
    arrivals[stop.key] = arrival;
  }
  return Object.freeze({ projectionOnly: true, custodyWriteEnabled: false, physicalPickupRecorded: false, financialMovement: false,
    projectedPickupKey: first.key, projectedCarriedWeightGrams: sum(initialWeight, target.weightGrams), projectedCarriedVolumeCm3: sum(initialVolume, target.volumeCm3),
    remainingPlan: Object.freeze({ stops: Object.freeze(plan.stops.slice(1).map(stop => copyStop(stop, readyAt(stop)))), meters, seconds,
      arrivals: Object.freeze(arrivals), road: Object.freeze({ provider: matrix.provider, profile: matrix.profile, isMock: matrix.isMock, obtainedAt: matrix.obtainedAt }) }) });
}
