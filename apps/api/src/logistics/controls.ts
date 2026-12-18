import { emitDispatchNotices } from './dispatch-notices';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VehicleType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { boolean, coordinate, integer, object, text } from '../validation';
import { branchScope } from '../commerce/access';
import { requestOrigin } from '../request-context';
import { SearchPolicy, searchDefaults, unsafeSearch } from './search-radius';

export type Tx = Prisma.TransactionClient;
export function vehicle(value: unknown): VehicleType {
  if (!Object.values(VehicleType).includes(value as VehicleType)) throw new ConflictException('Invalid vehicle');
  return value as VehicleType;
}
export function tags(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 32 || value.some(v => typeof v !== 'string' || !/^[A-Z_]{1,40}(?::[A-Z_]{1,40})?$/.test(v))) throw new ConflictException('Invalid cargo constraints');
  return [...new Set(value)].sort();
}
export async function regionAdmin(tx: Tx, user: Principal, regionId: string): Promise<void> {
  if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException();
  if (!await tx.region.findFirst({ where: { id: regionId, ...(user.role === 'SUPER_ADMIN' ? {} : { members: { some: { userId: user.id } } }) } })) throw new NotFoundException();
}
export async function riderSelf(tx: Tx, user: Principal) {
  if (user.role !== 'RIDER') throw new ForbiddenException();
  const rider = await tx.rider.findUnique({ where: { userId: user.id } });
  if (!rider) throw new NotFoundException(); return rider;
}
export const audit = (tx: Tx, user: Principal, action: string, id: string, reason: string) => tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'Logistics', entityId: id, detailJson: { reason } } });

