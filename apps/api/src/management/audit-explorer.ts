import { BadRequestException, Controller, ForbiddenException, Get, Header, Injectable, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { regionAdmin } from '../logistics/controls';
import { object } from '../validation';
import { actions as staffActions, boundary, subjectSql } from './overview';
import { requestOrigin } from '../request-context';

const pageSize = 50;
/** Events whose free text is written by staff. Everything else is returned without any detail text. */
const withReason = new Set(staffActions);
/** Actions an auditor may filter on. Customer-text and credential events are left out on purpose. */
export const explorerActions = [...staffActions, 'CLINIC_SETTINGS_SAVED', 'CLINIC_DAY_CLOSED', 'CLINIC_DAY_OPENED', 'CLINIC_DELAY_SET', 'CLINIC_STAFF_ADDED', 'CLINIC_STAFF_STARTED', 'CLINIC_STAFF_STOPPED', 'AUDIT_LOG_VIEWED', 'LIVE_ORDER_CREATED', 'LIVE_ORDER_DELIVERED', 'LIVE_ORDER_CANCELLATION', 'ORDER_CANCELLATION_REQUESTED', 'LIVE_SHOP_PAID', 'LIVE_SHOP_REFUND_RECORDED', 'LIVE_COMMISSION_PAYMENT_RECORDED', 'LIVE_REVERSAL_REQUESTED', 'LIVE_VENDOR_ORDER_REFUSED', 'LIVE_GOODS_HANDED_OVER', 'LIVE_GOODS_RETURNED', 'PICKUP_COLLECTED_STATED_BY_SHOP', 'PICKUP_NO_SHOW_CANCELLED', 'SANDBOX_CANCELLATION_RESOLVED', 'CHAT_REPORT_REVIEWED', 'SHOP_COMMISSION_PAYMENT_RECORDED', 'SHOP_COMMISSION_PAYMENT_CONFIRMED', 'SHOP_COMMISSION_PAYMENT_REFUSED', 'SHOP_COMMISSION_WAIVER_REQUESTED', 'SHOP_COMMISSION_WAIVER_CONFIRMED', 'SHOP_COMMISSION_WAIVER_REFUSED', 'SHOP_COMMISSION_REVERSAL_REQUESTED', 'SHOP_COMMISSION_REVERSAL_CONFIRMED', 'SHOP_COMMISSION_REVERSAL_REFUSED'];
export const explorerEntities = ['Vendor', 'VendorBranch', 'Product', 'HomeBanner', 'Logistics', 'User', 'Region', 'Order', 'VendorOrder', 'CashLedgerEntry', 'Rider', 'RideTariff', 'Clinic', 'AuditLog'];
type Item = { id: string; action: string; entityKind: string; entityId: string; actorId: string | null; actorName: string | null; actorRole: string | null; reason: string | null; createdAt: Date };

function id(value: unknown, name: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new BadRequestException(`Invalid ${name}`);
  return value;
}
function oneOf(value: unknown, name: string, list: string[]): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !list.includes(value)) throw new BadRequestException(`Invalid ${name}`);
  return value;
}

@Injectable()
export class AuditExplorerService {
  constructor(private readonly db: PrismaService) {}
  async list(user: Principal, raw: unknown) {
    if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException();
    const q = object(raw, ['regionId', 'action', 'actorId', 'entity', 'before']);
    const regionId = id(q.regionId, 'regionId'), action = oneOf(q.action, 'action', explorerActions), actorId = id(q.actorId, 'actorId'), entity = oneOf(q.entity, 'entity', explorerEntities), before = boundary(q.before);
    if (regionId) await regionAdmin(this.db, user, regionId);
    let regions: string[] | null = regionId ? [regionId] : null;
    if (!regions && user.role === 'ADMIN') regions = (await this.db.regionMembership.findMany({ where: { userId: user.id }, select: { regionId: true } })).map(row => row.regionId);
    const where = Prisma.sql`WHERE a.action IN (${Prisma.join(action ? [action] : explorerActions)})
      ${actorId ? Prisma.sql`AND a."actorId"=${actorId}` : Prisma.empty} ${entity ? Prisma.sql`AND a."entityKind"=${entity}` : Prisma.empty}
      ${before ? Prisma.sql`AND (a."createdAt", a.id) < (${before.at}::timestamptz, ${before.id})` : Prisma.empty}`;
    const columns = Prisma.sql`a.id, a.action, a."entityKind", a."entityId", a."actorId", u."displayName" AS "actorName", u.role::text AS "actorRole",
      CASE WHEN a.action IN (${Prisma.join([...withReason])}) AND jsonb_typeof(a."detailJson")='object' THEN left(a."detailJson"->>'reason', 500) END AS reason, a."createdAt"`;
    const tail = Prisma.sql`ORDER BY a."createdAt" DESC, a.id DESC LIMIT ${pageSize + 1}`;
    const rows = regions
      ? await this.db.$queryRaw<Item[]>`${subjectSql(regions, true)} SELECT ${columns} FROM subject s JOIN "AuditLog" a ON a."entityKind"=s.kind AND a."entityId"=s.id LEFT JOIN "User" u ON u.id=a."actorId" ${where} ${tail}`
      : await this.db.$queryRaw<Item[]>`SELECT ${columns} FROM "AuditLog" a LEFT JOIN "User" u ON u.id=a."actorId" ${where} ${tail}`;
    // Reading the log is itself recorded, after a successful read. A single-region read is visible to that region's admins.
    await this.db.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'AUDIT_LOG_VIEWED', entityKind: regionId ? 'Region' : 'AuditLog', entityId: regionId ?? 'all', detailJson: { regionId, action, actorId, entity, older: before !== null } } });
    const items = rows.slice(0, pageSize), last = items[items.length - 1];
    return { items, nextBefore: rows.length > pageSize ? `${last.createdAt.valueOf()}_${last.id}` : null, actions: explorerActions, entities: explorerEntities };
  }
}

@Controller('api/admin/audit')
export class AuditExplorerController {
  constructor(private readonly audit: AuditExplorerService) {}
  @Get() @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Query() q: unknown) { return this.audit.list(r.principal, q); }
}
