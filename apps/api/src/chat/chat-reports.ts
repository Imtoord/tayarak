import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { integer, object, text } from '../validation';
import { chatKind, staffRoles } from './chat-common';

/**
 * Reported messages of every conversation, decided in one staff screen (/support/reports): on an order, a parcel or a
 * ride (ChatReport), on an order-anything request (AnythingChatReport), and with a shop or a pharmacy without an order
 * (PharmacyChatReport). The three tables share no ids, so one id is enough to open or decide a report.
 *
 * Only what staff can still open is here: a finished order or request closes to staff a day after it ended (a sandbox
 * order a day after it was placed). A conversation with a shop does not end. The bell counts from the same rows
 * (management/inbox.ts), so a report never waits there without a way to decide it.
 */
const recent = Prisma.sql`(o.status NOT IN ('DELIVERED','CANCELLED','DISPUTED') OR o."updatedAt">now()-interval '24 hours')`;
export const openReports = Prisma.sql`(
    SELECT r.id, r.status, r.version, r."createdAt", o."regionId", o.id AS "orderId", r.channel, NULL::text AS shop, NULL::text AS branch
      FROM "ChatReport" r JOIN "Order" o ON o.id=r."orderId" WHERE CASE WHEN o."isSandbox" THEN o."createdAt">now()-interval '24 hours' ELSE ${recent} END
    UNION ALL SELECT r.id, r.status, r.version, r."createdAt", o."regionId", o.id, 'anything', NULL, NULL
      FROM "AnythingChatReport" r JOIN "AnythingOrder" o ON o.id=r."anythingOrderId" WHERE ${recent}
    UNION ALL SELECT r.id, r.status, r.version, r."createdAt", b."regionId", NULL, CASE WHEN v.category='PHARMACY' THEN 'pharmacy' ELSE 'shop' END, v.name, b.label
      FROM "PharmacyChatReport" r JOIN "PharmacyConversation" c ON c.id=r."conversationId" JOIN "VendorBranch" b ON b.id=c."branchId" JOIN "Vendor" v ON v.id=b."vendorId"
  )`;
type Row = { id: string; status: string; version: number; createdAt: Date; orderId: string | null; channel: string; shop: string | null; branch: string | null };
const kinds: Record<string, string> = { anything: 'ANYTHING', pharmacy: 'PHARMACY', shop: 'SHOP' };

/**
 * A region's reports for its staff, newest first, 20 a page: where each was written and whether it is decided, never the
 * words. `state` OPEN leaves out the decided ones.
 */
export async function listReports(db: PrismaService, actor: Principal, regionId: string, state?: string, before?: string) {
  text(regionId, 'regionId', 64); if (before) text(before, 'before', 64);
  if (state && state !== 'OPEN') throw new BadRequestException('state must be OPEN');
  if (!staffRoles.includes(actor.role) || !await db.user.findFirst({ where: { id: actor.id, role: actor.role, isActive: true, ...(actor.role === 'SUPER_ADMIN' ? {} : { regions: { some: { regionId } } }) }, select: { id: true } })) throw new NotFoundException();
  const rows = await db.$queryRaw<Row[]>`SELECT r.id, r.status, r.version, r."createdAt", r."orderId", r.channel, r.shop, r.branch FROM ${openReports} r WHERE r."regionId"=${regionId}
    ${state ? Prisma.sql`AND r.status='OPEN'` : Prisma.empty}
    ${before ? Prisma.sql`AND (r."createdAt", r.id) < (SELECT p."createdAt", p.id FROM ${openReports} p WHERE p.id=${before})` : Prisma.empty}
    ORDER BY r."createdAt" DESC, r.id DESC LIMIT 21`;
  return { items: rows.slice(0, 20).map(({ channel, ...r }) => ({ ...r, kind: kinds[channel] ?? chatKind(channel) })), nextBefore: rows.length > 20 ? rows[19].id : null };
}

/** What staff decide about a report: PAUSED closes the conversation for both sides, DISMISSED lets it go on. */
export function reportDecision(body: unknown) {
  const input = object(body, ['status', 'expectedVersion', 'reason']);
  const status = text(input.status, 'status', 20), version = integer(input.expectedVersion, 'expectedVersion'), reason = text(input.reason, 'reason', 500);
  if (!['PAUSED', 'DISMISSED'].includes(status)) throw new BadRequestException('status must be PAUSED or DISMISSED');
  return { status, version, reason };
}