@Injectable()
export class LogisticsControls {
  private readonly positions = new AttemptLimit('rider:location', 120, 'Too many location updates');
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  async settings(user: Principal, regionId: string) {
    await regionAdmin(this.db,user,regionId);
    return { policies: await this.db.vehiclePolicy.findMany({ where: { regionId } }), tariffs: await this.db.pricingRule.findMany({ where: { regionId }, orderBy: { createdAt: 'desc' }, take: 100 }) };
  }
  async policy(user: Principal, regionId: string, kind: VehicleType, key: unknown, body: unknown) {
    await regionAdmin(this.db, user, regionId);
    const fields = ['maxOrders','maxWeightGrams','maxVolumeCm3','maxCashPiasters','maxDetourSeconds','maxDetourBps','maxReadyWaitSeconds','maxDeliverySeconds','offerTtlSeconds','groupSize','quoteTtlSeconds','locationMaxAgeSeconds','routeMaxAgeSeconds'] as const;
    // The expanding search (search-radius.ts); left out, a field keeps its saved value (or the default).
    const searchFields = ['searchStartMeters','searchStepMeters','searchStepSeconds','searchMaxMeters'] as const;
    const input = object(body, [...fields, ...searchFields, 'expectedVersion','cargoClasses','incompatibleCargoPairs','reason']);
    const searchInput = Object.fromEntries(searchFields.filter(f => input[f] !== undefined).map(f => [f, integer(input[f], f, 1)])) as Partial<SearchPolicy>;
    const version = integer(input.expectedVersion, 'expectedVersion'); const reason = text(input.reason, 'reason', 500);
    const data = Object.fromEntries(fields.map(f => [f, integer(input[f], f, ['maxCashPiasters','maxDetourSeconds','maxReadyWaitSeconds','maxDetourBps'].includes(f) ? 0 : 1)])) as unknown as Record<typeof fields[number], number>;
    if (data.groupSize > 10 || data.quoteTtlSeconds > 300 || data.offerTtlSeconds > 300 || data.locationMaxAgeSeconds > 300 || data.routeMaxAgeSeconds > 300 || data.maxDeliverySeconds > 86400 || data.maxDetourBps > 10000) throw new ConflictException('Unsafe policy bounds');
    const cargoClasses = tags(input.cargoClasses), incompatibleCargoPairs = tags(input.incompatibleCargoPairs);
    if (!cargoClasses.length || cargoClasses.some(v => v.includes(':')) || incompatibleCargoPairs.some(v => v.split(':').length !== 2 || v.split(':').some(c => !cargoClasses.includes(c)))) throw new ConflictException('Invalid compatibility policy');
    return this.mutations.run(user, key, `policy:${regionId}:${kind}`, body, async tx => {
      await regionAdmin(tx, user, regionId);
      const old = await tx.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } } });
      if ((old?.version ?? 0) !== version) throw new ConflictException('Policy changed');
      const search: SearchPolicy = { ...searchDefaults, ...(old ? { searchStartMeters: old.searchStartMeters, searchStepMeters: old.searchStepMeters, searchStepSeconds: old.searchStepSeconds, searchMaxMeters: old.searchMaxMeters } : {}), ...searchInput };
      if (unsafeSearch(search)) throw new ConflictException('Unsafe search radius');
      const result = await tx.vehiclePolicy.upsert({ where: { regionId_vehicleType: { regionId, vehicleType: kind } }, create: { regionId, vehicleType: kind, ...data, ...search, cargoClasses, incompatibleCargoPairs }, update: { ...data, ...search, cargoClasses, incompatibleCargoPairs, version: { increment: 1 } } });
      await audit(tx, user, 'VEHICLE_POLICY_SET', result.id, reason); return result;
    });
  }
  async tariff(user: Principal, regionId: string, kind: VehicleType, key: unknown, body: unknown) {
    await regionAdmin(this.db, user, regionId);
    const input = object(body, ['basePiasters','perStartedKmPiasters','extraPickupPiasters','minPiasters','commissionBps','reason']);
    const data = { basePiasters: integer(input.basePiasters,'basePiasters'), perStartedKmPiasters: integer(input.perStartedKmPiasters,'perStartedKmPiasters'), extraPickupPiasters: integer(input.extraPickupPiasters,'extraPickupPiasters'), minPiasters: integer(input.minPiasters,'minPiasters'), commissionBps: integer(input.commissionBps,'commissionBps') };
    if (data.commissionBps > 10000) throw new ConflictException('Invalid commission');
    const reason = text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `tariff:${regionId}:${kind}`, body, async tx => {
      await regionAdmin(tx, user, regionId);
      await tx.$queryRaw`SELECT id FROM "Region" WHERE id=${regionId} FOR UPDATE`;
      const old = await tx.pricingRule.findFirst({ where: { regionId, vehicleType: kind }, orderBy: { version: 'desc' } });
      const result = await tx.pricingRule.create({ data: { regionId, vehicleType: kind, version: (old?.version ?? 0) + 1, effectiveFrom: new Date(), ...data } });
      await audit(tx, user, 'TARIFF_VERSION_CREATED', result.id, reason); return result;
    });
  }
  async rider(user: Principal, key: unknown, body: unknown) {
    const input = object(body, ['userId','regionId','vehicleType','status','capacityWeightGrams','capacityVolumeCm3','cargoClasses','maxOrdersOverride','cashLimitPiasters','settlementCycle','expectedVersion','reason']);
    const userId = text(input.userId,'userId',64), regionId = text(input.regionId,'regionId',64), kind = vehicle(input.vehicleType);
    await regionAdmin(this.db, user, regionId);
    const old = await this.db.rider.findUnique({ where: { userId } });
    if (old) await regionAdmin(this.db, user, old.regionId);
    const version = integer(input.expectedVersion,'expectedVersion'); const reason = text(input.reason,'reason',500);
    if (!['ACTIVE','INACTIVE','SUSPENDED'].includes(String(input.status))) throw new ConflictException('Invalid rider status');
    // Omitted keeps the current cycle. Closed statements are never recalculated.
    if (input.settlementCycle !== undefined && input.settlementCycle !== 'WEEKLY' && input.settlementCycle !== 'MONTHLY') throw new ConflictException('Invalid settlement cycle');
    const data = { regionId, vehicleType: kind, status: input.status as 'ACTIVE'|'INACTIVE'|'SUSPENDED', capacityWeightGrams: integer(input.capacityWeightGrams,'capacityWeightGrams',1), capacityVolumeCm3: integer(input.capacityVolumeCm3,'capacityVolumeCm3',1), cargoClasses: tags(input.cargoClasses), maxOrdersOverride: input.maxOrdersOverride === null ? null : integer(input.maxOrdersOverride,'maxOrdersOverride',1), cashLimitPiasters: integer(input.cashLimitPiasters,'cashLimitPiasters'), ...(input.settlementCycle === undefined ? {} : { settlementCycle: input.settlementCycle as 'WEEKLY'|'MONTHLY' }) };
    return this.mutations.run(user, key, `rider:${userId}:settings`, body, async tx => {
      await regionAdmin(tx,user,regionId);
      const current = await tx.rider.findUnique({ where: { userId } });
      if (current) await regionAdmin(tx,user,current.regionId);
      if ((current?.operationVersion ?? 0) !== version) {
        // Stopping a Rider must always work, even while their own app keeps changing the version. Other fields stay as they are.
        if (!current || data.status === 'ACTIVE') throw new ConflictException('Rider changed');
        const stopped = await tx.rider.update({ where: { userId }, data: { status: data.status, online: false, operationVersion: { increment: 1 } } });
        await audit(tx,user,'RIDER_STOPPED',stopped.id,reason); return { id: stopped.id, operationVersion: stopped.operationVersion };
      }
      if (!await tx.user.findFirst({ where: { id: userId, role: 'RIDER', isActive: true } })) throw new ConflictException('Eligible rider identity required');
      if (current && (current.regionId !== regionId || current.vehicleType !== kind) && await tx.dispatchAssignment.count({ where: { active: true, route: { riderId: current.id } } })) throw new ConflictException('Cannot change vehicle/region while carrying orders');
      if (current && current.regionId !== regionId) {
        // Commission belongs to the region where the delivery happened, and returned goods must be handed back there.
        const [left] = await tx.$queryRaw<{ left: boolean }[]>`SELECT EXISTS(SELECT 1 FROM "SandboxDeliveryCompletion" c WHERE c."riderId"=${current.id} AND NOT EXISTS(SELECT 1 FROM "SandboxSettlementLine" l WHERE l."completionId"=c.id))
          OR (SELECT cases FROM sandbox_rider_held_returns(${current.id}))>0 AS left`;
        if (left.left) throw new ConflictException('Close the Rider statement and returns before changing region');
      }
      const result = await tx.rider.upsert({ where: { userId }, create: { userId, ...data }, update: { ...data, operationVersion: { increment: 1 }, ...(data.status !== 'ACTIVE' ? { online: false } : {}) } });
      if (current && current.regionId !== regionId) { await tx.regionMembership.deleteMany({ where: { userId } }); await tx.regionMembership.create({ data: { userId, regionId } }); }
      await audit(tx,user,'RIDER_SETTINGS_SET',result.id,reason); return { id: result.id, operationVersion: result.operationVersion };
    });
  }
  async availability(user: Principal, key: unknown, body: unknown) {
    await riderSelf(this.db,user); const input = object(body,['online','locationConsent']);
    const online = boolean(input.online,'online'), consent = boolean(input.locationConsent,'locationConsent');
    if (online && !consent) throw new ConflictException('Online matching requires location consent');
    return this.mutations.run(user,key,'rider:availability',body, async tx => {
      const r = await riderSelf(tx,user);
      if (online && r.status !== 'ACTIVE') throw new ConflictException('Rider not active');
      const open = !online ? await tx.dispatchOffer.findMany({ where: { riderId: r.id, state: 'OFFERED' }, include: { job: { select: { orderId: true } } } }) : [];
      for (const orderId of [...new Set(open.map(offer => offer.job.orderId))].sort()) await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${orderId} FOR UPDATE`;
      await tx.rider.update({ where: { id: r.id }, data: { online, locationConsentAt: consent ? r.locationConsentAt ?? new Date() : null, ...(!consent ? { latitude: null, longitude: null, locationAt: null } : {}), operationVersion: { increment: 1 } } });
      if (!online) {
        await tx.dispatchOffer.updateMany({ where: { riderId: r.id, state: 'OFFERED' }, data: { state: 'REVOKED' } });
        for (const offer of open) { await tx.dispatchEvent.create({ data: { jobId: offer.jobId, actorId: user.id, action: 'RIDER_OFFLINE_OFFER_REVOKED', detail: { offerId: offer.id } } }); await emitDispatchNotices(tx, offer.jobId); }
      }
      await audit(tx,user,'RIDER_AVAILABILITY_CHANGED',r.id,online ? 'Rider online with consent' : 'Rider offline');
      return { online, locationConsent: consent };
    });
  }
  async location(user: Principal, body: unknown) {
    await riderSelf(this.db,user); const input = object(body,['latitude','longitude']);
    const latitude = coordinate(input.latitude,'latitude',90), longitude = coordinate(input.longitude,'longitude',180);
    await this.positions.hit(this.db, user.id);
    // The newest position simply wins, so there is no stored receipt that could reveal older ones,
    // and no version change that would compete with staff editing this Rider.
    const { count } = await this.db.rider.updateMany({ where: { userId: user.id, locationConsentAt: { not: null }, user: { role: 'RIDER', isActive: true } }, data: { latitude, longitude, locationAt: new Date() } });
    if (!count) throw new ConflictException('Location consent required');
    return { recorded: true };
  }
  async readiness(user: Principal, id: string, key: unknown, body: unknown) {
    const scope = branchScope(user);
    const child = await this.db.vendorOrder.findFirst({ where: { id, branch: scope }, include: { order: { select: { regionId: true } } } }); if (!child) throw new NotFoundException();
    if (['ADMIN','SUPER_ADMIN'].includes(user.role)) await regionAdmin(this.db,user,child.order.regionId);
    const input = object(body,['expectedVersion','readyAt','reason']); const version = integer(input.expectedVersion,'expectedVersion'), reason = text(input.reason,'reason',500);
    const readyAt = new Date(text(input.readyAt,'readyAt',40));
    if (!Number.isFinite(readyAt.valueOf()) || readyAt.valueOf() < Date.now()-1000 || readyAt.valueOf() > Date.now()+86400000) throw new ConflictException('Invalid readiness time');
    return this.mutations.run(user,key,`readiness:${id}`,body,async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${child.orderId} FOR UPDATE`;
      const current = await tx.vendorOrder.findFirst({ where: { id, branch: branchScope(user) }, include: { order: { include: { cancellations: true } } } });
      if (current && ['ADMIN','SUPER_ADMIN'].includes(user.role)) await regionAdmin(tx,user,current.order.regionId);
      if (!current || current.version !== version || !['PENDING','ACCEPTED','PREPARING','READY'].includes(current.status) || current.order.cancellations.some(c => c.status !== 'RESOLVED')) throw new ConflictException('Readiness changed or order frozen');
      await tx.vendorOrder.update({ where: { id }, data: { expectedReadyAt: readyAt, version: { increment: 1 } } });
      await tx.order.update({ where: { id: child.orderId }, data: { version: { increment: 1 } } });
      await audit(tx,user,'VENDOR_READINESS_SET',id,reason); return { id, readyAt, version: version+1 };
    });
  }
}
