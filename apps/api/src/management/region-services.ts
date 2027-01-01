import { Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Put, Req, ServiceUnavailableException, BadRequestException } from '@nestjs/common';
import { Prisma, RegionService } from '@prisma/client';
import { anythingRegions, assertAnythingRegion } from '../anything/anything-config';
import { assertLiveRegion, liveCodRegions } from '../cod/live-config';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { assertParcelRegion, parcelRegions } from '../parcels/parcel-config';
import { requestOrigin } from '../request-context';
import { assertRideRegion, liveRideRegions } from '../rides/ride-config';
import { boolean, integer, object, text } from '../validation';
import { Mutations } from './mutations';

/**
 * Per-region rollout (roadmap F13.8, docs/production/REGION_ROLLOUT.md).
 *
 * Two gates, safety first:
 * 1. The server settings (LIVE_COD_REGIONS, ANYTHING_ORDERS_REGIONS, PARCEL_REGIONS, LIVE_RIDE_REGIONS, LIVE_CHAT_ENABLED,
 *    CLINICS_ENABLED) stay the outer gate. Nothing here can open a service they keep closed.
 * 2. Inside that, a super admin can switch a service off (and back on) for one region from the portal. The switch is a
 *    RegionServiceSwitch row with a version and a reason, and every change writes a REGION_SERVICE_SET audit row.
 *
 * SHOP_PICKUP («استلام من المحل», docs/production/SHOP_PICKUP.md) is the one service that is closed by default: it stays
 * closed in a region until a super admin switches it on there, and it also needs SHOP_ORDERS open. PHARMACY_CHAT (a
 * customer's conversation with a pharmacy without an order, docs/production/PHARMACY_CHAT.md) is closed by default too,
 * and so is SHOP_CHAT (the same conversation with any other shop before an order, docs/production/SHOP_CHAT.md)
 * and CLINICS (booking at a clinic, docs/production/CLINICS.md).
 * PHARMACY_INVOICES (a pharmacy's priced invoice ordered from the cart, docs/production/PHARMACY_INVOICES.md) is closed by
 * default as well, and has a server setting of its own (PHARMACY_INVOICES_ENABLED), off unless it says true.
 *
 * Switching off stops new business only (availability, quotes, new orders, rides and parcels; chat on real orders), the
 * same way removing the region from the setting does. Orders already placed finish through their normal steps.
 *
 * The switches are read through a short cache (at most `cacheMs` old on another API instance; the instance that wrote
 * the change forgets its cache at once), so a change takes effect without restarting the API.
 */
export const regionServices: RegionService[] = ['SHOP_ORDERS', 'ANYTHING_ORDERS', 'PARCELS', 'RIDES', 'CHAT', 'SHOP_PICKUP', 'PHARMACY_CHAT', 'SHOP_CHAT', 'CLINICS', 'PHARMACY_INVOICES'];
/** Services that need a staff switch row with enabled=true; no row means closed (capability flags default off). */
export const closedByDefault: RegionService[] = ['SHOP_PICKUP', 'PHARMACY_CHAT', 'SHOP_CHAT', 'CLINICS', 'PHARMACY_INVOICES'];
export const cacheMs = 5_000;
type Db = { regionServiceSwitch: Prisma.TransactionClient['regionServiceSwitch'] };

type Switches = { off: Map<RegionService, Set<string>>; on: Map<RegionService, Set<string>> };
let cache: { at: number; rows: Switches } | null = null, generation = 0;
async function readSwitches(db: Db): Promise<Switches> {
  if (cache && Date.now() - cache.at < cacheMs) return cache.rows;
  const started = generation;
  const rows = await db.regionServiceSwitch.findMany({ select: { regionId: true, service: true, enabled: true } });
  const sets = () => new Map<RegionService, Set<string>>(regionServices.map(s => [s, new Set<string>()]));
  const found: Switches = { off: sets(), on: sets() };
  for (const row of rows) (row.enabled ? found.on : found.off).get(row.service)?.add(row.regionId);
  // A change made while this read ran must not be hidden by it.
  if (started === generation) cache = { at: Date.now(), rows: found };
  return found;
}
const offSwitches = async (db: Db) => (await readSwitches(db)).off;
/** Drops the cached switches; the next check reads the table. */
export function forgetSwitches() { cache = null; generation++; }

/** Regions where staff switched this service off. */
export async function regionsSwitchedOff(db: Db, service: RegionService): Promise<Set<string>> { return (await offSwitches(db)).get(service) ?? new Set(); }
/** Staff switched this service off in this region. */
export async function switchedOff(db: Db, regionId: string, service: RegionService): Promise<boolean> {
  return closedByDefault.includes(service) ? !(await readSwitches(db)).on.get(service)?.has(regionId) : (await regionsSwitchedOff(db, service)).has(regionId);
}
/**
 * The one check every new-business entry point makes after its server-setting check (assertLiveRegion and friends).
 * Answers 503 with the same message as a closed setting, so the apps show "not available in your area yet" as before.
 */
