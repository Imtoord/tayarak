import { Controller, ForbiddenException, Get, Header, Injectable, Logger, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { WebPushSender } from '../notifications/web-push';

/**
 * The staff inbox (docs/production/STAFF_INBOX.md): everything in the admin's regions that waits for a decision, as one
 * count per kind for the bell in the portal, and one browser alert per new item.
 *
 * - Only ADMIN (their regions) and SUPER_ADMIN (every region) see it, the same people who act on these screens.
 * - An alert says only what kind of item arrived. Never a name, a phone, an amount or a message.
 * - The leader-locked worker sends the alerts (push.ts), for items that started waiting in the last 15 minutes: an item
 *   that waited before the release, or while the worker was down, stays in the bell without an alert. A support ticket
 *   alerts again each time the customer writes while it waits.
 */
export const inboxKinds = ['joinRequests', 'riderPhotos', 'shopImages', 'productsToReview', 'needsDispatch', 'cancellations', 'liveReturns', 'supportOpen', 'chatReports', 'reviewAppeals'] as const;
export type InboxKind = typeof inboxKinds[number];

/** What the alert says, by kind; `RIDER` and `SHOP` name a join request. */
export const inboxAlertTitles: Record<string, string> = {
  RIDER: 'مندوب جديد عايز ينضم لطيارك', SHOP: 'محل جديد عايز ينضم لطيارك', riderPhotos: 'صورة مندوب مستنية موافقتك', shopImages: 'صورة محل مستنية موافقتك',
  product: 'منتج مستني المراجعة', productImage: 'صورة منتج مستنية المراجعة', needsDispatch: 'طلب محتاج توزيع يدوي', cancellations: 'طلب إلغاء جديد',
  liveReturns: 'طلب مرتجع مستني موافقتك', supportOpen: 'رسالة مساعدة مستنية ردك', chatReports: 'بلاغ جديد على محادثة', reviewAppeals: 'اعتراض جديد على تقييم',
};
/** The screen where the item is decided; the browser opens it from the alert. */
export const inboxPages: Record<InboxKind, string> = {
  joinRequests: '/join-requests', riderPhotos: '/riders', shopImages: '/vendors', productsToReview: '/catalog', needsDispatch: '/operations',
  cancellations: '/recovery', liveReturns: '/recovery', supportOpen: '/support', chatReports: '/support/reports', reviewAppeals: '/support/reviews',
};

type Waiting = { kind: InboxKind; id: string; regionIds: string[]; at: Date; title: string };
/** Every waiting item with its region (a shop picture has a row for each region of its branches) and the moment it
 * started waiting. `id` changes when the same record waits again. */
const waiting = Prisma.sql`WITH waiting(kind, id, "regionId", at, title) AS (
    SELECT 'joinRequests', j.id, j."regionId", j."createdAt", j.kind FROM "JoinRequest" j WHERE j.status='NEW'
    UNION ALL SELECT 'riderPhotos', p.id, r."regionId", p."takenAt", 'riderPhotos' FROM "RiderPhoto" p JOIN "Rider" r ON r.id=p."riderId" WHERE p.status='PENDING'
    UNION ALL SELECT 'shopImages', i.id, b."regionId", i."uploadedAt", 'shopImages' FROM "ShopImage" i JOIN (SELECT DISTINCT "vendorId", "regionId" FROM "VendorBranch") b ON b."vendorId"=i."vendorId" WHERE i.status='PENDING'
    UNION ALL SELECT 'productsToReview', p.id || ':' || p.version, b."regionId", (SELECT max(a."createdAt") FROM "AuditLog" a WHERE a."entityKind"='Product' AND a."entityId"=p.id), 'product'
      FROM "Product" p JOIN "VendorBranch" b ON b.id=p."branchId" WHERE NOT p."isApproved"
    UNION ALL SELECT 'productsToReview', 'image:' || i.id, b."regionId", i."uploadedAt", 'productImage'
      FROM "ProductImage" i JOIN "Product" p ON p.id=i."productId" JOIN "VendorBranch" b ON b.id=p."branchId" WHERE i.status='PENDING' AND p."isApproved"
    UNION ALL SELECT 'needsDispatch', j.id, j."regionId", j."updatedAt", 'needsDispatch' FROM "DispatchJob" j JOIN "Order" o ON o.id=j."orderId"
      WHERE j.state IN ('ADMIN','FROZEN') AND o.status NOT IN ('CANCELLATION_REQUESTED','CANCELLED','DELIVERED')
    -- Offered to the Riders 10 minutes ago and nobody took it yet (open offers, dispatch.ts): staff may step in.
    -- Counted from when the shops accepted (or staff restarted the search); an order still waiting for its shop is not here.
    UNION ALL SELECT 'needsDispatch', j.id || ':open', j."regionId", GREATEST(j."createdAt", j."searchFrom", (SELECT max(e."createdAt") FROM "DispatchEvent" e WHERE e."jobId"=j.id AND e.action='DISPATCH_RESTARTED')) + interval '10 minutes', 'needsDispatch' FROM "DispatchJob" j JOIN "Order" o ON o.id=j."orderId"
      WHERE j.state IN ('SINGLE','GROUP') AND GREATEST(j."createdAt", j."searchFrom", (SELECT max(e."createdAt") FROM "DispatchEvent" e WHERE e."jobId"=j.id AND e.action='DISPATCH_RESTARTED')) < now() - interval '10 minutes' AND o.status NOT IN ('PENDING_CONFIRMATION','CANCELLATION_REQUESTED','CANCELLED','DELIVERED')
    UNION ALL SELECT 'cancellations', c.id, o."regionId", c."createdAt", 'cancellations' FROM "CancellationRequest" c JOIN "Order" o ON o.id=c."orderId" WHERE c.status IN ('REQUESTED','PROCESSING','DISPUTED')
    UNION ALL SELECT 'liveReturns', r.id, r."regionId", r."createdAt", 'liveReturns' FROM "LiveReturnCase" r WHERE r.state='REQUESTED'
    UNION ALL SELECT 'supportOpen', t.id || ':' || (extract(epoch FROM t."lastMessageAt") * 1000)::bigint, t."regionId", t."lastMessageAt", 'supportOpen' FROM "SupportTicket" t WHERE t.status='OPEN'
    -- While /support/reports can still open it (chat.ts reports): a real order until a day after it ended, a sandbox one for a day.
    UNION ALL SELECT 'chatReports', r.id, o."regionId", r."createdAt", 'chatReports' FROM "ChatReport" r JOIN "Order" o ON o.id=r."orderId"
      WHERE r.status='OPEN' AND CASE WHEN o."isSandbox" THEN o."createdAt">now()-interval '24 hours' ELSE o.status NOT IN ('DELIVERED','CANCELLED','DISPUTED') OR o."updatedAt">now()-interval '24 hours' END
    UNION ALL SELECT 'reviewAppeals', a.id, v."regionId", a."createdAt", 'reviewAppeals' FROM "ReviewAppeal" a JOIN "Review" v ON v.id=a."reviewId" WHERE a.status='OPEN'
  )`;
/** One count per kind: the bell and the overview's «محتاج تدخل منك» both read this, so they cannot disagree. */
export const countWaiting = (db: PrismaService, where = Prisma.empty) =>
  db.$queryRaw<{ kind: InboxKind; count: number; latest: Date | null }[]>`${waiting} SELECT w.kind, count(DISTINCT w.id)::int AS count, max(w.at) AS latest FROM waiting w ${where} GROUP BY w.kind`;

@Injectable()
export class InboxService {
  constructor(private readonly db: PrismaService) {}
  /** One count per kind, in the order of [inboxKinds]; a kind with nothing waiting is left out. */
  async list(user: Principal) {
    if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException();
    const mine = user.role === 'SUPER_ADMIN' ? Prisma.empty : Prisma.sql`WHERE w."regionId" IN (SELECT m."regionId" FROM "RegionMembership" m WHERE m."userId"=${user.id})`;
    const rows = await countWaiting(this.db, mine);
    const items = inboxKinds.flatMap(kind => { const row = rows.find(r => r.kind === kind); return row ? [{ key: kind, count: row.count, href: inboxPages[kind], latest: row.latest }] : []; });
    return { items, total: items.reduce((sum, row) => sum + row.count, 0) };
  }
}

const logger = new Logger('StaffInbox');
let lastRound = 0;
/**
 * Tells the staff browsers about items that started waiting in the last 15 minutes, each once. The row in StaffAlert is
 * written before the alert goes out, so a second worker never sends it again. Returns how many alerts went out.
 */
export async function sendStaffAlerts(db: PrismaService, web: WebPushSender | null, now = Date.now()): Promise<number> {
  if (!web || now - lastRound < 15_000) return 0;
  lastRound = now;
  let sent = 0;
  try {
    const fresh = await db.$queryRaw<Waiting[]>`${waiting} SELECT w.kind, w.id, array_agg(w."regionId") AS "regionIds", w.at, w.title FROM waiting w
      WHERE w.at > now() - interval '15 minutes' AND NOT EXISTS (SELECT 1 FROM "StaffAlert" s WHERE s.kind=w.kind AND s."entityId"=w.id) GROUP BY w.kind, w.id, w.at, w.title ORDER BY w.at LIMIT 100`;
    for (const item of fresh) {
      const claimed = await db.$executeRaw`INSERT INTO "StaffAlert" (kind, "entityId") VALUES (${item.kind}, ${item.id}) ON CONFLICT DO NOTHING`;
      if (!claimed) continue;
      const devices = await db.deviceToken.findMany({ where: { platform: 'WEB', user: { isActive: true, OR: [{ role: 'SUPER_ADMIN' }, { role: 'ADMIN', regions: { some: { regionId: { in: item.regionIds } } } }] } }, select: { id: true, token: true } });
      for (const d of devices) {
        try {
          // One alert per kind on the screen: the newest replaces the one before.
          const result = await web.send(d.token, { title: inboxAlertTitles[item.title] ?? 'في حاجة مستنية قرارك', tag: `staff-${item.kind}`, kind: 'STAFF_INBOX', url: inboxPages[item.kind] });
          if (result === 'UNREGISTERED') await db.deviceToken.deleteMany({ where: { id: d.id } }); else sent++;
        } catch (error) { logger.warn({ event: 'staff.alert.failed', message: error instanceof Error ? error.message : 'unknown' }); }
      }
    }
    await db.staffAlert.deleteMany({ where: { createdAt: { lt: new Date(now - 30 * 86_400_000) } } });
  } catch (error) { logger.warn({ event: 'staff.alert.round.failed', message: error instanceof Error ? error.message : 'unknown' }); }
  return sent;
}
/** Tests only: the next round runs at once. */
export const resetStaffAlertClock = () => { lastRound = 0; };

@Controller('api/admin/inbox')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}
  @Get() @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest) { return this.inbox.list(r.principal); }
}
