import { BadRequestException, Controller, Get, Header, Injectable, Param, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { regionAdmin } from '../logistics/controls';
import { object } from '../validation';
import { hoursInclude, withOpen } from '../commerce/hours';

const pageSize = 20;
/** Staff and merchant settings only. Customer text, chat and finance evidence have their own scoped screens. */
export const actions = ['VENDOR_CREATED', 'BRANCH_CREATED', 'BRANCH_UPDATED', 'BRANCH_OPENED', 'BRANCH_CLOSED', 'PRODUCT_CREATED', 'PRODUCT_UPDATED', 'PRODUCT_IMAGE_UPLOADED', 'PRODUCT_IMAGE_APPROVED', 'PRODUCT_IMAGE_REJECTED', 'PRODUCT_IMAGE_REMOVED', 'SHOP_IMAGE_UPLOADED', 'SHOP_IMAGE_APPROVED', 'SHOP_IMAGE_REJECTED', 'SHOP_IMAGE_REMOVED', 'BANNER_CREATED', 'BANNER_EDITED', 'BANNER_REMOVED', 'RIDER_PHOTO_TAKEN', 'RIDER_PHOTO_SUBMITTED', 'RIDER_PHOTO_APPROVED', 'RIDER_PHOTO_REJECTED', 'RIDER_PHOTO_REMOVED', 'VEHICLE_POLICY_SET', 'TARIFF_VERSION_CREATED', 'RIDER_SETTINGS_SET', 'RIDER_STOPPED', 'ACCOUNT_CREATED', 'ACCOUNT_UPDATED', 'ACCOUNT_DISABLED', 'ACCOUNT_ENABLED', 'ACCOUNT_SETUP_CODE_ISSUED', 'ACCOUNT_MFA_RESET', 'SANDBOX_RETURN_POLICY_SET', 'REGION_SERVICE_SET'];
type Counts = Record<'newToday' | 'deliveredToday' | 'activeOrders' | 'waitingMerchant' | 'needsDispatch' | 'ridersOnline' | 'ridersActive' | 'cancellations' | 'returnCases' | 'chatReports' | 'supportOpen' | 'productsToReview' | 'branchesClosed' | 'branchesActive' | 'branchesOpenNow', number>;
type Activity = { id: string; action: string; subject: string; reason: string | null; actorName: string | null; actorRole: string | null; createdAt: Date };

export function boundary(value: unknown): { at: Date; id: string } | null {
  if (value === undefined) return null;
  const match = typeof value === 'string' ? /^(\d{13})_([A-Za-z0-9_-]{1,64})$/.exec(value) : null;
  if (!match) throw new BadRequestException('Invalid before');
  return { at: new Date(Number(match[1])), id: match[2] };
}

/** The records that belong to some regions, as a `subject` CTE. The log has no region column, so a row belongs to a region through what it changed. */
export function subjectSql(regions: string[], withOrders = false) {
  return Prisma.sql`WITH subject(kind, id, label) AS (
        SELECT 'Vendor', v.id, v.name FROM "Vendor" v WHERE EXISTS (SELECT 1 FROM "VendorBranch" b WHERE b."vendorId"=v.id AND b."regionId"=ANY(${regions}::text[]))
        UNION ALL SELECT 'VendorBranch', b.id, b.label FROM "VendorBranch" b WHERE b."regionId"=ANY(${regions}::text[])
        UNION ALL SELECT 'Product', p.id, p.name FROM "Product" p JOIN "VendorBranch" b ON b.id=p."branchId" WHERE b."regionId"=ANY(${regions}::text[])
        UNION ALL SELECT 'Logistics', r.id, u."displayName" FROM "Rider" r JOIN "User" u ON u.id=r."userId" WHERE r."regionId"=ANY(${regions}::text[])
        UNION ALL SELECT 'Logistics', p.id, p."vehicleType"::text FROM "VehiclePolicy" p WHERE p."regionId"=ANY(${regions}::text[])
        UNION ALL SELECT 'Logistics', t.id, t."vehicleType"::text FROM "PricingRule" t WHERE t."regionId"=ANY(${regions}::text[])
        UNION ALL SELECT 'User', u.id, u."displayName" FROM "User" u WHERE EXISTS (SELECT 1 FROM "RegionMembership" m WHERE m."userId"=u.id AND m."regionId"=ANY(${regions}::text[])) OR EXISTS (SELECT 1 FROM "BranchMembership" m JOIN "VendorBranch" b ON b.id=m."branchId" WHERE m."userId"=u.id AND b."regionId"=ANY(${regions}::text[]))
        UNION ALL SELECT 'Region', g.id, g.name FROM "Region" g WHERE g.id=ANY(${regions}::text[])
        UNION ALL SELECT 'HomeBanner', h.id, h.title FROM "HomeBanner" h WHERE h."regionId"=ANY(${regions}::text[])
        ${withOrders ? Prisma.sql`UNION ALL SELECT 'Order', o.id, o.id FROM "Order" o WHERE o."regionId"=ANY(${regions}::text[]) UNION ALL SELECT 'VendorOrder', v.id, v.id FROM "VendorOrder" v JOIN "Order" o ON o.id=v."orderId" WHERE o."regionId"=ANY(${regions}::text[])` : Prisma.empty}
      )`;
}

@Injectable()
export class OverviewService {
  constructor(private readonly db: PrismaService) {}
  async counts(user: Principal, region: string): Promise<Counts> {
    await regionAdmin(this.db, user, region);
    const [row] = await this.db.$queryRaw<Counts[]>`
      WITH today AS (SELECT date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo' AS start)
      SELECT
        (SELECT count(*)::int FROM "Order" o, today WHERE o."regionId"=${region} AND o.status<>'DRAFT' AND o."createdAt">=today.start AND NOT EXISTS (SELECT 1 FROM "Ride" x WHERE x."orderId"=o.id)) AS "newToday",
        -- B4: sandbox completions, real shop orders and parcels (their delivery audit row), and order-anything.
        ((SELECT count(*) FROM "SandboxDeliveryCompletion" c JOIN "Order" o ON o.id=c."orderId", today WHERE o."regionId"=${region} AND c."occurredAt">=today.start)
          + (SELECT count(DISTINCT o.id) FROM "AuditLog" a JOIN "Order" o ON o.id=a."entityId", today WHERE a.action IN ('LIVE_ORDER_DELIVERED','PARCEL_DELIVERED','PICKUP_COLLECTED_STATED_BY_SHOP') AND a."entityKind"='Order' AND a."createdAt">=today.start AND o."regionId"=${region} AND NOT o."isSandbox")
          + (SELECT count(*) FROM "AnythingOrder" x, today WHERE x."regionId"=${region} AND x.status IN ('DELIVERED','DISPUTED') AND x."deliveredAt">=today.start))::int AS "deliveredToday",
        (SELECT count(*)::int FROM "Order" o WHERE o."regionId"=${region} AND o.status NOT IN ('DRAFT','DELIVERED','CANCELLED') AND NOT EXISTS (SELECT 1 FROM "Ride" x WHERE x."orderId"=o.id)) AS "activeOrders",
        (SELECT count(*)::int FROM "VendorOrder" v JOIN "Order" o ON o.id=v."orderId" WHERE o."regionId"=${region} AND v.status='PENDING' AND o.status='PENDING_CONFIRMATION') AS "waitingMerchant",
        (SELECT count(*)::int FROM "DispatchJob" j JOIN "Order" o ON o.id=j."orderId" WHERE j."regionId"=${region} AND (j.state IN ('ADMIN','FROZEN') OR j.state IN ('SINGLE','GROUP') AND o.status <> 'PENDING_CONFIRMATION' AND GREATEST(j."createdAt", j."searchFrom", (SELECT max(e."createdAt") FROM "DispatchEvent" e WHERE e."jobId"=j.id AND e.action='DISPATCH_RESTARTED')) < now() - interval '10 minutes') AND o.status NOT IN ('CANCELLATION_REQUESTED','CANCELLED','DELIVERED')) AS "needsDispatch",
        (SELECT count(*)::int FROM "Rider" r WHERE r."regionId"=${region} AND r.status='ACTIVE' AND r.online) AS "ridersOnline",
        (SELECT count(*)::int FROM "Rider" r WHERE r."regionId"=${region} AND r.status='ACTIVE') AS "ridersActive",
        (SELECT count(*)::int FROM "CancellationRequest" c JOIN "Order" o ON o.id=c."orderId" WHERE o."regionId"=${region} AND c.status IN ('REQUESTED','PROCESSING','DISPUTED')) AS "cancellations",
        (SELECT count(*)::int FROM "SandboxReturnCase" r WHERE r."regionId"=${region} AND (SELECT e.state FROM "SandboxReturnEvent" e WHERE e."caseId"=r.id ORDER BY e.version DESC LIMIT 1) NOT LIKE 'CLOSED%') AS "returnCases",
        (SELECT count(*)::int FROM "ChatReport" r JOIN "Order" o ON o.id=r."orderId" WHERE o."regionId"=${region} AND r.status='OPEN' AND o."createdAt">now()-interval '24 hours') AS "chatReports",
        (SELECT count(*)::int FROM "SupportTicket" t WHERE t."regionId"=${region} AND t.status='OPEN') AS "supportOpen",
        ((SELECT count(*) FROM "Product" p JOIN "VendorBranch" b ON b.id=p."branchId" WHERE b."regionId"=${region} AND NOT p."isApproved")
          + (SELECT count(DISTINCT i."productId") FROM "ProductImage" i JOIN "Product" p ON p.id=i."productId" JOIN "VendorBranch" b ON b.id=p."branchId" WHERE i.status='PENDING' AND p."isApproved" AND b."regionId"=${region}))::int AS "productsToReview",
        (SELECT count(*)::int FROM "VendorBranch" b WHERE b."regionId"=${region} AND NOT b."isActive") AS "branchesClosed"`;
    // Design v5: «محلات مفتوحة X من Y». Open now follows the same weekly hours and closures customers see.
    const branches = await this.db.vendorBranch.findMany({ where: { regionId: region, isActive: true, vendor: { isActive: true } }, select: { id: true, isActive: true, ...hoursInclude } });
    const now = new Date();
    return { ...row, branchesActive: branches.length, branchesOpenNow: branches.filter(b => withOpen(b, now).openNow).length };
  }
  /** Region comes from the changed record as it is now; the log itself has no region column. */
  async activity(user: Principal, region: string, raw: unknown) {
    await regionAdmin(this.db, user, region);
    const before = boundary(object(raw, ['before']).before);
    const rows = await this.db.$queryRaw<Activity[]>`
      ${subjectSql([region])}
      SELECT a.id, a.action, s.label AS subject, a."detailJson"->>'reason' AS reason, u."displayName" AS "actorName", u.role::text AS "actorRole", a."createdAt"
      FROM subject s JOIN "AuditLog" a ON a."entityKind"=s.kind AND a."entityId"=s.id LEFT JOIN "User" u ON u.id=a."actorId"
      WHERE a.action IN (${Prisma.join(actions)}) ${before ? Prisma.sql`AND (a."createdAt", a.id) < (${before.at}::timestamptz, ${before.id})` : Prisma.empty}
      ORDER BY a."createdAt" DESC, a.id DESC LIMIT ${pageSize + 1}`;
    const items = rows.slice(0, pageSize), last = items[items.length - 1];
    return { items, nextBefore: rows.length > pageSize ? `${last.createdAt.valueOf()}_${last.id}` : null };
  }
}

@Controller('api/admin/regions/:id')
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}
  @Get('overview') @Header('Cache-Control', 'no-store') counts(@Req() r: AuthRequest, @Param('id') id: string) { return this.overview.counts(r.principal, id); }
  @Get('activity') @Header('Cache-Control', 'no-store') activity(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.overview.activity(r.principal, id, q); }
}
