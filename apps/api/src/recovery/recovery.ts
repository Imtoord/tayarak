import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { custodyCairo } from '../finance/custody-history';
import { assertSandboxFinance } from '../finance/gate';
import { emitOrderNotice } from '../commerce/order-notices';
import { Plan, RoadRouting } from '../logistics/routing';
import { releaseMasterFromRoute } from './release-route';
import { releasePromotion } from '../promotions/promotions';
import { settleAfterCommit } from '../referrals/engine';
import { requestOrigin } from '../request-context';

type Db = Prisma.TransactionClient;
export type RecoveryActor = Principal & Readonly<{ sessionId: string }>;
type Audience = 'ADMIN' | 'RIDER' | 'MERCHANT' | 'CUSTOMER';

export const customerReturnReasons = ['DAMAGED_ITEM', 'WRONG_ITEM', 'MISSING_ITEM', 'CHANGED_MIND'] as const;
const eventReasons: Record<string, readonly string[]> = {
  RIDER_REPORTED_PROBLEM: ['GOODS_LOST', 'GOODS_DAMAGED', 'BRANCH_CLOSED', 'BRANCH_REFUSED'],
  MERCHANT_REFUSED: ['GOODS_DAMAGED', 'GOODS_INCOMPLETE', 'NOT_RETURNABLE', 'CLAIM_NOT_SUPPORTED'],
};
/** Display hints only. The native state machine is the authority. */
export function returnActions(origin: string, state: string, audience: Audience): string[] {
  const cancelled = origin === 'CANCELLATION';
  if (audience === 'RIDER') return cancelled && state === 'WITH_RIDER' ? ['RIDER_HANDED_BACK', 'RIDER_REPORTED_PROBLEM'] : [];
  if (audience === 'MERCHANT') {
    if (state === 'AWAITING_MERCHANT') return [cancelled ? 'MERCHANT_RECEIVED' : 'MERCHANT_APPROVED', 'MERCHANT_REFUSED'];
    return !cancelled && state === 'AWAITING_GOODS' ? ['MERCHANT_RECEIVED'] : [];
  }
  if (audience === 'CUSTOMER') {
    if (cancelled) return [];
    return [...(['REFUSED', 'AWAITING_GOODS'].includes(state) ? ['CUSTOMER_DISPUTED'] : []), ...(['AWAITING_MERCHANT', 'AWAITING_GOODS', 'REFUSED'].includes(state) ? ['CUSTOMER_WITHDREW'] : [])];
  }
  if (state === 'DISPUTED') return ['ADMIN_RESOLVED_RETURNED', 'ADMIN_RESOLVED_NOT_RETURNED', cancelled ? 'ADMIN_RETRY_RETURN' : 'ADMIN_RESOLVED_ACCEPTED'];
  return state.startsWith('CLOSED_') ? [] : ['ADMIN_ESCALATED'];
}
const flags = { isSandbox: true, financialMovement: false, refundRecorded: false, refundPromised: false, providerRequestSent: false } as const;
const roles: Record<Audience, readonly string[]> = { ADMIN: ['ADMIN', 'SUPER_ADMIN', 'SUPPORT'], RIDER: ['RIDER'], MERCHANT: ['MERCHANT'], CUSTOMER: ['CUSTOMER'] };
const caseInclude = {
  events: { orderBy: { version: 'asc' } },
  branch: { select: { label: true, addressText: true, vendor: { select: { name: true } } } },
  vendorOrder: { select: { items: { select: { id: true, productNameSnapshot: true, qty: true } } } },
} satisfies Prisma.SandboxReturnCaseInclude;
type CaseRow = Prisma.SandboxReturnCaseGetPayload<{ include: typeof caseInclude }>;
const pageSize = 20;
const activeCancellation = ['REQUESTED', 'PROCESSING', 'DISPUTED'] as const;

