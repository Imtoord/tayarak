// Scheduled deletion of personal data past its retention period (roadmap F8, docs/production/PRIVACY.md).
// Runs as the tayarak_retention login, which may only delete or clear what is listed in deploy/db/grants.sql.
//
// The periods are owner decision D7, so none has a default: a category whose setting is missing is skipped and named
// in the output, never guessed. Each run prints counts only, never personal data.
//   RETENTION_RIDER_LOCATION_HOURS  clear a Rider's last position this long after it was taken
//   RETENTION_CHAT_DAYS             delete chat on orders and order-anything requests finished (delivered or
//                                   cancelled) this long ago
//   RETENTION_SUPPORT_DAYS          delete support requests resolved this long ago, with their messages
//   RETENTION_PHARMACY_INVOICE_DAYS delete the medicines and the note of pharmacy invoices ordered or cancelled this long ago;
//                                   the number, the total and the order stay. One the customer has not ordered yet is kept
//   RETENTION_RECEIPTS_DAYS         delete idempotency receipts (they hold request answers) older than this
//   RETENTION_CHALLENGES_DAYS       delete phone codes and setup codes older than this
//   RETENTION_JOIN_REQUESTS_DAYS    delete join requests (name, phone) closed this long ago
//   RETENTION_ANYTHING_RECEIPTS_DAYS  clear the receipt photos of "order anything" requests delivered or cancelled this
//                                   long ago (owner decision D19: 90). Never while the request is disputed or a support
//                                   request on it is open, and for a delivered one only once the customer confirmed the
//                                   receipt or their answer window (receiptAnswerDays, 7 days after delivery) is over
//   RETENTION_ORDER_PHOTOS_DAYS     clear the delivery and return photos of shop orders finished this long ago, never
//                                   while a return or a support request on the order is open
//   RETENTION_PARCEL_PHOTOS_DAYS    clear the photos of parcels delivered or cancelled (returned) this long ago, never
//                                   inside the sender's report window or while a support request on the parcel is open
//   RETENTION_PHARMACY_CHAT_DAYS    delete the messages and photos of customer ↔ pharmacy conversations sent this long ago
//                                   (docs/production/PHARMACY_CHAT.md). The one category with a default: 30 days, the
//                                   owner's decision of 17 December 2026; the conversation row (who, which pharmacy, when)
//                                   and reports stay
//   RETENTION_CLINIC_DAYS           clear who a clinic's patients were (name, phones, age, sex, and which customer booked)
//                                   this long after their last visit, and delete old booking notices and answered
//                                   complaints (docs/production/CLINICS.md). The visits and their prices stay, as numbers
// The photo categories clear only the picture: the row (who, when, size, SHA-256) stays as evidence that it existed,
// and the receipt amount, cash ledger, history and audit log are untouched. The apps then say the photo was deleted.
// Only one run works at a time: a second one, started while the first holds the lock, exits without deleting anything.
// Kept on purpose, whatever the settings: orders, the cash ledger and the audit log (accounting and legal records).
//
//   node scripts/retention.mjs [--dry-run]
import '../dist/env.js';
import { PrismaClient } from '@prisma/client';
import { parcelPolicy } from '../dist/parcels/parcel-config.js';
import { receiptAnswerDays } from '../dist/anything/anything-config.js';