export async function assertSwitchedOn(db: Db, regionId: string, service: RegionService, message: string): Promise<void> {
  if (await switchedOff(db, regionId, service)) throw new ServiceUnavailableException(message);
}

export type ServerGate = { open: boolean; reason: 'NOT_IN_SERVER_SETTINGS' | 'SERVER_RULES_MISSING' | null };
const listed = (read: () => string[], regionId: string) => { try { return read().includes(regionId); } catch { return false; } };
const ruled = (check: () => unknown) => { try { check(); return true; } catch { return false; } };
/** The outer gate: what the server settings allow for this service in this region. */
export function serverGate(service: RegionService, regionId: string): ServerGate {
  const gate = (inList: boolean, rules: () => unknown): ServerGate => !inList ? { open: false, reason: 'NOT_IN_SERVER_SETTINGS' } : ruled(rules) ? { open: true, reason: null } : { open: false, reason: 'SERVER_RULES_MISSING' };
  switch (service) {
    case 'SHOP_ORDERS': return gate(listed(liveCodRegions, regionId), () => assertLiveRegion(regionId));
    case 'ANYTHING_ORDERS': return gate(listed(anythingRegions, regionId), () => assertAnythingRegion(regionId));
    case 'PARCELS': return gate(listed(parcelRegions, regionId), () => assertParcelRegion(regionId));
    case 'RIDES': return gate(listed(liveRideRegions, regionId), () => assertRideRegion(regionId));
    // Pickup is a real shop order: the same server settings open it.
    case 'SHOP_PICKUP': return gate(listed(liveCodRegions, regionId), () => assertLiveRegion(regionId));
    // Chat on real orders is one switch for the whole service (LIVE_CHAT_ENABLED), read here directly to avoid an import cycle with chat.ts.
    case 'CHAT': return process.env.LIVE_CHAT_ENABLED === 'true' ? { open: true, reason: null } : { open: false, reason: 'NOT_IN_SERVER_SETTINGS' };
    // Pharmacy chat is real chat: the same setting is its outer gate.
    case 'PHARMACY_CHAT': return process.env.LIVE_CHAT_ENABLED === 'true' ? { open: true, reason: null } : { open: false, reason: 'NOT_IN_SERVER_SETTINGS' };
    case 'CLINICS': return process.env.CLINICS_ENABLED === 'true' ? { open: true, reason: null } : { open: false, reason: 'NOT_IN_SERVER_SETTINGS' };
    case 'SHOP_CHAT': return process.env.LIVE_CHAT_ENABLED === 'true' ? { open: true, reason: null } : { open: false, reason: 'NOT_IN_SERVER_SETTINGS' };
    // An invoice is written in the chat and ordered as a real shop order, so it needs its own setting and both of theirs.
    case 'PHARMACY_INVOICES': return process.env.PHARMACY_INVOICES_ENABLED === 'true' && process.env.LIVE_CHAT_ENABLED === 'true' ? gate(listed(liveCodRegions, regionId), () => assertLiveRegion(regionId)) : { open: false, reason: 'NOT_IN_SERVER_SETTINGS' };
  }
}

/** Why a service is closed, in the order the portal explains it. */
export type ClosedReason = 'NOT_IN_SERVER_SETTINGS' | 'SERVER_RULES_MISSING' | 'REGION_INACTIVE' | 'STAFF_SWITCH' | 'PARENT_CLOSED' | 'REGION_PAUSED';
/** A service that works only inside another one: switched off there, it is closed too (live-cod.ts regionStatus, pharmacy-chat.ts). */
const insideOf: Partial<Record<RegionService, RegionService[]>> = { SHOP_PICKUP: ['SHOP_ORDERS'], PHARMACY_CHAT: ['CHAT'], SHOP_CHAT: ['CHAT'], PHARMACY_INVOICES: ['PHARMACY_CHAT', 'CHAT', 'SHOP_ORDERS'] };
const pausable: RegionService[] = ['SHOP_ORDERS', 'ANYTHING_ORDERS', 'PARCELS', 'RIDES', 'SHOP_PICKUP', 'PHARMACY_INVOICES'];

