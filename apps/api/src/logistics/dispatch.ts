import { shopCash } from '../commerce/substitution-rules';
import { ConflictException, HttpException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { checkedMoney } from '../commerce/cart';
import { regionAdmin, riderSelf, Tx } from './controls';
import { Plan, retimedPlan, roadPlan, RoadRouting, Stop } from './routing';
import { emitDispatchNotices } from './dispatch-notices';
import { emitOrderNotice } from '../commerce/order-notices';
import { riderReservedCash, sandboxRiderGoodsPaid } from '../finance/rider-cash';
import { commissionDue } from '../cod/commission-due';
import { remindToday } from '../clinics/clinic-reminders';
import { sendPendingPushes } from '../notifications/push';
import { beat } from '../management/service-health';
import { errorSummary } from '../logger';
import { activateScheduledOrders } from '../commerce/scheduled';
import { sweepReferrals } from '../referrals/engine';
import { growMarginMs, growthMs, metersBetween, openOfferMs, searchRadius } from './search-radius';
import { shopPlace } from '../commerce/shop-place';

const orderInclude = { region: true, vendorOrders: { include: { items: true, branch: { include: { vendor: true } } } }, cancellations: { where: { status: { in: ['REQUESTED','PROCESSING','DISPUTED'] as const } } }, quote: true, parcel: true, ride: { select: { orderId: true } } } satisfies Prisma.OrderInclude;
const jobView = { id: true, orderId: true, regionId: true, state: true, version: true, updatedAt: true,
  order: { select: { isSandbox: true, regionId: true, chosenVehicleType: true } },
  offers: { select: { id: true, riderId: true, state: true, expiresAt: true } },
} satisfies Prisma.DispatchJobSelect;
type WorkOrder = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;
interface Candidate { riderId: string; riderVersion: number; policyVersion: number; routeVersion: number; orderVersions: Record<string, number>; plan: Plan; score: number }
const sandbox = () => process.env.NODE_ENV === 'test' && new URL(process.env.DATABASE_URL ?? 'file:///').pathname.endsWith('_test');
function operational(order: WorkOrder) {
  // «استلام من المحل»: the customer collects it, so no Rider is ever offered it (the database refuses a job as well).
  if (order.fulfilment === 'PICKUP') throw new ConflictException('A shop pickup order has no delivery');
  if (!order.quote || !order.locationConsentAt || !order.deliveryBy || !order.chosenVehicleType || (!order.isSandbox && process.env.LOGISTICS_DISPATCH_ENABLED !== 'true') || (order.isSandbox && !sandbox()) || (order.quote.isMock && !sandbox())) throw new ServiceUnavailableException('Verified quoted order and enabled dispatch boundary required');
  if (!order.region.isActive || order.cancellations.length || !['PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY'].includes(order.status)) throw new ConflictException('Order region unavailable, cancelled, closed or disputed');
}
/** The shops still in the order: one that refused its part has nothing to collect, carry or pay for. */
const openShops = <T extends { status: string }>(shops: T[]) => shops.filter(v => v.status !== 'CANCELLED');
/** Where a Rider must go first: the order's shops, or a parcel's sender. */
const pickupPoints = (order: WorkOrder) => order.parcel ? [{ lat: Number(order.parcel.pickupLat), lng: Number(order.parcel.pickupLng) }] : openShops(order.vendorOrders).map(({ branch }) => ({ lat: Number(branch.latitude), lng: Number(branch.longitude) }));
/**
 * The place a shop's goods are collected from: the one the order was priced with (its immutable quote), also when staff
 * moved the shop's pin since. A moved pin counts from the next quote on. Only a practice order stops at it, because the
 * database rules of those compare the two places.
 */
const quotedPickup = (order: WorkOrder, shop: WorkOrder['vendorOrders'][number]): Stop | undefined => {
  const point = (order.quote!.snapshot as unknown as { plan: { stops: Stop[] } }).plan.stops.find(s => s.kind === 'PICKUP' && s.key === shop.branchId);
  const moved = !!point && (point.lat !== Number(shop.branch.latitude) || point.lng !== Number(shop.branch.longitude));
  return order.isSandbox && moved ? undefined : point;
};
/** Cancelled goods still on the vehicle use unplanned space, so no new master. */
const ridersReturningGoods = async (db: Tx, riderId: string) => (await db.$queryRaw<{ cases: number }[]>`SELECT cases FROM sandbox_rider_held_returns(${riderId})`)[0].cases > 0;
const event = async (tx: Tx, jobId: string, action: string, actorId: string | null, detail: Prisma.InputJsonValue, createdAt?: Date) => {
  const saved = await tx.dispatchEvent.create({ data: { jobId, action, actorId, detail, createdAt } });
  await emitDispatchNotices(tx, jobId);
  return saved;
};
/**
 * Expanding open offers (owner, 15 and 16 December 2026). A search cycle starts when the shops took the order
 * (`searchFrom`), when the job is made (parcels, sandbox) or when staff restart it. Every eligible Rider inside the
 * circle around the pickup points (search-radius.ts, growing every second) gets the offer at once, nearest first, and
 * it stays on their screen until one of them accepts, the Rider says no, the order is cancelled or staff take over:
 * an automatic offer does not run out. A Rider who comes online or into the circle later is added; one who said no is
 * not asked again in that cycle. The first acceptance wins; anyone after them is told the order was taken. After
 * [dispatchRetry.windowMs] without an acceptance the order also shows in the staff bell (management/inbox.ts) while the
 * search goes on. Staff's own offer to a chosen Rider keeps «مهلة عرض الإدارة لمندوب بعينه» (offerTtlSeconds).
 * See docs/DISPATCH_NOTIFICATIONS.md.
 */
export const dispatchRetry = { windowMs: 10 * 60_000 } as const;
export { openOfferMs };
/** What a Rider who pressed «قبول» too late is told (the app shows it in Arabic). */
export const takenByAnother = 'Another Rider already took this order';
/** How often a job whose offers are open looks again at the whole circle, for Riders who came online or closer. */
export const topUpMs = 20_000;
/** The Riders one look times on the road at most (that provider is paid per question), and the nearest ones it goes
 * through to find them. Riders who cannot take the order (full, no cash left) must not hide the free one behind them. */
export const oneLook = { onRoad: 20, checked: 100 } as const;
/** When the current cycle started, and the Riders who said no in it. */
async function searchCycle(db: Tx, job: { id: string; createdAt: Date; searchFrom: Date | null; offers: { id: string; riderId: string }[] }) {
  const events = await db.dispatchEvent.findMany({ where: { jobId: job.id, action: { in: ['DISPATCH_RESTARTED', 'OFFER_REJECTED'] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { action: true, detail: true, createdAt: true } });
  let start = job.searchFrom && job.searchFrom > job.createdAt ? job.searchFrom : job.createdAt; const rejected = new Set<string>();
  for (const e of events) {
    const detail = (e.detail ?? {}) as { offerId?: unknown };
    if (e.action === 'DISPATCH_RESTARTED') { if (e.createdAt > start) start = e.createdAt; rejected.clear(); }
    else if (typeof detail.offerId === 'string') rejected.add(detail.offerId);
  }
  return { start, refused: new Set(job.offers.filter(o => rejected.has(o.id)).map(o => o.riderId)) };
}

@Injectable()
export class DispatchService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private ring?: ReturnType<typeof setInterval>;
  private pusher?: ReturnType<typeof setInterval>;
  private reminded = 0;
  private ticking = false;
  private ringing = false;
  private pushing?: Promise<boolean>;
  private stopping = false;
  /** The circle each growing job was last looked at with, so the one-second loop checks only the new ring. */
  private readonly looked = new Map<string, { start: number; radius: number }>();
  private readonly logger = new Logger('Dispatch');
  constructor(private readonly db: PrismaService, private readonly routing: RoadRouting, private readonly mutations: Mutations) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test' && process.env.DISPATCH_WORKER_ENABLED === 'true') this.startWorker(); }
  /** Also started by the offline demo, whose environment is always `test`. */
  startWorker() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.leaderTick().catch(error => this.logger.warn({ event: 'dispatch.tick.failed', ...errorSummary(error) })); /* jobs stay retryable */ }, 5000); this.timer.unref();
    this.ring = setInterval(() => { void this.ringTick().catch(error => this.logger.warn({ event: 'dispatch.ring.failed', ...errorSummary(error) })); }, 1000); this.ring.unref();
    this.pusher = setInterval(() => { void this.pushTick(); }, 5000); this.pusher.unref();
  }
  /**
   * SEC-19: with several API instances, only one runs each worker round. The round holds a PostgreSQL advisory lock
   * for its whole length, and an instance that cannot take it skips the round. Correctness already rested on row locks
   * and version checks; this stops duplicate work and duplicate notices. Returns whether this instance ran the round.
   */
  async leaderTick(): Promise<boolean> {
    return this.db.$transaction(async tx => {
      const [row] = await tx.$queryRaw<{ leader: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('tayarak:dispatch-worker', 0)) AS leader`;
      if (!row?.leader) return false;
      await this.tickSystem();
      // Referral decisions and reversals that a failure or a crash left behind (each in its own transaction; never throws).
      await sweepReferrals(this.db).catch(error => this.logger.warn({ event: 'referral.sweep.failed', ...errorSummary(error) }));
      await beat(this.db, 'dispatch-worker').catch(() => undefined);
      return true;
    }, { maxWait: 5000, timeout: 55_000 });
  }
  /**
   * Push for real-order notices (D9), off unless a push service is set. Its own round and advisory lock, outside
   * [leaderTick]: Google or a browser's push service may not answer for a while, and no order waits for that. A second
   * call while a round runs gets that same round. Never throws. Returns whether this instance ran it.
   */
  pushTick(): Promise<boolean> { return this.pushing ??= this.pushRound().finally(() => { this.pushing = undefined; }); }
  private async pushRound(): Promise<boolean> {
    try {
      return await this.db.$transaction(async tx => {
        const [row] = await tx.$queryRaw<{ leader: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('tayarak:push-worker', 0)) AS leader`;
        if (!row?.leader) return false;
        // Once a minute: who has a doctor's booking today (clinics/clinic-reminders.ts). Its failure holds up no other notice.
        if (Date.now() - this.reminded > 60_000) { this.reminded = Date.now(); await remindToday(this.db).catch(error => this.logger.warn({ event: 'clinic.remind.failed', ...errorSummary(error) })); }
        // Ends well inside the time of this transaction (push.ts), so the lock is held until the last notice is marked.
        await sendPendingPushes(this.db, undefined, undefined, () => this.stopping);
        return true;
      }, { maxWait: 5000, timeout: 55_000 });
    } catch (error) { this.logger.warn({ event: 'dispatch.push.failed', ...errorSummary(error) }); return false; }
  }
  /**
   * The one-second loop of the expanding search: only jobs whose circle still grows, and for each only the Riders who
   * came inside since the last look. Nothing else of [leaderTick]. Its own advisory lock, so one instance runs it and a
   * slow worker round never delays it; a job changed meanwhile is caught by its version. Returns whether it ran.
   */
  async ringTick(): Promise<boolean> {
    if (this.ringing) return false; this.ringing = true;
    try {
      return await this.db.$transaction(async tx => {
        const [row] = await tx.$queryRaw<{ leader: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('tayarak:dispatch-ring', 0)) AS leader`;
        if (!row?.leader) return false;
        await this.growing();
        return true;
      }, { maxWait: 2000, timeout: 30_000 });
    } finally { this.ringing = false; }
  }
  private async growing() {
    const policies = await this.db.vehiclePolicy.findMany({ select: { searchStartMeters: true, searchStepMeters: true, searchStepSeconds: true, searchMaxMeters: true } });
    if (!policies.length) { this.looked.clear(); return; }
    const since = new Date(Date.now() - Math.max(...policies.map(growthMs)) - growMarginMs);
    const jobs = await this.db.dispatchJob.findMany({ where: { state: { in: ['SINGLE','GROUP'] }, OR: [{ searchFrom: { gte: since } }, { searchFrom: null, createdAt: { gte: since } }] }, take: 100, orderBy: { createdAt: 'asc' }, select: { id: true } });
    for (const job of jobs) try { await this.advance(job.id, true); } catch (error) { this.logger.debug({ event: 'dispatch.ring.job.failed', jobId: job.id, ...errorSummary(error) }); }
    const growing = new Set(jobs.map(job => job.id));
    for (const id of this.looked.keys()) if (!growing.has(id)) this.looked.delete(id);
  }
  async onModuleDestroy() {
    for (const timer of [this.timer, this.ring, this.pusher]) clearInterval(timer);
    // Pushes already on their way are marked as sent before the database closes, or the next worker would ring again.
    this.stopping = true;
    if (this.pushing) await Promise.race([this.pushing, new Promise(resolve => setTimeout(resolve, 5000).unref())]);
  }

  /** Whether this Rider may have the order now, and their road with it. `roads` counts the ones still timed in this look. */
  async candidate(orderId: string, riderId: string, roads?: { left: number }): Promise<Candidate> {
    const order = await this.db.order.findUnique({ where: { id: orderId }, include: orderInclude });
    if (!order) throw new NotFoundException(); operational(order);
    const rider = await this.db.rider.findUnique({ where: { id: riderId }, include: { user: true, dispatchRoute: { include: { assignments: { where: { active: true }, include: { order: { include: orderInclude } } } } } } });
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: order.regionId, vehicleType: order.chosenVehicleType! } } });
    const now = Date.now();
    if (!rider || !policy || !rider.user.isActive || rider.user.role !== 'RIDER' || rider.status !== 'ACTIVE' || !rider.online || rider.regionId !== order.regionId || rider.vehicleType !== order.chosenVehicleType || !rider.locationConsentAt || !rider.locationAt || now-rider.locationAt.valueOf() > policy.locationMaxAgeSeconds*1000 || rider.latitude === null || rider.longitude === null || rider.capacityWeightGrams === null || rider.capacityVolumeCm3 === null || rider.cashLimitPiasters === null || !rider.cargoClasses.length || rider.dispatchRoute?.isFrozen) throw new ConflictException('Rider not eligible');
    const active = rider.dispatchRoute?.assignments ?? [];
    const existing = active.map(a => a.order);
    // A ride carries a person and has no priced road to plan with: nothing is taken along (an offer from before it may still be open).
    if (existing.some(o => o.ride)) throw new ConflictException('Finish the ride you are on first');
    if (active.length >= (rider.maxOrdersOverride ?? policy.maxOrders) || active.some(a => a.orderId === orderId) || await this.db.dispatchAssignment.count({ where: { orderId, active: true } })) throw new ConflictException('Rider/order assignment limit');
    const custody = await this.db.merchantPayment.count({ where: { vendorOrder: { orderId }, OR: [{ paidAt: { not: null } }, { status: { in: ['PAID','PARTIALLY_REFUNDED','REFUNDED','DISPUTED'] } }] } });
    if (custody || await sandboxRiderGoodsPaid(this.db,orderId) || await this.db.sandboxCustodyEvent.count({where:{orderId}}) || order.vendorOrders.some(v => ['PICKED_UP','RETURN_REQUESTED','RETURNED'].includes(v.status)) || order.parcel?.pickedUpAt) throw new ConflictException('Paid or collected goods require reviewed chain of custody');
    if (await ridersReturningGoods(this.db,riderId)) throw new ConflictException('Rider still holds goods awaiting return');
    if ((await commissionDue(this.db,riderId)).overdue) throw new ConflictException('Commission overdue');
    const cash = await riderReservedCash(this.db,riderId,[...existing,order]);
    if (cash > Math.min(policy.maxCashPiasters,rider.cashLimitPiasters)) throw new ConflictException('Cash exposure limit');
    let initialWeight = 0, initialVolume = 0;
    const cargo = new Set<string>(); const orderVersions: Record<string,number> = {};
    // Order.deliveryBy is what the customer was promised, and late is counted against it. The road is planned within the
    // longest trip the region allows from now: an order close to its promise, or past it, must still be delivered. The
    // database rules of the practice orders want the promise itself in the plan.
    const planBy = (o: WorkOrder) => o.isSandbox ? o.deliveryBy!.valueOf() : Math.max(o.deliveryBy!.valueOf(),now+policy.maxDeliverySeconds*1000);
    const build = (orders: WorkOrder[]): Stop[] => orders.flatMap(o => {
      operational(o); if (o.regionId !== order.regionId || o.chosenVehicleType !== rider.vehicleType) throw new ConflictException('Incompatible batch region/vehicle');
      orderVersions[o.id] = o.version;
      if (o.kind === 'PARCEL') return parcelStops(o);
      let weight = 0, volume = 0; const pickups: Stop[] = [];
      for (const child of openShops(o.vendorOrders)) {
        if (!['PENDING','ACCEPTED','PREPARING','READY','PICKED_UP'].includes(child.status)) throw new ConflictException('Unsafe child state');
        let w = 0, v = 0;
        if (!child.items.length) throw new ConflictException('Unknown cargo');
        for (const item of child.items) {
          // What a removal or a substitution took off the line is not carried. The database rules of the practice orders count the whole line.
          const qty = o.isSandbox ? item.qty : item.qty-item.removedQty;
          if (!qty) continue;
          if (!item.weightGramsSnapshot || !item.volumeCm3Snapshot || !item.cargoClassSnapshot || !rider.cargoClasses.includes(item.cargoClassSnapshot) || !policy.cargoClasses.includes(item.cargoClassSnapshot)) throw new ConflictException('Cargo not approved for vehicle');
          w = checkedMoney(w+qty*item.weightGramsSnapshot); v = checkedMoney(v+qty*item.volumeCm3Snapshot); cargo.add(item.cargoClassSnapshot);
        }
        weight += w; volume += v;
        if (child.status === 'PICKED_UP') { initialWeight += w; initialVolume += v; continue; }
        if (!child.branch.isActive || !child.branch.vendor.isActive) throw new ConflictException('Pickup branch unavailable');
        if (!child.expectedReadyAt) throw new ConflictException('Unknown vendor readiness');
        const point = quotedPickup(o, child);
        if (!point) throw new ConflictException('Missing or changed quoted pickup');
        pickups.push({ key: child.id, vendorOrderId: child.id, orderId: o.id, kind: 'PICKUP', lat: point.lat, lng: point.lng, weightGrams: w, volumeCm3: v, readyAt: child.status === 'READY' ? now : child.expectedReadyAt.valueOf(), deadline: planBy(o) });
      }
      return [...pickups,{ key: o.id, orderId: o.id, kind: 'DROPOFF' as const, lat: Number(o.destinationLat), lng: Number(o.destinationLng), weightGrams: weight, volumeCm3: volume, readyAt: now, deadline: planBy(o) }];
    });
    /** A parcel (docs/production/PARCELS.md): one pickup at the sender's address, read from the quote, then the drop-off;
     * once picked up only the drop-off is left, and a parcel coming back is dropped off at the sender's address. */
    function parcelStops(o: WorkOrder): Stop[] {
      const p = o.parcel;
      if (!p) throw new ConflictException('Unknown parcel');
      if (!rider!.cargoClasses.includes(p.cargoClass) || !policy!.cargoClasses.includes(p.cargoClass)) throw new ConflictException('Cargo not approved for vehicle');
      cargo.add(p.cargoClass);
      const back = !!p.returnStartedAt, deadline = planBy(o);
      const drop: Stop = { key: o.id, orderId: o.id, kind: 'DROPOFF', lat: back ? Number(p.pickupLat) : Number(o.destinationLat), lng: back ? Number(p.pickupLng) : Number(o.destinationLng), weightGrams: p.weightGrams, volumeCm3: p.volumeCm3, readyAt: now, deadline };
      if (p.pickedUpAt) { initialWeight += p.weightGrams; initialVolume += p.volumeCm3; return [drop]; }
      const quoted = (o.quote!.snapshot as unknown as { pickup?: { lat: number; lng: number } }).pickup;
      if (!quoted || quoted.lat !== Number(p.pickupLat) || quoted.lng !== Number(p.pickupLng)) throw new ConflictException('Missing or changed quoted pickup');
      return [{ key: `${o.id}:pickup`, orderId: o.id, kind: 'PICKUP', lat: quoted.lat, lng: quoted.lng, weightGrams: p.weightGrams, volumeCm3: p.volumeCm3, readyAt: now, deadline }, drop];
    }
    const existingStops = build(existing), existingWeight = initialWeight, existingVolume = initialVolume;
    const newStops = build([order]);
    if (policy.incompatibleCargoPairs.some(pair => pair.split(':').every(c => cargo.has(c)))) throw new ConflictException('Incompatible batch cargo');
    const limits = { maxWeightGrams: Math.min(policy.maxWeightGrams,rider.capacityWeightGrams), maxVolumeCm3: Math.min(policy.maxVolumeCm3,rider.capacityVolumeCm3), maxReadyWaitSeconds: policy.maxReadyWaitSeconds };
    const start = { lat: Number(rider.latitude), lng: Number(rider.longitude) };
    if (roads) roads.left--;
    const baseline = existingStops.length ? await roadPlan(this.routing,existingStops,rider.vehicleType,limits,now,start,existingWeight,existingVolume) : null;
    const plan = await roadPlan(this.routing,[...existingStops,...newStops],rider.vehicleType,limits,now,start,initialWeight,initialVolume);
    if (baseline) for (const stop of existingStops.filter(s => s.kind === 'DROPOFF')) {
      const delay = Math.max(0,Math.ceil((plan.arrivals[stop.key]-baseline.arrivals[stop.key])/1000));
      if (delay > policy.maxDetourSeconds || delay*10000 > Math.max(1,(baseline.arrivals[stop.key]-now)/1000)*policy.maxDetourBps) throw new ConflictException('Existing delivery detour limit');
      // A second order may ride along, but never at the price of a promise the Rider would keep without it.
      const promised = existing.find(o => o.id === stop.orderId)!.deliveryBy!.valueOf();
      if (baseline.arrivals[stop.key] <= promised && plan.arrivals[stop.key] > promised) throw new ConflictException('Existing delivery would be late');
    }
    const firstPickup = plan.stops.find(s => s.orderId === orderId && s.kind === 'PICKUP');
    if (!firstPickup) throw new ConflictException('No new pickups');
    return { riderId, riderVersion: rider.operationVersion, policyVersion: policy.version, routeVersion: rider.dispatchRoute?.version ?? 0, orderVersions, plan, score: Math.ceil((plan.arrivals[firstPickup.key]-now)/1000) };
  }

  private async orderAccess(user: Principal, orderId: string) {
    const order = await this.db.order.findUnique({ where: { id: orderId } }); if (!order) throw new NotFoundException();
    await regionAdmin(this.db,user,order.regionId); return order;
  }
  async match(user: Principal, orderId: string, key: unknown, body: unknown) {
    const order = await this.orderAccess(user,orderId); const input = object(body,['reason']); const reason = text(input.reason,'reason',500);
    const job = await this.mutations.run(user,key,`dispatch:${orderId}:match`,body,async tx => {
      await regionAdmin(tx,user,order.regionId);
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${orderId} FOR UPDATE`;
      const target = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude }); operational(target);
      if (await tx.dispatchAssignment.count({ where: { orderId, active: true } })) throw new ConflictException('Already assigned; automatic transfers prohibited');
      const existing = await tx.dispatchJob.findUnique({ where: { orderId } });
      // B1: staff restart the automatic search of a job they took over (real or sandbox, shop order or parcel alike).
      // A fresh cycle from the smallest circle: Riders who said no may be asked again; nobody is assigned here.
      if (existing?.state === 'ADMIN') {
        if (await tx.dispatchOffer.count({ where: { jobId: existing.id, state: 'OFFERED', expiresAt: { gt: new Date() } } })) throw new ConflictException('An offer is still waiting for the Rider');
        await tx.dispatchOffer.updateMany({ where: { jobId: existing.id, state: 'OFFERED' }, data: { state: 'EXPIRED' } });
        const restarted = await tx.dispatchJob.update({ where: { id: existing.id }, data: { state: 'SINGLE', searchFrom: new Date(), version: { increment: 1 } } });
        await event(tx,existing.id,'DISPATCH_RESTARTED',user.id,{ reason });
        return restarted;
      }
      // A job still searching where Riders said no: «ابدأ البحث» starts a fresh cycle (review, 2026-12-17), so those
      // Riders are asked again (otherwise only a manual offer could reach them). The circle starts small again; offers
      // still waiting stay open. Without a "no" the press only asks the search to look now, as before.
      if (existing && ['SINGLE', 'GROUP'].includes(existing.state) && (await searchCycle(tx, { ...existing, offers: await tx.dispatchOffer.findMany({ where: { jobId: existing.id }, select: { id: true, riderId: true } }) })).refused.size) {
        const restarted = await tx.dispatchJob.update({ where: { id: existing.id }, data: { searchFrom: new Date(), version: { increment: 1 } } });
        await event(tx,existing.id,'DISPATCH_RESTARTED',user.id,{ reason });
        return restarted;
      }
      if (existing) { await event(tx,existing.id,'MATCH_REQUESTED',user.id,{ reason }); return existing; }
      // A scheduled order is dispatched from its dispatch start, never early (F10.7).
      if (target.dispatchAt && target.dispatchAt > new Date()) throw new ConflictException(`Scheduled order: dispatch starts at ${target.dispatchAt.toISOString()}`);
      const created = await tx.dispatchJob.create({ data: { orderId, regionId: order.regionId, reason } });
      await event(tx,created.id,'MATCH_REQUESTED',user.id,{ reason }); return created;
    }) as { id: string };
    // With nobody in the circle now, the job keeps searching; the worker and the one-second loop look again.
    await this.advance(job.id); return this.jobSummary(job.id);
  }
  private async jobSummary(id: string) { return this.db.dispatchJob.findUniqueOrThrow({ where: { id }, include: { offers: { orderBy: { createdAt: 'asc' } }, events: { orderBy: { createdAt: 'asc' } } } }); }
  /**
   * One look of the search. `ring` (the one-second loop) checks only the Riders who came inside the circle since this
   * instance last looked at the job; otherwise the whole circle is checked (new job, a "no", the 5 s / 20 s rounds).
   * The straight line picks whom to check, the road (candidate()) decides who may have it and the order. Never moves a
   * job to staff: it keeps searching until a Rider accepts, the order is cancelled or staff take over.
   */
  async advance(id: string, ring = false) {
    const job = await this.db.dispatchJob.findUnique({ where: { id }, include: { offers: true, order: { include: orderInclude } } });
    if (!job || ['ASSIGNED','COMPLETED','FROZEN'].includes(job.state)) return;
    if (job.order.cancellations.length) { await this.db.$transaction(async tx => { await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${job.orderId} FOR UPDATE`; await tx.dispatchJob.update({ where: { id }, data: { state: 'FROZEN', version: { increment: 1 } } }); await tx.dispatchOffer.updateMany({ where: { jobId: id, state: 'OFFERED' }, data: { state: 'REVOKED' } }); await emitDispatchNotices(tx,id); }); return; }
    const touch = () => this.db.dispatchJob.updateMany({ where: { id, version: job.version }, data: { updatedAt: new Date() } });
    // Owner, 16 December 2026: a real shop order goes to the Riders only after every shop in it accepted it. Until
    // then the job waits quietly (no offer, no staff alert); late shops show on /operations as before.
    if (!job.order.isSandbox && job.order.kind === 'STORE' && job.order.status === 'PENDING_CONFIRMATION') { if (!ring) await touch(); return; }
    if (!job.order.isSandbox && job.order.kind === 'STORE' && !job.searchFrom) { job.searchFrom = new Date(); await this.db.dispatchJob.updateMany({ where: { id, searchFrom: null }, data: { searchFrom: job.searchFrom } }); }
    // Staff took over (their offer to one Rider, or a job waiting for their restart): the search does not add anyone.
    if (job.state === 'ADMIN') return;
    const now = new Date(), holders = new Set(job.offers.filter(o => o.state === 'OFFERED' && o.expiresAt > now).map(o => o.riderId));
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: job.regionId, vehicleType: job.order.chosenVehicleType! } } });
    // Without limits the job can only wait. Touch it, so that it does not stay first in the queue forever.
    if (!policy) { if (!ring) await touch(); return; }
    const cycle = await searchCycle(this.db, job), radius = searchRadius(policy, now.valueOf() - cycle.start.valueOf());
    const seen = this.looked.get(id), inner = ring && seen?.start === cycle.start.valueOf() ? seen.radius : -1;
    if (ring && inner >= radius) return; // the circle did not grow since the last look
    const riders = await this.db.rider.findMany({ where: { regionId: job.regionId, vehicleType: job.order.chosenVehicleType!, status: 'ACTIVE', online: true, id: { notIn: [...cycle.refused, ...holders] }, locationConsentAt: { not: null }, latitude: { not: null }, longitude: { not: null }, locationAt: { gte: new Date(now.valueOf() - policy.locationMaxAgeSeconds * 1000) } }, select: { id: true, latitude: true, longitude: true } });
    const points = pickupPoints(job.order);
    const inside = riders.map(r => ({ id: r.id, meters: Math.min(...points.map(point => metersBetween(point, { lat: Number(r.latitude), lng: Number(r.longitude) }))) }))
      .filter(r => r.meters <= radius && r.meters > inner).sort((a, b) => a.meters - b.meters || a.id.localeCompare(b.id)).slice(0, oneLook.checked);
    const ranked: Candidate[] = [], roads = { left: oneLook.onRoad };
    for (const r of inside) if (roads.left > 0) try { ranked.push(await this.candidate(job.orderId,r.id,roads)); } catch (error) { this.logger.debug({ event: 'dispatch.candidate.skipped', jobId: job.id, ...errorSummary(error) }); } /* fail closed; no coordinates or provider text */
    ranked.sort((a,b) => a.score-b.score || a.plan.seconds-b.plan.seconds || a.riderId.localeCompare(b.riderId));
    const legacy = job.offers.some(o => o.state === 'OFFERED' && o.expiresAt <= now);
    if (!ranked.length && !legacy) { this.looked.set(id, { start: cycle.start.valueOf(), radius }); if (!ring) await touch(); return; }
    const done = await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${job.orderId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "DispatchJob" WHERE id=${id} FOR UPDATE`;
      const current = await tx.dispatchJob.findUniqueOrThrow({ where: { id }, include: { order: { include: orderInclude } } });
      if (current.version !== job.version || !['SINGLE','GROUP'].includes(current.state) || current.order.cancellations.length) return false;
      // Offers made before automatic offers stopped running out (an hour), or by staff: closed as before.
      const expiring = await tx.dispatchOffer.findMany({ where: { jobId: id, state: 'OFFERED', expiresAt: { lte: now } }, select: { id: true } });
      const expired = await tx.dispatchOffer.updateMany({ where: { jobId: id, state: 'OFFERED', expiresAt: { lte: now } }, data: { state: 'EXPIRED' } });
      if (expired.count) await event(tx,id,'OFFERS_EXPIRED',null,{ count: expired.count, offerIds: expiring.map(o => o.id) });
      for (const riderId of ranked.map(candidate => candidate.riderId).sort()) await tx.$queryRaw`SELECT id FROM "Rider" WHERE id=${riderId} FOR UPDATE`;
      const chosen: Candidate[] = [];
      const currentPolicy = await tx.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: job.regionId, vehicleType: job.order.chosenVehicleType! } } });
      for (const candidate of ranked) if (currentPolicy?.version === candidate.policyVersion && await tx.rider.findFirst({ where: { id: candidate.riderId, operationVersion: candidate.riderVersion, status: 'ACTIVE', online: true, regionId: job.regionId, vehicleType: job.order.chosenVehicleType!, locationConsentAt: { not: null }, locationAt: { gte: new Date(Date.now() - policy.locationMaxAgeSeconds * 1000) }, user: { isActive: true, role: 'RIDER' } }, select: { id: true } })) chosen.push(candidate);
      if (!chosen.length) { await tx.dispatchJob.update({ where: { id }, data: { version: { increment: 1 } } }); return true; }
      await tx.dispatchJob.update({ where: { id }, data: { state: 'GROUP', version: { increment: 1 } } });
      const expiresAt = new Date(Date.now()+openOfferMs);
      // A Rider offered again in a later look (back online, or a new cycle) reuses their row (one row per job and Rider).
      for (const r of chosen) await tx.dispatchOffer.upsert({ where: { jobId_riderId: { jobId: id, riderId: r.riderId } }, create: { jobId: id, riderId: r.riderId, expiresAt, scoreSeconds: r.score, routeVersion: r.routeVersion }, update: { state: 'OFFERED', expiresAt, scoreSeconds: r.score, routeVersion: r.routeVersion } });
      await event(tx,id,'OFFERS_CREATED',null,{ stage: 'GROUP', radiusMeters: radius, candidateCount: chosen.length, riderIds: chosen.map(c => c.riderId) });
      return true;
    });
    if (done) this.looked.set(id, { start: cycle.start.valueOf(), radius });
  }
  async reject(user: Principal, id: string, key: unknown, body: unknown) {
    const r = await riderSelf(this.db,user); const input = object(body,['reason']); const reason = text(input.reason,'reason',500);
    const offer = await this.db.dispatchOffer.findFirst({ where: { id, riderId: r.id }, include: { job: { select: { orderId: true } } } }); if (!offer) throw new NotFoundException();
    await this.mutations.run(user,key,`offer:${id}:reject`,body,async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${offer.job.orderId} FOR UPDATE`;
      if ((await tx.dispatchOffer.updateMany({ where: { id, riderId: r.id, state: 'OFFERED', expiresAt: { gt: new Date() } }, data: { state: 'REJECTED' } })).count !== 1) throw new ConflictException('Offer no longer open');
      await event(tx,offer.jobId,'OFFER_REJECTED',user.id,{ offerId: id, reason }); return { rejected: true };
    });
    // A "no" takes it off this Rider's screen only; the search goes on for the others.
    await this.advance(offer.jobId); return { rejected: true };
  }
  async accept(user: Principal, id: string, key: unknown, body: unknown) {
    const r = await riderSelf(this.db,user); object(body,[]);
    const offer = await this.db.dispatchOffer.findFirst({ where: { id, riderId: r.id }, include: { job: true } }); if (!offer) throw new NotFoundException();
    const operation = `offer:${id}:accept`, closed = () => this.mutations.run(user,key,operation,body,tx => this.closedOffer(tx,id));
    if (offer.state !== 'OFFERED' || offer.expiresAt <= new Date()) return closed();
    let candidate: Candidate;
    try { candidate = await this.candidate(offer.job.orderId,r.id); }
    // Two presses at once: the one that came second is told who has the order, not a technical reason.
    catch (error) { if (await this.db.dispatchJob.count({ where: { id: offer.jobId, state: { in: ['ASSIGNED','COMPLETED'] } } })) return closed(); throw error; }
    return this.assign(user,key,operation,body,offer.id,offer.jobId,candidate);
  }
  /** «قبول» on an offer that is not open any more. The Rider who has the order (a second tap after a lost answer) gets the first answer again. */
  private async closedOffer(tx: Tx, offerId: string) {
    const offer = await tx.dispatchOffer.findUniqueOrThrow({ where: { id: offerId }, include: { job: { select: { orderId: true, state: true } } } }), { orderId, state } = offer.job;
    const mine = offer.state === 'ACCEPTED' ? await tx.dispatchRoute.findFirst({ where: { riderId: offer.riderId, assignments: { some: { orderId, active: true } } }, select: { id: true, _count: { select: { assignments: { where: { active: true } } } } } }) : null;
    if (mine) return { routeId: mine.id, orderId, activeMasterOrderCount: mine._count.assignments };
    throw new ConflictException(offer.state !== 'ACCEPTED' && ['ASSIGNED','COMPLETED'].includes(state) ? takenByAnother : 'Offer expired or closed');
  }
  private async assign(user: Principal, key: unknown, operation: string, body: unknown, offerId: string, jobId: string, proposal: Candidate) {
    return this.mutations.run(user,key,operation,body,async tx => {
      // Use one rounded trusted DB instant for assignment and acceptance proof;
      // application clock skew must not invalidate a genuine explicit consent.
      const [{ acceptedAt }] = await tx.$queryRaw<{acceptedAt:Date}[]>`SELECT transaction_timestamp()::timestamptz(3) AS "acceptedAt"`;
      for (const id of Object.keys(proposal.orderVersions).sort()) await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Rider" WHERE id=${proposal.riderId} FOR UPDATE`;
      const offer = await tx.dispatchOffer.findUniqueOrThrow({ where: { id: offerId }, include: { job: { include: { order: { include: orderInclude } } } } });
      const rider = await tx.rider.findUniqueOrThrow({ where: { id: proposal.riderId }, include: { user: true } });
      const policy = await tx.vehiclePolicy.findUniqueOrThrow({ where: { regionId_vehicleType: { regionId: rider.regionId, vehicleType: rider.vehicleType } } });
      const route = await tx.dispatchRoute.findUnique({ where: { riderId: rider.id }, include: { assignments: { where: { active: true } } } });
      if (offer.state !== 'OFFERED' && ['ASSIGNED','COMPLETED'].includes(offer.job.state)) return this.closedOffer(tx,offerId);
      if (offer.state !== 'OFFERED' || offer.expiresAt <= new Date() || ['FROZEN','ASSIGNED','COMPLETED'].includes(offer.job.state) || rider.userId !== user.id || !rider.user.isActive || rider.user.role !== 'RIDER' || rider.status !== 'ACTIVE' || !rider.online || !rider.locationConsentAt || !rider.locationAt || Date.now()-rider.locationAt.valueOf() > policy.locationMaxAgeSeconds*1000 || rider.operationVersion !== proposal.riderVersion || policy.version !== proposal.policyVersion || (route?.version ?? 0) !== proposal.routeVersion || route?.isFrozen || (route?.assignments.length ?? 0) >= (rider.maxOrdersOverride ?? policy.maxOrders) || Date.now()-proposal.plan.road.obtainedAt > policy.routeMaxAgeSeconds*1000) throw new ConflictException('Offer, rider, route or policy changed; rematch');
      const activeIds = [...(route?.assignments.map(a => a.orderId) ?? []),offer.job.orderId].sort();
      if (JSON.stringify(activeIds) !== JSON.stringify(Object.keys(proposal.orderVersions).sort())) throw new ConflictException('Batch changed');
      const orders: WorkOrder[] = [];
      for (const id of activeIds) {
        const o = await tx.order.findUniqueOrThrow({ where: { id }, include: orderInclude }); operational(o);
        if (o.version !== proposal.orderVersions[id]) throw new ConflictException('Order readiness changed');
        for (const child of openShops(o.vendorOrders).filter(c => c.status !== 'PICKED_UP')) {
          if (!child.branch.isActive || !child.branch.vendor.isActive || !quotedPickup(o, child)) throw new ConflictException('Pickup location or availability changed');
        }
        orders.push(o);
      }
      if (await ridersReturningGoods(tx,rider.id)) throw new ConflictException('Rider still holds goods awaiting return');
      if ((await commissionDue(tx,rider.id)).overdue) throw new ConflictException('Commission overdue');
      const cash = await riderReservedCash(tx,rider.id,orders);
      if (cash > Math.min(policy.maxCashPiasters,rider.cashLimitPiasters ?? 0)) throw new ConflictException('Cash exposure changed');
      if (await tx.dispatchAssignment.count({ where: { orderId: offer.job.orderId, active: true } })) throw new ConflictException('Order already assigned');
      if (await sandboxRiderGoodsPaid(tx,offer.job.orderId) || await tx.sandboxCustodyEvent.count({where:{orderId:offer.job.orderId}}) || await tx.merchantPayment.count({ where: { vendorOrder: { orderId: offer.job.orderId }, OR: [{ paidAt: { not: null } }, { status: { not: 'UNPAID' } }] } })) throw new ConflictException('Custody review required');
      const saved = await tx.dispatchRoute.upsert({ where: { riderId: rider.id }, create: { riderId: rider.id, plan: JSON.parse(JSON.stringify(proposal.plan)) }, update: { plan: JSON.parse(JSON.stringify(proposal.plan)), version: { increment: 1 } } });
      await tx.dispatchAssignment.upsert({ where: { orderId: offer.job.orderId }, create: { orderId: offer.job.orderId, routeId: saved.id, acceptedAt }, update: { routeId: saved.id, active: true, acceptedAt } });
      await tx.dispatchOffer.update({ where: { id: offerId }, data: { state: 'ACCEPTED' } });
      await tx.dispatchOffer.updateMany({ where: { jobId, state: 'OFFERED', id: { not: offerId } }, data: { state: 'REVOKED' } });
      await tx.dispatchJob.update({ where: { id: jobId }, data: { state: 'ASSIGNED', version: { increment: 1 } } });
      await emitOrderNotice(tx, offer.job.orderId, 'ORDER_ASSIGNED', `assignment:${offerId}`);
      await event(tx,jobId,'RIDER_ACCEPTED_ASSIGNMENT',user.id,{ routeId: saved.id, riderId: rider.id, additionalOrder: activeIds.length > 1 },acceptedAt);
      return { routeId: saved.id, orderId: offer.job.orderId, activeMasterOrderCount: activeIds.length };
    });
  }
  async manual(user: Principal, id: string, key: unknown, body: unknown) {
    const job = await this.db.dispatchJob.findUnique({ where: { id }, include: { offers: true } }); if (!job) throw new NotFoundException();
    await regionAdmin(this.db,user,job.regionId); const input = object(body,['riderId','reason','expectedVersion']); const riderId = text(input.riderId,'riderId',64), reason = text(input.reason,'reason',500);
    const replay = await this.mutations.replay(user,key,`dispatch:${id}:manual-offer`,body); if (replay) return replay;
    const expectedVersion = input.expectedVersion === undefined ? job.version : integer(input.expectedVersion,'expectedVersion');
    if (expectedVersion !== job.version) throw new ConflictException('Job changed; refresh before offering');
    const plan = await this.candidate(job.orderId,riderId);
    return this.mutations.run(user,key,`dispatch:${id}:manual-offer`,body,async tx => {
      await regionAdmin(tx,user,job.regionId);
      if (!await tx.user.findFirst({ where: { id: user.id, isActive: true, role: user.role } })) throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${job.orderId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Rider" WHERE id=${riderId} FOR UPDATE`;
      const current = await tx.dispatchJob.findUniqueOrThrow({ where: { id }, include: { order: { include: orderInclude } } }); operational(current.order);
      if (current.order.regionId !== job.regionId) throw new NotFoundException();
      if (current.version !== expectedVersion) throw new ConflictException('Job changed; refresh before offering');
      if (['ASSIGNED','COMPLETED','FROZEN'].includes(current.state)) throw new ConflictException('Job not available');
      const policy = await tx.vehiclePolicy.findUniqueOrThrow({ where: { regionId_vehicleType: { regionId: job.regionId, vehicleType: current.order.chosenVehicleType! } } });
      if (policy.version !== plan.policyVersion || !await tx.rider.findFirst({ where: { id: riderId, operationVersion: plan.riderVersion, status: 'ACTIVE', online: true, regionId: job.regionId, vehicleType: current.order.chosenVehicleType!, locationConsentAt: { not: null }, locationAt: { gte: new Date(Date.now() - policy.locationMaxAgeSeconds * 1000) }, user: { isActive: true, role: 'RIDER' } }, select: { id: true } })) throw new ConflictException('Candidate changed; refresh before offering');
      await tx.dispatchOffer.updateMany({ where: { jobId: id, state: 'OFFERED' }, data: { state: 'REVOKED' } });
      const offer = await tx.dispatchOffer.upsert({ where: { jobId_riderId: { jobId: id, riderId } }, create: { jobId: id, riderId, scoreSeconds: plan.score, routeVersion: plan.routeVersion, expiresAt: new Date(Date.now()+policy.offerTtlSeconds*1000) }, update: { state: 'OFFERED', scoreSeconds: plan.score, routeVersion: plan.routeVersion, expiresAt: new Date(Date.now()+policy.offerTtlSeconds*1000) } });
      await tx.dispatchJob.update({ where: { id }, data: { state: 'ADMIN', version: { increment: 1 } } });
      await event(tx,id,'ADMIN_OFFER_CREATED',user.id,{ offerId: offer.id, reason }); return { offerId: offer.id, requiresRiderAcceptance: true };
    });
  }
  async self(user: Principal) {
    const rider = await riderSelf(this.db,user);
    const route = await this.db.dispatchRoute.findUnique({ where: { riderId: rider.id }, include: { assignments: { where: { active: true }, select: { orderId: true, order: { select: { regionId: true, locationConsentAt: true } } } } } });
    const offers = await this.db.dispatchOffer.findMany({ where: { riderId: rider.id, state: 'OFFERED', expiresAt: { gt: new Date() }, job: { state: { notIn: ['ASSIGNED','COMPLETED','FROZEN'] }, order: { cancellations: { none: { status: { in: ['REQUESTED','PROCESSING','DISPUTED'] } } } } } }, select: { id: true, expiresAt: true, scoreSeconds: true, job: { select: { orderId: true, order: { select: { kind: true, isSandbox: true, paymentMethod: true, parcel: { select: { size: true } }, deliveryFeePiasters: true, commissionBpsSnapshot: true, routeMeters: true, vendorOrders: { where: { status: { not: 'CANCELLED' } }, select: { itemTotalPiasters: true, shopDiscountPiasters: true, branch: { select: { label: true, vendor: { select: { name: true } } } }, sandboxFundingIntent: { select: { mode: true } } }, orderBy: { id: 'asc' } } } } } } } });
    // What a Rider needs to decide: the shops, the road, their own share and the cash they must pay. Nothing about the customer.
    const offered = offers.map(({ job: { order, orderId }, ...offer }) => {
      const fee = order.deliveryFeePiasters ?? 0, shops = order.vendorOrders;
      return { ...offer, job: { orderId }, kind: order.kind, parcelSize: order.parcel?.size ?? null, shops: shops.slice(0, 5).map(shop => shopPlace(shop.branch)), shopCount: shops.length, routeMeters: order.routeMeters,
        earningsPiasters: fee - Number(BigInt(fee) * BigInt(order.commissionBpsSnapshot ?? 0) / 10000n),
        // A real shop takes its goods after its own discount (payShop checks exactly that); practice payments are the full goods value.
        cashNeededPiasters: shops.reduce((sum, shop) => sum + (!order.isSandbox ? shopCash(shop) : !shop.sandboxFundingIntent || ['RIDER_COD', 'PLATFORM_RIDER'].includes(shop.sandboxFundingIntent.mode) ? shop.itemTotalPiasters : 0), 0),
        // Design v5 «خُد من العميل»: what a real cash-on-delivery shop order asks the customer for, the same sum the Rider
        // collects after pickup (cod/live-cod.ts toCollectPiasters: each shop's goods after its discount, plus the fee).
        // Practice orders and parcels have other payers, so they say nothing.
        customerCashPiasters: order.kind === 'STORE' && !order.isSandbox && order.paymentMethod === 'CASH_ON_DELIVERY' ? shops.reduce((sum, shop) => sum + shopCash(shop), 0) + fee : null };
    });
    const plan = route?.plan as unknown as Plan | undefined;
    const activeIds = new Set(route?.assignments.map(a => a.orderId));
    const safePlan = !!plan && Array.isArray(plan.stops) && plan.stops.every(s => activeIds.has(s.orderId)) && !!route?.assignments.length && route.assignments.every(a => a.order.regionId === rider.regionId && a.order.locationConsentAt && plan.stops.some(s => s.orderId === a.orderId && s.kind === 'DROPOFF'));
    // Do not retain past customer destinations after assignments close, or
    // expose a mixed snapshot when a route needs an authoritative replan.
    const visibleRoute = route?.assignments.length ? { ...route, plan: safePlan ? route.plan : null, requiresRouteRefresh: !safePlan, assignments: route.assignments.map(a => ({ orderId: a.orderId })) } : null;
    // A Rider who made their own account (identity/email-accounts.ts) is told they wait, not that they were stopped.
    const awaitingApproval = rider.status === 'INACTIVE' && !!await this.db.joinRequest.count({ where: { userId: user.id, status: { in: ['NEW', 'CONTACTED'] } } });
    return { rider, awaitingApproval, activeMasterOrderCount: route?.assignments.length ?? 0, route: visibleRoute, offers: offered };
  }
  async job(user: Principal, id: string) {
    const job = await this.db.dispatchJob.findUnique({ where: { id }, select: jobView });
    if (!job || job.regionId !== job.order.regionId) throw new NotFoundException();
    await regionAdmin(this.db,user,job.regionId); return job;
  }
  async monitor(user: Principal, regionId: string) {
    await regionAdmin(this.db,user,regionId);
    return this.db.dispatchJob.findMany({ where: { regionId, order: { regionId } }, take: 100, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], select: jobView });
  }
  /** Accounts granted to the region that nobody gave a vehicle and limits yet. */
  async ridersWithoutProfile(user: Principal, regionId: string) {
    await regionAdmin(this.db,user,regionId);
    return this.db.user.findMany({ where: { role: 'RIDER', isActive: true, rider: null, regions: { some: { regionId } } }, select: { id: true, displayName: true }, orderBy: { id: 'asc' }, take: 100 });
  }
  async riders(user: Principal, regionId: string, after?: string) {
    await regionAdmin(this.db,user,regionId);
    const rows = await this.db.rider.findMany({ where: { regionId, ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: 'asc' }, take: 100, include: { user: { select: { displayName: true } }, photos: { where: { status: { in: ['APPROVED', 'PENDING'] } }, select: { id: true, status: true }, take: 2 }, anythingOrders: { where: { status: { in: ['ACCEPTED', 'PURCHASED'] } }, select: { id: true }, take: 1 }, dispatchRoute: { select: { isFrozen: true, _count: { select: { assignments: { where: { active: true } } } } } } } });
    const policies = await this.db.vehiclePolicy.findMany({ where: { regionId } });
    return rows.map(({ user: identity, photos, anythingOrders, ...r }) => {
      const age = policies.find(p => p.vehicleType === r.vehicleType)?.locationMaxAgeSeconds ?? 0;
      const locationFresh = !!r.locationConsentAt && !!r.locationAt && Date.now()-r.locationAt.valueOf() <= age*1000;
      return { ...r, displayName: identity.displayName, hasPhoto: photos.some(p => p.status === 'APPROVED'), waitingPhotoId: photos.find(p => p.status === 'PENDING')?.id ?? null, locationFresh, latitude: locationFresh ? r.latitude : null, longitude: locationFresh ? r.longitude : null, activeMasterOrderCount: r.dispatchRoute?._count.assignments ?? 0, holdsAnything: anythingOrders.length > 0 };
    });
  }
  async tick(user: Principal, regionId: string) { await regionAdmin(this.db,user,regionId); await this.tickSystem(regionId); return { processed: true }; }
  /**
   * Keeps assigned routes current: a plan past half of routeMaxAgeSeconds is timed again from the Rider's fresh
   * position, same stops in the same order. Only when the Rider's position is fresh, never on a frozen route, and
   * only if nothing else changed the route meanwhile (version guard). The version is not raised, so open offers stay valid.
   */
  private async retimeRoutes(regionId?: string) {
    const routes = await this.db.dispatchRoute.findMany({ where: { isFrozen: false, assignments: { some: { active: true } }, ...(regionId ? { rider: { regionId } } : {}) }, orderBy: { updatedAt: 'asc' }, take: 50, include: { rider: true } });
    const now = Date.now();
    for (const route of routes) {
      const plan = route.plan as unknown as Plan, rider = route.rider;
      if (!plan || !Array.isArray(plan.stops) || !plan.stops.length || !plan.road || !Number.isSafeInteger(plan.road.obtainedAt)) continue;
      const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: rider.regionId, vehicleType: rider.vehicleType } } });
      if (!policy || Math.max(now - plan.road.obtainedAt, now - route.updatedAt.valueOf()) < policy.routeMaxAgeSeconds * 500) continue;
      if (!rider.online || !rider.locationConsentAt || !rider.locationAt || rider.latitude === null || rider.longitude === null || now - rider.locationAt.valueOf() > policy.locationMaxAgeSeconds * 1000) continue;
      try {
        const fresh = await retimedPlan(this.routing, plan, rider.vehicleType, { lat: Number(rider.latitude), lng: Number(rider.longitude) });
        await this.db.dispatchRoute.updateMany({ where: { id: route.id, version: route.version, isFrozen: false }, data: { plan: JSON.parse(JSON.stringify(fresh)) } });
      } catch (error) { this.logger.debug({ event: 'dispatch.retime.skipped', routeId: route.id, ...errorSummary(error) }); } // stays STALE; retried next round
    }
  }
  private async tickSystem(regionId?: string) {
    if (this.ticking) return; this.ticking = true;
    try {
      // Scheduled orders whose dispatch start has come get their job first, once each (F10.7).
      try { await activateScheduledOrders(this.db, regionId); } catch (error) { this.logger.warn({ event: 'dispatch.scheduled.failed', ...errorSummary(error) }); }
      // Jobs without an open offer, and every topUpMs those with one, to add Riders who came online or closer since.
      const jobs = await this.db.dispatchJob.findMany({ where: { ...(regionId ? { regionId } : {}), state: { in: ['SINGLE','GROUP'] }, OR: [{ offers: { none: { state: 'OFFERED', expiresAt: { gt: new Date() } } } }, { updatedAt: { lt: new Date(Date.now() - topUpMs) } }] }, take: 100, orderBy: { updatedAt: 'asc' } });
      for (const job of jobs) try { await this.advance(job.id); } catch (error) { const entry = { event: 'dispatch.job.failed', jobId: job.id, ...errorSummary(error) }; if (error instanceof HttpException) this.logger.debug(entry); else this.logger.warn(entry); } /* retryable; nothing assigned. Expected refusals (no rider, no road provider) only at debug */
      const expiredManual = await this.db.dispatchJob.findMany({ where: { ...(regionId ? { regionId } : {}), state: 'ADMIN', offers: { some: { state: 'OFFERED', expiresAt: { lte: new Date() } } } }, take: 100 });
      for (const job of expiredManual) await this.db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${job.orderId} FOR UPDATE`;
        const changed = await tx.dispatchOffer.updateMany({ where: { jobId: job.id, state: 'OFFERED', expiresAt: { lte: new Date() } }, data: { state: 'EXPIRED' } });
        if (changed.count) await event(tx,job.id,'ADMIN_OFFER_EXPIRED',null,{ count: changed.count });
      });
      try { await this.retimeRoutes(regionId); } catch (error) { this.logger.warn({ event: 'dispatch.retime.failed', ...errorSummary(error) }); }
      await this.db.rider.updateMany({ where: { ...(regionId ? { regionId } : {}), locationAt: { lt: new Date(Date.now()-86400000) } }, data: { latitude: null, longitude: null, locationAt: null, online: false, operationVersion: { increment: 1 } } });
      await this.db.deliveryQuote.deleteMany({ where: { ...(regionId ? { regionId } : {}), expiresAt: { lt: new Date(Date.now()-86400000) }, order: null } });
    } finally { this.ticking = false; }
  }
}