const dry = process.argv.includes('--dry-run');
/** Only pharmacy chat has a default (owner, 17 December 2026); every other unset period deletes nothing. */
const defaults = { RETENTION_PHARMACY_CHAT_DAYS: '30' };
const setting = (name, max) => {
  const raw = process.env[name]?.trim() || defaults[name];
  if (!raw) return null;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < 1 || n > max) throw new Error(`${name} must be a whole number from 1 to ${max}`);
  return n;
};
/** Repeats a bounded UPDATE (it returns how many rows it changed) until nothing is left, so no transaction grows large. */
const inBatches = async step => { let total = 0, n; do { n = await step(); total += n; } while (n > 0); return total; };
const rules = [
  ['RETENTION_RIDER_LOCATION_HOURS', 24 * 30, 'hours', db => n => db.$executeRaw`UPDATE "Rider" SET latitude = NULL, longitude = NULL, "locationAt" = NULL WHERE "locationAt" < now() - make_interval(hours => ${n}::int) AND NOT online`],
  ['RETENTION_CHAT_DAYS', 3650, 'days', db => async n => {
    const finished = db.$queryRaw`SELECT id FROM "Order" WHERE status IN ('DELIVERED', 'CANCELLED') AND "updatedAt" < now() - make_interval(days => ${n}::int)`;
    const ids = (await finished).map(r => r.id);
    let total = 0;
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      total += await db.chatNotice.deleteMany({ where: { orderId: { in: part } } }).then(r => r.count);
      total += await db.chatRead.deleteMany({ where: { orderId: { in: part } } }).then(r => r.count);
      total += await db.chatMessage.deleteMany({ where: { orderId: { in: part } } }).then(r => r.count);
      total += await db.chatBlock.deleteMany({ where: { orderId: { in: part } } }).then(r => r.count);
      total += await db.chatHold.deleteMany({ where: { orderId: { in: part } } }).then(r => r.count);
    }
    // Order-anything requests (src/chat/anything-chat.ts): their conversation and its message notices. Reports stay,
    // like order chat reports; the request itself and its history are records and stay too.
    const requests = (await db.$queryRaw`SELECT id FROM "AnythingOrder" WHERE status IN ('DELIVERED', 'CANCELLED') AND "updatedAt" < now() - make_interval(days => ${n}::int)`).map(r => r.id);
    for (let i = 0; i < requests.length; i += 500) {
      const part = requests.slice(i, i + 500);
      total += await db.anythingOrderNotice.deleteMany({ where: { anythingOrderId: { in: part }, kind: 'ANYTHING_CHAT_MESSAGE' } }).then(r => r.count);
      total += await db.anythingChatRead.deleteMany({ where: { anythingOrderId: { in: part } } }).then(r => r.count);
      total += await db.anythingChatMessage.deleteMany({ where: { anythingOrderId: { in: part } } }).then(r => r.count);
      total += await db.anythingChatBlock.deleteMany({ where: { anythingOrderId: { in: part } } }).then(r => r.count);
      total += await db.anythingChatHold.deleteMany({ where: { anythingOrderId: { in: part } } }).then(r => r.count);
    }
    return total;
  }],
  ['RETENTION_PHARMACY_CHAT_DAYS', 365, 'days', db => n => inBatches(async () => {
    const old = await db.pharmacyChatMessage.findMany({ where: { createdAt: { lt: new Date(Date.now() - n * 86_400_000) } }, select: { id: true }, take: 500 });
    if (!old.length) return 0;
    const ids = old.map(m => m.id);
    // Notices first (they name the message); the photo goes with its message (ON DELETE CASCADE).
    const notices = await db.pharmacyChatNotice.deleteMany({ where: { messageId: { in: ids } } });
    const messages = await db.pharmacyChatMessage.deleteMany({ where: { id: { in: ids } } });
    return notices.count + messages.count;
  })],
  ['RETENTION_PHARMACY_INVOICE_DAYS', 3650, 'days', db => n => inBatches(() => db.$transaction(async tx => {
    // Marked first: the database lets go of the lines only of an invoice whose details are marked deleted.
    const done = await tx.$queryRaw`UPDATE "PharmacyInvoice" SET note = NULL, "detailsDeletedAt" = now() WHERE id IN (
      SELECT id FROM "PharmacyInvoice" WHERE status IN ('ORDERED', 'CANCELLED') AND "detailsDeletedAt" IS NULL AND "closedAt" < now() - make_interval(days => ${n}::int) LIMIT 500) RETURNING id`;
    if (!done.length) return 0;
    await tx.$executeRaw`DELETE FROM "PharmacyInvoiceLine" WHERE "invoiceId" = ANY(${done.map(r => r.id)}::text[])`;
    return done.length;
  }))],
  ['RETENTION_SUPPORT_DAYS', 3650, 'days', db => async n => {
    const old = await db.supportTicket.findMany({ where: { status: 'RESOLVED', lastMessageAt: { lt: new Date(Date.now() - n * 86_400_000) } }, select: { id: true }, take: 5000 });
    const ids = old.map(t => t.id);
    const messages = await db.supportMessage.deleteMany({ where: { ticketId: { in: ids } } });
    const tickets = await db.supportTicket.deleteMany({ where: { id: { in: ids } } });
    return messages.count + tickets.count;
  }],
  ['RETENTION_RECEIPTS_DAYS', 3650, 'days', db => n => db.mutationReceipt.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - n * 86_400_000) } } }).then(r => r.count)],
  ['RETENTION_CHALLENGES_DAYS', 365, 'days', db => n => db.identityChallenge.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - n * 86_400_000) } } }).then(r => r.count)],
  ['RETENTION_JOIN_REQUESTS_DAYS', 3650, 'days', db => n => db.joinRequest.deleteMany({ where: { status: { in: ['ACCEPTED', 'DECLINED'] }, updatedAt: { lt: new Date(Date.now() - n * 86_400_000) } } }).then(r => r.count)],
  ['RETENTION_ANYTHING_RECEIPTS_DAYS', 3650, 'days', db => n => inBatches(() => db.$executeRaw`
    UPDATE "AnythingReceiptImage" SET bytes = NULL, "bytesDeletedAt" = now() WHERE id IN (
      SELECT i.id FROM "AnythingReceiptImage" i JOIN "AnythingOrder" a ON a.id = i."anythingOrderId"
      WHERE i."bytesDeletedAt" IS NULL AND a.status IN ('DELIVERED', 'CANCELLED') AND a."updatedAt" < now() - make_interval(days => ${n}::int)
        AND (a.status = 'CANCELLED' OR a."receiptAnswer" = 'CONFIRMED' OR a."deliveredAt" < now() - make_interval(days => ${receiptAnswerDays}::int))
        AND NOT EXISTS (SELECT 1 FROM "SupportTicket" t JOIN "SupportMessage" m ON m."ticketId" = t.id
          WHERE t.status <> 'RESOLVED' AND m.body LIKE 'Order anything ' || a.id || '%')
      LIMIT 500)`)],
  ['RETENTION_ORDER_PHOTOS_DAYS', 3650, 'days', db => n => inBatches(() => db.$executeRaw`
    UPDATE "OrderPhoto" SET bytes = NULL, "bytesDeletedAt" = now() WHERE id IN (
      SELECT f.id FROM "OrderPhoto" f JOIN "Order" o ON o.id = f."orderId"
      WHERE f."bytesDeletedAt" IS NULL AND o.status IN ('DELIVERED', 'CANCELLED', 'DISPUTED') AND o."updatedAt" < now() - make_interval(days => ${n}::int)
        AND NOT EXISTS (SELECT 1 FROM "LiveReturnCase" c WHERE c."orderId" = o.id AND c.state IN ('REQUESTED', 'APPROVED'))
        AND NOT EXISTS (SELECT 1 FROM "SupportTicket" t WHERE t."orderId" = o.id AND t.status <> 'RESOLVED')
      LIMIT 500)`)],
  ['RETENTION_PARCEL_PHOTOS_DAYS', 3650, 'days', db => n => inBatches(() => db.$executeRaw`
    UPDATE "ParcelPhoto" SET bytes = NULL, "bytesDeletedAt" = now() WHERE id IN (
      SELECT f.id FROM "ParcelPhoto" f JOIN "Order" o ON o.id = f."orderId"
      WHERE f."bytesDeletedAt" IS NULL AND o.status IN ('DELIVERED', 'CANCELLED')
        AND o."updatedAt" < now() - make_interval(days => ${n}::int) AND o."updatedAt" < now() - make_interval(hours => ${parcelPolicy.claimHours}::int)
        AND NOT EXISTS (SELECT 1 FROM "SupportTicket" t WHERE t."orderId" = o.id AND t.status <> 'RESOLVED')
      LIMIT 500)`)],
  ['RETENTION_CLINIC_DAYS', 3650, 'days', db => async n => {
    const before = new Date(Date.now() - n * 86_400_000);
    const gone = (await db.clinicNotice.deleteMany({ where: { createdAt: { lt: before } } })).count + (await db.clinicComplaint.deleteMany({ where: { answeredAt: { lt: before } } })).count;
    return gone + await inBatches(async () => {
      const ids = (await db.$queryRaw`SELECT p.id FROM "ClinicPatient" p WHERE p."erasedAt" IS NULL AND p."createdAt" < ${before}
        AND NOT EXISTS (SELECT 1 FROM "ClinicAppointment" a WHERE a."patientId" = p.id AND a.day >= (now() - make_interval(days => ${n}::int))::date) LIMIT 500`).map(row => row.id);
      if (!ids.length) return 0;
      const [, cleared] = await db.$transaction([
        db.$executeRaw`UPDATE "ClinicAppointment" SET "bookedById" = NULL WHERE "patientId" = ANY(${ids}) AND "bookedById" IS NOT NULL`,
        // The same words as src/clinics/clinic-leave.ts.
        db.$executeRaw`UPDATE "ClinicPatient" SET name = 'مريض محذوف', phone = '', "ownPhone" = NULL, "birthYear" = NULL, sex = NULL, "personId" = NULL, "customerId" = NULL, "erasedAt" = now() WHERE id = ANY(${ids})`,
      ]);
      return cleared;
    });
  }],
];