@Injectable()
export class RecoveryService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations, private readonly routing: RoadRouting) {}

  private gate(write = false) {
    assertSandboxFinance(write);
    if (process.env.SANDBOX_RECOVERY_ENABLED !== 'true' || (write && process.env.SANDBOX_RECOVERY_WRITES_ENABLED !== 'true') || process.env.ROUTES_PROVIDER !== 'disabled') throw new ServiceUnavailableException('Owned synthetic recovery disabled');
  }
  /** Current session, role and nonce-owned schema, re-read on every call. */
  private async authority(db: Db, user: RecoveryActor, audience: Audience, write = false) {
    this.gate(write);
    if (!roles[audience].includes(user.role) || (write && user.role === 'SUPPORT')) throw new ForbiddenException();
    const [row] = await db.$queryRaw<{ owned: boolean; current: boolean }[]>`SELECT sandbox_custody_owned_schema() AS owned,
      EXISTS(SELECT 1 FROM "User" u JOIN "AuthSession" s ON s."userId"=u.id WHERE u.id=${user.id} AND u.role::text=${user.role} AND u."isActive" AND s.id=${user.sessionId} AND s."expiresAt">statement_timestamp()) AS current`;
    this.gate(write);
    if (!row?.owned) throw new ServiceUnavailableException('Owned synthetic recovery context required');
    if (!row.current) throw new NotFoundException();
  }
  private scope(user: Principal, audience: Audience): Prisma.SandboxReturnCaseWhereInput {
    if (audience === 'RIDER') return { riderUserId: user.id };
    if (audience === 'CUSTOMER') return { customerId: user.id };
    if (audience === 'MERCHANT') return { branch: { members: { some: { userId: user.id } } } };
    return user.role === 'SUPER_ADMIN' ? {} : { region: { members: { some: { userId: user.id } } } };
  }
  private regions(user: Principal): Prisma.OrderWhereInput { return user.role === 'SUPER_ADMIN' ? {} : { region: { members: { some: { userId: user.id } } } }; }

  /** Each audience gets only what its next step needs. Free-text notes are
   * visible to their author and to regional staff, never to the other party. */
  private dto(row: CaseRow, user: Principal, audience: Audience) {
    const last = row.events[row.events.length - 1];
    const names = new Map(row.vendorOrder.items.map(item => [item.id, item.productNameSnapshot]));
    const staff = audience === 'ADMIN';
    return {
      id: row.id, origin: row.origin, orderId: row.orderId, vendorOrderId: row.vendorOrderId, reason: row.reason, state: last.state, version: last.version,
      isClosed: last.state.startsWith('CLOSED_'),
      branchLabel: row.branch.label, vendorName: row.branch.vendor.name,
      ...(audience === 'RIDER' || staff ? { branchAddress: row.branch.addressText } : {}),
      items: (row.items as { orderItemId: string; qty: number }[]).map(line => ({ name: names.get(line.orderItemId) ?? '', qty: line.qty, ...(audience === 'CUSTOMER' ? { orderItemId: line.orderItemId } : {}) })),
      ...(audience === 'RIDER' ? {} : { goodsPiasters: row.goodsPiasters, currency: 'EGP' }),
      ...(staff ? { regionId: row.regionId } : {}),
      openedAt: row.occurredAt.toISOString(), openedAtCairo: custodyCairo(row.occurredAt),
      events: row.events.map(event => ({ version: event.version, kind: event.kind, state: event.state, reason: event.reason, byMe: event.actorId === user.id,
        ...(staff || event.actorId === user.id ? { note: event.note } : {}), occurredAt: event.occurredAt.toISOString(), occurredAtCairo: custodyCairo(event.occurredAt) })),
      actions: user.role === 'SUPPORT' || process.env.SANDBOX_RECOVERY_WRITES_ENABLED !== 'true' ? [] : returnActions(row.origin, last.state, audience),
      ...flags,
    };
  }
  private refused(error: unknown): never {
    // Native guards raise P0001; constraint and malformed-input codes mean the same to a caller.
    if (error instanceof RangeError || (error instanceof Prisma.PrismaClientKnownRequestError && (['P2002', 'P2003', 'P2004'].includes(error.code) || (error.code === 'P2010' && ['P0001', '22P02', '22003', '23514', '23505'].includes(String(error.meta?.code)))))) throw new ConflictException('Return or route changed; refresh');
    if (error instanceof Prisma.PrismaClientUnknownRequestError && /P0001|23514/.test(error.message)) throw new ConflictException('Return or route changed; refresh');
    throw error;
  }
  /** Commits first, then proves the reader is still allowed to see the result. */
  private async write<T>(user: RecoveryActor, audience: Audience, key: unknown, operation: string, body: unknown, work: (tx: Db) => Promise<T>): Promise<T> {
    const result = await this.mutations.run(user, key, operation, body, async tx => {
      await this.authority(tx, user, audience, true);
      await tx.$queryRaw`SELECT id FROM "AuthSession" WHERE id=${user.sessionId} AND "userId"=${user.id} FOR SHARE`;
      return work(tx);
    }).catch(error => this.refused(error));
    try { await this.authority(this.db, user, audience, true); } catch { throw new ServiceUnavailableException('Result withheld; retry the same command after signing in'); }
    return result as T;
  }

  async capabilities(user: RecoveryActor, query: unknown) {
    object(query, []);
    let enabled = true;
    const audience = (Object.keys(roles) as Audience[]).find(key => roles[key].includes(user.role));
    if (!audience) throw new ForbiddenException();
    try { await this.authority(this.db, user, audience); } catch (error) { if (!(error instanceof ServiceUnavailableException)) throw error; enabled = false; }
    return { protocolVersion: 1, enabled, writesEnabled: enabled && user.role !== 'SUPPORT' && process.env.FINANCE_SANDBOX_WRITES_ENABLED === 'true' && process.env.SANDBOX_RECOVERY_WRITES_ENABLED === 'true', ...flags };
  }

  async cases(user: RecoveryActor, audience: Audience, query: unknown) {
    const input = object(query, ['view', 'before', ...(audience === 'CUSTOMER' ? ['orderId'] : [])]);
    const view = input.view ?? 'OPEN';
    if (view !== 'OPEN' && view !== 'CLOSED' && view !== 'ALL') throw new BadRequestException('Invalid view');
    const before = input.before === undefined ? undefined : text(input.before, 'before', 64);
    const orderId = input.orderId === undefined ? undefined : text(input.orderId, 'orderId', 64);
    await this.authority(this.db, user, audience);
    const result = await this.db.$transaction(async tx => {
      await this.authority(tx, user, audience);
      const scope = this.scope(user, audience);
      const cursor = before ? await tx.sandboxReturnCase.findFirst({ where: { AND: [{ id: before }, scope] }, select: { id: true, occurredAt: true } }) : null;
      if (before && !cursor) throw new NotFoundException();
      const closed: Prisma.SandboxReturnCaseWhereInput = { events: { some: { state: { startsWith: 'CLOSED_' } } } };
      const rows = await tx.sandboxReturnCase.findMany({
        where: { AND: [scope, orderId ? { orderId } : {}, view === 'ALL' ? {} : view === 'CLOSED' ? closed : { NOT: closed }, cursor ? { OR: [{ occurredAt: { lt: cursor.occurredAt } }, { occurredAt: cursor.occurredAt, id: { lt: cursor.id } }] } : {}] },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: pageSize + 1, include: caseInclude,
      });
      return { items: rows.slice(0, pageSize).map(row => this.dto(row, user, audience)), nextBefore: rows.length > pageSize ? rows[pageSize - 1].id : null, ...flags };
    }, { isolationLevel: 'RepeatableRead' });
    await this.authority(this.db, user, audience);
    return result;
  }

  async cancellations(user: RecoveryActor, query: unknown) {
    const input = object(query, ['view', 'before']);
    const view = input.view ?? 'OPEN';
    if (view !== 'OPEN' && view !== 'CLOSED') throw new BadRequestException('Invalid view');
    const before = input.before === undefined ? undefined : text(input.before, 'before', 64);
    await this.authority(this.db, user, 'ADMIN');
    const result = await this.db.$transaction(async tx => {
      await this.authority(tx, user, 'ADMIN');
      const scope: Prisma.CancellationRequestWhereInput = { order: { AND: [this.regions(user), { isSandbox: true }] } };
      const cursor = before ? await tx.cancellationRequest.findFirst({ where: { AND: [{ id: before }, scope] }, select: { id: true, createdAt: true } }) : null;
      if (before && !cursor) throw new NotFoundException();
      const rows = await tx.cancellationRequest.findMany({
        where: { AND: [scope, { status: view === 'OPEN' ? { in: [...activeCancellation] } : 'RESOLVED' }, cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: pageSize + 1,
        select: { id: true, status: true, reason: true, createdAt: true, resolvedAt: true,
          order: { select: { id: true, regionId: true, status: true, version: true, productsTotalPiasters: true, deliveryFeePiasters: true,
            vendorOrders: { orderBy: { id: 'asc' }, select: { id: true, status: true, itemTotalPiasters: true, branch: { select: { label: true } }, sandboxReturnCase: { select: { id: true } }, custodyEvents: { select: { kind: true }, orderBy: { version: 'desc' }, take: 1 } } },
            dispatchAssignment: { select: { active: true, route: { select: { isFrozen: true, rider: { select: { user: { select: { displayName: true } } } }, _count: { select: { assignments: { where: { active: true } } } } } } } },
            cancellationRelease: { select: { route: { select: { id: true, isFrozen: true } } } } } } },
      });
      return {
        items: rows.slice(0, pageSize).map(({ order, ...row }) => ({
          id: row.id, status: row.status, customerReason: row.reason, requestedAt: row.createdAt.toISOString(), requestedAtCairo: custodyCairo(row.createdAt), resolvedAtCairo: row.resolvedAt ? custodyCairo(row.resolvedAt) : null,
          orderId: order.id, regionId: order.regionId, orderStatus: order.status, orderVersion: order.version, productsTotalPiasters: order.productsTotalPiasters, deliveryFeePiasters: order.deliveryFeePiasters, currency: 'EGP',
          branches: order.vendorOrders.map(child => ({ vendorOrderId: child.id, label: child.branch.label, status: child.status, itemTotalPiasters: child.itemTotalPiasters, returnCaseId: child.sandboxReturnCase?.id ?? null, handoverUnclear: child.status === 'READY' && child.custodyEvents[0]?.kind === 'MERCHANT_DECLARED' })),
          riderName: order.dispatchAssignment?.active ? order.dispatchAssignment.route.rider.user.displayName : null,
          otherMastersWaiting: order.dispatchAssignment?.active && order.dispatchAssignment.route.isFrozen ? order.dispatchAssignment.route._count.assignments - 1 : 0,
          routeStillFrozen: order.cancellationRelease?.route?.isFrozen ?? false,
          canProcess: row.status === 'REQUESTED' && user.role !== 'SUPPORT' && process.env.SANDBOX_RECOVERY_WRITES_ENABLED === 'true', ...flags,
        })),
        nextBefore: rows.length > pageSize ? rows[pageSize - 1].id : null, ...flags,
      };
    }, { isolationLevel: 'RepeatableRead' });
    await this.authority(this.db, user, 'ADMIN');
    return result;
  }

  /** Releases the cancelled master from its shared route, stops branches that
   * never handed goods over and opens one return case per collected branch. */
  async process(user: RecoveryActor, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'cancellationId', 64);
    await this.authority(this.db, user, 'ADMIN', true);
    const input = object(body, ['expectedOrderVersion', 'note', 'confirm', 'goodsWithRider']);
    const expectedVersion = integer(input.expectedOrderVersion, 'expectedOrderVersion'), note = text(input.note, 'note', 500);
    if (input.confirm !== true) throw new BadRequestException('Explicit confirmation required');
    // Branches whose handover only one side recorded. Staff ask both and say where the goods are.
    const stated = input.goodsWithRider === undefined ? {} : object(input.goodsWithRider, Object.keys(input.goodsWithRider ?? {}));
    if (Object.keys(stated).length > 500 || Object.values(stated).some(value => typeof value !== 'boolean')) throw new BadRequestException('Invalid goodsWithRider');
    const operation = `recovery:${id}:process`;
    const replay = await this.mutations.replay(user, key, operation, body);
    if (replay) { await this.authority(this.db, user, 'ADMIN', true); return replay; }
    const request = await this.db.cancellationRequest.findFirst({ where: { id, order: { AND: [this.regions(user), { isSandbox: true }] } }, include: { order: { include: { dispatchAssignment: { include: { route: { include: { rider: { select: { vehicleType: true } } } } } } } } } });
    if (!request) throw new NotFoundException();
    const assignment = request.order.dispatchAssignment?.active ? request.order.dispatchAssignment : null;
    const delivered = request.order.status === 'DELIVERED';
    let after: Plan | null = null;
    if (assignment && !delivered) {
      const plan = assignment.route.plan as unknown as Plan, left = plan.stops.filter(stop => stop.orderId !== request.orderId);
      // The road provider is called before any lock is held.
      const matrix = left.length > 1 ? await this.routing.matrix(left, assignment.route.rider.vehicleType) : null;
      try { after = releaseMasterFromRoute(plan, request.orderId, Date.now(), matrix); } catch (error) { this.refused(error); }
    }
    const result = await this.write(user, 'ADMIN', key, operation, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${request.orderId} FOR UPDATE`;
      const order = await tx.order.findUniqueOrThrow({ where: { id: request.orderId }, include: { cancellations: { where: { id } }, vendorOrders: { orderBy: { id: 'asc' }, include: { items: { orderBy: { id: 'asc' } }, sandboxReturnCase: true, custodyEvents: { orderBy: { version: 'desc' } } } }, dispatchAssignment: { include: { route: true } } } });
      const current = order.cancellations[0];
      if (current?.status !== 'REQUESTED' || order.version !== expectedVersion || (order.status === 'DELIVERED') !== delivered) throw new ConflictException('Cancellation changed; refresh');
      const open = async (child: typeof order.vendorOrders[number], origin: 'CANCELLATION' | 'AFTER_DELIVERY') => {
        const custody = child.custodyEvents[0];
        const row = await tx.sandboxReturnCase.create({ data: { id: randomUUID(), origin, orderId: order.id, vendorOrderId: child.id, branchId: child.branchId, regionId: order.regionId, customerId: order.customerId, cancellationId: id,
          ...(origin === 'CANCELLATION' ? { riderId: custody.riderId, riderUserId: custody.riderUserId } : {}), reason: 'ORDER_CANCELLED', items: child.items.map(item => ({ orderItemId: item.id, qty: item.qty })), goodsPiasters: child.itemTotalPiasters, openedById: user.id } });
        await tx.sandboxReturnEvent.create({ data: { id: randomUUID(), caseId: row.id, version: 1, kind: 'OPENED', state: origin === 'CANCELLATION' ? 'WITH_RIDER' : 'AWAITING_MERCHANT', note, actorId: user.id, actorRole: user.role } });
        // One shared event name: the customer and Rider hear once, each branch once.
        await emitOrderNotice(tx, order.id, 'RETURN_UPDATED', `returns-opened:${id}`, child.id);
      };
      let restocked = 0;
      const shelf = new Map<string, number>();
      const unclear = order.vendorOrders.filter(child => child.status === 'READY' && child.custodyEvents[0]?.kind === 'MERCHANT_DECLARED');
      if (!delivered && (unclear.length !== Object.keys(stated).length || unclear.some(child => !Object.hasOwn(stated, child.id)))) throw new ConflictException('Say who holds the goods of each branch with a one-sided handover');
      if (delivered) {
        for (const child of order.vendorOrders) if (!child.sandboxReturnCase) await open(child, 'AFTER_DELIVERY');
      } else {
        const held = order.dispatchAssignment?.active ? order.dispatchAssignment : null;
        if (held?.id !== assignment?.id || held?.route.version !== assignment?.route.version) throw new ConflictException('Route changed; refresh');
        await tx.sandboxCancellationRelease.create({ data: { id: randomUUID(), cancellationId: id, orderId: order.id, orderVersion: order.version, actorId: user.id, actorRole: user.role, note,
          ...(held ? { assignmentId: held.id, routeId: held.routeId, routeVersion: held.route.version, routeBefore: held.route.plan as Prisma.InputJsonValue, routeAfter: after as unknown as Prisma.InputJsonValue } : {}) } });
        for (const child of order.vendorOrders) {
          if (child.status === 'PICKED_UP' || stated[child.id]) { await open(child, 'CANCELLATION'); continue; }
          if (!['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].includes(child.status)) throw new ConflictException('Branch state needs a separate review');
          await tx.vendorOrder.update({ where: { id: child.id }, data: { status: 'CANCELLED', version: { increment: 1 } } });
          // Goods that were never prepared never left the shelf. Anything already
          // prepared is recounted by the branch, not assumed sellable.
          if (['PENDING', 'ACCEPTED'].includes(child.status)) for (const item of child.items) if (item.productId && item.qty > item.removedQty) { shelf.set(item.productId, (shelf.get(item.productId) ?? 0) + item.qty - item.removedQty); restocked++; }
        }
        // Same product order as checkout, so the two cannot wait for each other.
        // A scheduled order whose goods were never taken (SCHEDULED_HOLD_STOCK=false) has nothing to put back.
        if (order.stockReserved) for (const [productId, qty] of [...shelf].sort(([a], [b]) => a < b ? -1 : 1)) await tx.product.update({ where: { id: productId }, data: { stockQuantity: { increment: qty }, version: { increment: 1 } } });
        if (held) {
          await tx.dispatchAssignment.update({ where: { id: held.id }, data: { active: false } });
          await tx.dispatchRoute.update({ where: { id: held.routeId }, data: { plan: after as unknown as Prisma.InputJsonValue, version: { increment: 1 } } });
          await this.resume(tx, held.routeId);
        }
      }
      await tx.cancellationRequest.update({ where: { id }, data: { status: 'PROCESSING' } });
      await tx.order.update({ where: { id: order.id }, data: { version: { increment: 1 } } });
      await this.finishCancellation(tx, order.id);
      await emitOrderNotice(tx, order.id, 'ORDER_CANCELLATION', `cancellation-processed:${id}`);
      const saved = await tx.cancellationRequest.findUniqueOrThrow({ where: { id }, include: { order: { select: { status: true, version: true } } } });
      return { id, status: saved.status, orderId: order.id, orderStatus: saved.order.status, orderVersion: saved.order.version, returnCases: await tx.sandboxReturnCase.count({ where: { orderId: order.id } }), restockedLines: restocked,
        routeResumed: assignment && !delivered ? !(await tx.dispatchRoute.findUniqueOrThrow({ where: { id: assignment.routeId } })).isFrozen : null, ...flags };
    });
    // Committed first; a cancelled order reverses the referral it decided, in its own transaction (never blocking).
    await settleAfterCommit(this.db, request.orderId);
    return result;
  }
  private async resume(tx: Db, routeId: string) { const [row] = await tx.$queryRaw<{ resumed: boolean }[]>`SELECT sandbox_try_resume_route(${routeId}) AS resumed`; return row.resumed; }
  /** Closes the request only when no branch return is still open. */
  private async finishCancellation(tx: Db, orderId: string) {
    const request = await tx.cancellationRequest.findFirst({ where: { orderId, status: 'PROCESSING' } });
    if (!request || await tx.sandboxReturnCase.count({ where: { orderId, NOT: { events: { some: { state: { startsWith: 'CLOSED_' } } } } } })) return;
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } });
    if (order.status === 'CANCELLATION_REQUESTED') {
      await tx.order.update({ where: { id: orderId }, data: { status: 'CANCELLED', version: { increment: 1 } } });
      // The whole order is cancelled: its promotion use is released, exactly once.
      await releasePromotion(tx, orderId, null, 'ORDER_CANCELLED');
    }
    await tx.cancellationRequest.update({ where: { id: request.id }, data: { status: 'RESOLVED', activeOrderId: null, resolvedAt: new Date() } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: null, action: 'SANDBOX_CANCELLATION_RESOLVED', entityKind: 'CancellationRequest', entityId: request.id, detailJson: { orderId, financialMovement: false } } });
  }

  async recheckRoute(user: RecoveryActor, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'cancellationId', 64); object(body, []);
    await this.authority(this.db, user, 'ADMIN', true);
    const release = await this.db.sandboxCancellationRelease.findFirst({ where: { cancellationId: id, routeId: { not: null }, order: this.regions(user) } });
    if (!release) throw new NotFoundException();
    return this.write(user, 'ADMIN', key, `recovery:${id}:recheck`, body, async tx => {
      if (!await tx.order.findFirst({ where: { AND: [{ id: release.orderId }, this.regions(user)] }, select: { id: true } })) throw new NotFoundException();
      const masters = await tx.dispatchAssignment.findMany({ where: { routeId: release.routeId!, active: true }, select: { orderId: true }, orderBy: { orderId: 'asc' } });
      for (const master of masters) await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${master.orderId} FOR UPDATE`;
      const resumed = await this.resume(tx, release.routeId!);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'SANDBOX_ROUTE_RECHECKED', entityKind: 'DispatchRoute', entityId: release.routeId!, detailJson: { resumed } } });
      return { resumed, ...flags };
    });
  }

  async policy(user: RecoveryActor, regionId: string) {
    const id = text(regionId, 'regionId', 64);
    await this.authority(this.db, user, 'ADMIN');
    if (!await this.db.region.findFirst({ where: { id, ...(user.role === 'SUPER_ADMIN' ? {} : { members: { some: { userId: user.id } } }) } })) throw new NotFoundException();
    const row = await this.db.sandboxReturnPolicy.findFirst({ where: { regionId: id }, orderBy: { version: 'desc' } });
    await this.authority(this.db, user, 'ADMIN');
    return { regionId: id, policy: row ? { version: row.version, windowHours: row.windowHours, changedMindCategories: row.changedMindCategories } : null, ...flags };
  }
  async setPolicy(user: RecoveryActor, regionId: string, key: unknown, body: unknown) {
    const id = text(regionId, 'regionId', 64), input = object(body, ['expectedVersion', 'windowHours', 'changedMindCategories', 'reason']);
    await this.authority(this.db, user, 'ADMIN', true);
    const version = integer(input.expectedVersion, 'expectedVersion'), windowHours = integer(input.windowHours, 'windowHours', 1), reason = text(input.reason, 'reason', 500);
    const categories = input.changedMindCategories;
    if (windowHours > 720 || !Array.isArray(categories) || categories.some(value => !['RESTAURANT', 'GROCERY', 'BAKERY', 'OTHER'].includes(value as string)) || new Set(categories).size !== categories.length) throw new BadRequestException('Invalid return policy');
    if (!await this.db.region.findFirst({ where: { id, ...(user.role === 'SUPER_ADMIN' ? {} : { members: { some: { userId: user.id } } }) } })) throw new NotFoundException();
    return this.write(user, 'ADMIN', key, `recovery:policy:${id}`, body, async tx => {
      const row = await tx.sandboxReturnPolicy.create({ data: { id: randomUUID(), regionId: id, version: version + 1, windowHours, changedMindCategories: categories as string[], reason, createdById: user.id } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'SANDBOX_RETURN_POLICY_SET', entityKind: 'Region', entityId: id, detailJson: { version: row.version, windowHours, reason } } });
      return { regionId: id, policy: { version: row.version, windowHours: row.windowHours, changedMindCategories: row.changedMindCategories }, ...flags };
    });
  }

  /** What an original customer may ask for right now, branch by branch. */
  async returnOptions(user: RecoveryActor, rawOrderId: string, query: unknown) {
    const id = text(rawOrderId, 'orderId', 64); object(query, []);
    await this.authority(this.db, user, 'CUSTOMER');
    const result = await this.db.$transaction(async tx => {
      await this.authority(tx, user, 'CUSTOMER');
      const order = await tx.order.findFirst({ where: { id, customerId: user.id, isSandbox: true }, include: { deliveryCompletion: { select: { occurredAt: true } }, vendorOrders: { orderBy: { id: 'asc' }, include: { items: { orderBy: { id: 'asc' } }, sandboxReturnCase: { select: { id: true } }, branch: { select: { label: true, vendor: { select: { category: true } } } } } } } });
      if (!order) throw new NotFoundException();
      const policy = await tx.sandboxReturnPolicy.findFirst({ where: { regionId: order.regionId }, orderBy: { version: 'desc' } });
      const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT transaction_timestamp() AS now`;
      const until = order.deliveryCompletion && policy ? new Date(order.deliveryCompletion.occurredAt.valueOf() + policy.windowHours * 3600000) : null;
      const hold = order.status !== 'DELIVERED' || !order.deliveryCompletion ? 'NOT_DELIVERED' : !policy ? 'NO_POLICY' : now > until! ? 'WINDOW_CLOSED' : process.env.SANDBOX_RECOVERY_WRITES_ENABLED !== 'true' ? 'READ_ONLY' : null;
      return { orderId: id, hold, policyVersion: policy?.version ?? null, openUntilCairo: until ? custodyCairo(until) : null,
        branches: order.vendorOrders.map(child => ({ vendorOrderId: child.id, label: child.branch.label, returnCaseId: child.sandboxReturnCase?.id ?? null,
          canRequest: !hold && !child.sandboxReturnCase && child.branch.vendor.category !== 'PHARMACY',
          reasons: customerReturnReasons.filter(reason => reason !== 'CHANGED_MIND' || !!policy?.changedMindCategories.includes(child.branch.vendor.category)),
          items: child.items.map(item => ({ orderItemId: item.id, name: item.productNameSnapshot, qty: item.qty, unitPricePiasters: item.unitPricePiasters })) })), ...flags };
    }, { isolationLevel: 'RepeatableRead' });
    await this.authority(this.db, user, 'CUSTOMER');
    return result;
  }
  async requestReturn(user: RecoveryActor, rawOrderId: string, key: unknown, body: unknown) {
    const orderId = text(rawOrderId, 'orderId', 64), input = object(body, ['vendorOrderId', 'policyVersion', 'reason', 'note', 'items', 'confirm']);
    await this.authority(this.db, user, 'CUSTOMER', true);
    const vendorOrderId = text(input.vendorOrderId, 'vendorOrderId', 64), policyVersion = integer(input.policyVersion, 'policyVersion', 1);
    if (!customerReturnReasons.includes(input.reason as typeof customerReturnReasons[number])) throw new BadRequestException('Invalid reason');
    if (input.confirm !== true) throw new BadRequestException('Explicit confirmation required');
    const reason = input.reason as string, note = input.note === undefined ? null : text(input.note, 'note', 500);
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 200) throw new BadRequestException('Choose the affected items');
    const lines = input.items.map(value => { const line = object(value, ['orderItemId', 'qty']); return { orderItemId: text(line.orderItemId, 'orderItemId', 64), qty: integer(line.qty, 'qty', 1) }; }).sort((a, b) => a.orderItemId.localeCompare(b.orderItemId));
    if (new Set(lines.map(line => line.orderItemId)).size !== lines.length) throw new BadRequestException('Duplicate item');
    return this.write(user, 'CUSTOMER', key, `recovery:order:${orderId}:return`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${orderId} FOR UPDATE`;
      const child = await tx.vendorOrder.findFirst({ where: { id: vendorOrderId, orderId, order: { customerId: user.id, isSandbox: true } }, include: { items: true, order: true, sandboxReturnCase: { select: { id: true } } } });
      if (!child) throw new NotFoundException();
      if (child.sandboxReturnCase) throw new ConflictException('This branch already has a return case');
      let goods = 0;
      for (const line of lines) { const item = child.items.find(value => value.id === line.orderItemId); if (!item || line.qty > item.qty) throw new BadRequestException('Invalid item quantity'); goods += item.unitPricePiasters * line.qty; }
      const row = await tx.sandboxReturnCase.create({ data: { id: randomUUID(), origin: 'AFTER_DELIVERY', orderId, vendorOrderId, branchId: child.branchId, regionId: child.order.regionId, customerId: user.id, policyVersion, reason, items: lines, goodsPiasters: goods, openedById: user.id } });
      await tx.sandboxReturnEvent.create({ data: { id: randomUUID(), caseId: row.id, version: 1, kind: 'OPENED', state: 'AWAITING_MERCHANT', note, actorId: user.id, actorRole: user.role } });
      await emitOrderNotice(tx, orderId, 'RETURN_UPDATED', `return:${row.id}:1`, vendorOrderId);
      return this.one(tx, user, 'CUSTOMER', row.id);
    });
  }
  private async one(tx: Db, user: Principal, audience: Audience, id: string) {
    return this.dto(await tx.sandboxReturnCase.findUniqueOrThrow({ where: { id }, include: caseInclude }), user, audience);
  }

  async act(user: RecoveryActor, audience: Audience, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'caseId', 64), input = object(body, ['expectedVersion', 'action', 'reason', 'note', 'confirm']);
    await this.authority(this.db, user, audience, true);
    const version = integer(input.expectedVersion, 'expectedVersion', 1), kind = text(input.action, 'action', 40);
    if (input.confirm !== true) throw new BadRequestException('Explicit confirmation required');
    if (!/^[A-Z_]+$/.test(kind) || !kind.startsWith(`${audience}_`)) throw new BadRequestException('Invalid action');
    const allowed = eventReasons[kind], reason = input.reason === undefined ? null : text(input.reason, 'reason', 40);
    if (allowed ? !allowed.includes(reason ?? '') : reason !== null) throw new BadRequestException('Invalid reason for this step');
    const note = input.note === undefined ? null : text(input.note, 'note', 500);
    if (audience === 'ADMIN' && !note) throw new BadRequestException('A written decision note is required');
    const scope = this.scope(user, audience);
    const target = await this.db.sandboxReturnCase.findFirst({ where: { AND: [{ id }, scope] }, select: { orderId: true, vendorOrderId: true } });
    if (!target) throw new NotFoundException();
    const result = await this.write(user, audience, key, `recovery:case:${id}:${kind}`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${target.orderId} FOR UPDATE`;
      const row = await tx.sandboxReturnCase.findFirst({ where: { AND: [{ id }, scope] }, include: { events: { orderBy: { version: 'desc' }, take: 1 } } });
      if (!row) throw new NotFoundException();
      const last = row.events[0];
      if (last.version !== version || !returnActions(row.origin, last.state, audience).includes(kind)) throw new ConflictException('Return case changed; refresh');
      const [{ state }] = await tx.$queryRaw<{ state: string | null }[]>`SELECT sandbox_return_next_state(${row.origin},${row.reason},${last.state},${kind}) AS state`;
      if (!state) throw new ConflictException('Return case changed; refresh');
      await tx.sandboxReturnEvent.create({ data: { id: randomUUID(), caseId: id, version: version + 1, kind, state, reason, note, actorId: user.id, actorRole: user.role } });
      // Goods left the vehicle, or staff sent them back onto it: check the other orders' space again.
      if (row.riderId && (last.state === 'WITH_RIDER' || kind === 'ADMIN_RETRY_RETURN' || state.startsWith('CLOSED_'))) {
        const route = await tx.dispatchRoute.findUnique({ where: { riderId: row.riderId }, include: { assignments: { where: { active: true }, select: { id: true }, take: 1 } } });
        if (route && kind === 'ADMIN_RETRY_RETURN' && !route.isFrozen && route.assignments.length) await tx.dispatchRoute.update({ where: { id: route.id }, data: { isFrozen: true } });
        if (route && (route.isFrozen || kind === 'ADMIN_RETRY_RETURN' && route.assignments.length)) await this.resume(tx, route.id);
      }
      await this.finishCancellation(tx, row.orderId);
      await emitOrderNotice(tx, row.orderId, 'RETURN_UPDATED', `return:${id}:${version + 1}`, row.vendorOrderId);
      return this.one(tx, user, audience, id);
    });
    // Committed first; goods returned reverse the referral the order decided, in its own transaction (never blocking).
    await settleAfterCommit(this.db, target.orderId);
    return result;
  }
}
