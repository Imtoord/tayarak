import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, Put, Query, Req } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, isAdmin, Principal } from '../identity/identity';
import { Boundary, BoundaryError, pointInBoundary, validateBoundary } from '../domain/region-geometry';
import { insideRegion } from '../commerce/service-area';
import { coordinate, integer, object, text } from '../validation';
import { Mutations } from './mutations';
import { requestOrigin } from '../request-context';

const checks = new AttemptLimit('region:covers', 60, 'Too many checks; retry shortly');
const vertices = (boundary: unknown): number => {
  const b = boundary as Boundary | null; if (!b) return 0;
  const rings = b.type === 'Polygon' ? [b.coordinates] : b.coordinates;
  return rings.reduce((sum, polygon) => sum + polygon.reduce((n, ring) => n + ring.length, 0), 0);
};

/** The service-area boundary of a region. The real boundary is loaded by an administrator once the owner decides it (D3). */
@Injectable()
export class RegionBoundaryService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  private async region(user: Principal, id: string, db: Pick<Prisma.TransactionClient, 'region'> = this.db) {
    if (!isAdmin(user)) throw new ForbiddenException();
    const found = await db.region.findFirst({ where: { id, ...(user.role === UserRole.SUPER_ADMIN ? {} : { members: { some: { userId: user.id } } }) }, select: { id: true, boundary: true, boundaryVersion: true, boundaryMinLng: true, boundaryMinLat: true, boundaryMaxLng: true, boundaryMaxLat: true } });
    if (!found) throw new NotFoundException();
    return found;
  }
  async read(user: Principal, rawId: string) {
    const region = await this.region(user, text(rawId, 'regionId', 64));
    const history = await this.db.regionBoundaryVersion.findMany({ where: { regionId: region.id }, orderBy: { version: 'desc' }, take: 50, select: { version: true, boundary: true, reason: true, createdAt: true, actor: { select: { displayName: true } } } });
    return {
      regionId: region.id, version: region.boundaryVersion, boundary: region.boundary,
      box: region.boundary ? { minLng: region.boundaryMinLng, minLat: region.boundaryMinLat, maxLng: region.boundaryMaxLng, maxLat: region.boundaryMaxLat } : null,
      history: history.map(row => ({ version: row.version, removed: row.boundary === null, vertices: vertices(row.boundary), reason: row.reason, at: row.createdAt, by: row.actor.displayName })),
    };
  }
  /** Whether a shop may stand at a point, for the people who place shops: the region's admins and the shops already in it. */
  async covers(user: Principal, rawId: string, query: unknown) {
    const id = text(rawId, 'regionId', 64), input = object(query, ['lat', 'lng']);
    if (!isAdmin(user) && user.role !== UserRole.MERCHANT) throw new ForbiddenException();
    if (typeof input.lat !== 'string' || typeof input.lng !== 'string' || !input.lat.trim() || !input.lng.trim()) throw new BadRequestException('Invalid coordinates');
    const lat = coordinate(Number(input.lat), 'lat', 90), lng = coordinate(Number(input.lng), 'lng', 180);
    await checks.hit(this.db, user.id);
    const mine: Prisma.RegionWhereInput = user.role === UserRole.SUPER_ADMIN ? {} : user.role === UserRole.MERCHANT ? { branches: { some: { members: { some: { userId: user.id } } } } } : { members: { some: { userId: user.id } } };
    if (!await this.db.region.count({ where: { id, ...mine } })) throw new NotFoundException();
    return { inside: await insideRegion(this.db, id, lat, lng) };
  }
  async write(user: Principal, rawId: string, key: unknown, body: unknown) {
    const regionId = text(rawId, 'regionId', 64);
    const input = object(body, ['expectedVersion', 'boundary', 'reason']);
    const expected = integer(input.expectedVersion, 'expectedVersion'), reason = text(input.reason, 'reason', 500);
    if (input.boundary === undefined) throw new BadRequestException('boundary is required (null removes it)');
    let parsed: ReturnType<typeof validateBoundary> | null = null;
    if (input.boundary !== null) {
      try { parsed = validateBoundary(input.boundary); } catch (error) { if (error instanceof BoundaryError) throw new BadRequestException(error.message); throw error; }
    }
    await this.region(user, regionId);
    return this.mutations.run(user, key, `region:${regionId}:boundary`, body, async tx => {
      await this.region(user, regionId, tx);
      const changed = await tx.region.updateMany({ where: { id: regionId, boundaryVersion: expected }, data: parsed
        ? { boundary: parsed.boundary as unknown as Prisma.InputJsonValue, boundaryMinLng: parsed.box.minLng, boundaryMinLat: parsed.box.minLat, boundaryMaxLng: parsed.box.maxLng, boundaryMaxLat: parsed.box.maxLat, boundaryVersion: { increment: 1 } }
        : { boundary: Prisma.DbNull, boundaryMinLng: null, boundaryMinLat: null, boundaryMaxLng: null, boundaryMaxLat: null, boundaryVersion: { increment: 1 } } });
      if (!changed.count) throw new ConflictException('Boundary changed; refresh');
      const version = expected + 1;
      await tx.regionBoundaryVersion.create({ data: { regionId, version, boundary: parsed ? parsed.boundary as unknown as Prisma.InputJsonValue : Prisma.DbNull, actorId: user.id, reason } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: parsed ? 'REGION_BOUNDARY_SET' : 'REGION_BOUNDARY_REMOVED', entityKind: 'Region', entityId: regionId, detailJson: { reason, version, vertices: vertices(parsed?.boundary ?? null) } } });
      // Existing branches are never moved or closed by this; the portal shows how many now lie outside.
      const branches = parsed ? await tx.vendorBranch.findMany({ where: { regionId, isActive: true }, select: { latitude: true, longitude: true }, take: 5000 }) : [];
      const branchesOutside = parsed ? branches.filter(b => !pointInBoundary(parsed!.boundary, Number(b.longitude), Number(b.latitude))).length : 0;
      return { regionId, version, branchesOutside };
    });
  }
}

@Controller('api')
export class RegionBoundaryController {
  constructor(private readonly service: RegionBoundaryService) {}
  @Get('admin/regions/:id/boundary') read(@Req() r: AuthRequest, @Param('id') id: string) { return this.service.read(r.principal, id); }
  @Get('regions/:id/covers') covers(@Req() r: AuthRequest, @Param('id') id: string, @Query() query: unknown) { return this.service.covers(r.principal, id, query); }
  @Put('admin/regions/:id/boundary') write(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.service.write(r.principal, id, r.headers['idempotency-key'], body); }
}