const db = new PrismaClient({ log: [] });
let failed = false;
try {
  // A session lock: released when this run disconnects, even after a crash.
  const [{ locked }] = await db.$queryRaw`SELECT pg_try_advisory_lock(hashtextextended('tayarak:retention', 0)) AS locked`;
  if (!locked) { console.log('Another retention run holds the lock; nothing deleted'); rules.length = 0; }
  for (const [name, max, unit, make] of rules) {
    let n;
    try { n = setting(name, max); } catch (error) { console.error(error.message); failed = true; continue; }
    if (n === null) { console.log(`${name}: not set, nothing deleted`); continue; }
    if (dry) { console.log(`${name}=${n} ${unit}: dry run, nothing deleted`); continue; }
    try { console.log(`${name}=${n} ${unit}: ${await make(db)(n)} rows`); }
    catch { console.error(`${name}: failed (check the tayarak_retention grants)`); failed = true; }
  }
  // For the staff health page: when the purge last finished (counts are in the log, not here). A dry run or a run in
  // which a category failed is not a finished purge: its data is still there, so the page must go late.
  if (rules.length && !dry && !failed) await db.$executeRaw`INSERT INTO "ServiceHeartbeat" (name, at) VALUES ('retention', now()) ON CONFLICT (name) DO UPDATE SET at = now()`.catch(() => { console.error('retention: could not record the heartbeat'); });
} finally { await db.$disconnect(); }
process.exitCode = failed ? 1 : 0;