@Injectable()
export class RegionRolloutService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** Every region the actor may see (super admin: all; admin: their own) with each service and why it is closed. */
  async list(user: Principal) {
    if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException();
    const regions = await this.db.region.findMany({ where: user.role === 'SUPER_ADMIN' ? {} : { members: { some: { userId: user.id } } }, orderBy: { name: 'asc' }, take: 1000,
      select: { id: true, name: true, slug: true, isActive: true, livePausedAt: true, serviceSwitches: { select: { service: true, enabled: true, reason: true, version: true, updatedById: true, updatedAt: true } } } });
    const people = new Map((await this.db.user.findMany({ where: { id: { in: [...new Set(regions.flatMap(r => r.serviceSwitches.map(s => s.updatedById)))] } }, select: { id: true, displayName: true } })).map(u => [u.id, u.displayName]));
    return {
      canSwitch: user.role === 'SUPER_ADMIN', cacheSeconds: cacheMs / 1000,
      regions: regions.map(region => ({ id: region.id, name: region.name, slug: region.slug, isActive: region.isActive, paused: !!region.livePausedAt,
        services: regionServices.map(service => {
          const server = serverGate(service, region.id), switchOf = (name: RegionService) => region.serviceSwitches.find(s => s.service === name), row = switchOf(service);
          const isOn = (name: RegionService) => switchOf(name)?.enabled ?? !closedByDefault.includes(name), byDefault = closedByDefault.includes(service), enabled = isOn(service);
          const closedBy: ClosedReason | null = !server.open ? server.reason : !region.isActive ? 'REGION_INACTIVE' : !enabled ? 'STAFF_SWITCH' : insideOf[service]?.some(name => !isOn(name)) ? 'PARENT_CLOSED' : region.livePausedAt && pausable.includes(service) ? 'REGION_PAUSED' : null;
          return { service, open: closedBy === null, closedBy, serverOpen: server.open,
            switch: row ? { enabled: row.enabled, reason: row.reason, version: row.version, updatedAt: row.updatedAt, updatedBy: people.get(row.updatedById) ?? null } : { enabled, reason: null, version: 0, updatedAt: null, updatedBy: null }, closedByDefault: byDefault };
        }) })),
    };
  }

  /** Switches one service off or back on in one region. Super admin only, with a reason and the version last seen. */
  async set(user: Principal, regionId: string, rawService: string, key: unknown, body: unknown) {
    if (user.role !== 'SUPER_ADMIN') throw new ForbiddenException();
    text(regionId, 'regionId', 64);
    const service = regionServices.find(s => s === rawService);
    if (!service) throw new BadRequestException('Unknown service');
    const input = object(body, ['enabled', 'reason', 'expectedVersion']);
    const enabled = boolean(input.enabled, 'enabled'), reason = text(input.reason, 'reason', 500).trim(), expected = integer(input.expectedVersion, 'expectedVersion');
    if (!reason) throw new BadRequestException('A reason is required');
    const result = await this.mutations.run(user, key, `region-service:${regionId}:${service}`, body, async tx => {
      if (!await tx.user.findFirst({ where: { id: user.id, role: 'SUPER_ADMIN', isActive: true } })) throw new ForbiddenException();
      if (!await tx.region.findUnique({ where: { id: regionId }, select: { id: true } })) throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM "Region" WHERE id = ${regionId} FOR UPDATE`;
      const old = await tx.regionServiceSwitch.findUnique({ where: { regionId_service: { regionId, service } } });
      if ((old?.version ?? 0) !== expected) throw new ConflictException('The switch changed; refresh');
      const row = old
        ? await tx.regionServiceSwitch.update({ where: { regionId_service: { regionId, service } }, data: { enabled, reason, version: { increment: 1 }, updatedById: user.id, updatedAt: new Date() } })
        : await tx.regionServiceSwitch.create({ data: { regionId, service, enabled, reason, updatedById: user.id } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'REGION_SERVICE_SET', entityKind: 'Region', entityId: regionId, detailJson: { service, enabled, reason, version: row.version, before: old ? old.enabled : !closedByDefault.includes(service) } } });
      return { regionId, service, enabled: row.enabled, version: row.version };
    });
    forgetSwitches();
    return result;
  }
}

@Controller('api/admin')
class RegionRolloutController {
  constructor(private readonly rollout: RegionRolloutService) {}
  @Get('rollout') @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest) { return this.rollout.list(r.principal); }
  @Put('regions/:id/services/:service') @Header('Cache-Control', 'no-store') set(@Req() r: AuthRequest, @Param('id') id: string, @Param('service') service: string, @Body() b: unknown) { return this.rollout.set(r.principal, id, service, r.headers['idempotency-key'], b); }
}

@Module({ controllers: [RegionRolloutController], providers: [RegionRolloutService, Mutations] })
export class RegionRolloutModule {}

/** A view's chat button, closed when staff switched chat off in the order's region. */
export async function withRegionChat<T extends { chatAvailable: boolean }>(db: Db, regionId: string, view: T): Promise<T> {
  return view.chatAvailable && await switchedOff(db, regionId, 'CHAT') ? { ...view, chatAvailable: false } : view;
}
