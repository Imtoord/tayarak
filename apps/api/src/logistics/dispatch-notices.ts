import { createHash } from 'node:crypto';
import { DispatchOfferState, Prisma } from '@prisma/client';
import { sandboxMessagingEnabled } from '../commerce/order-notices';

export const dispatchNoticeTitles = {
  ADMIN_ASSISTANCE: 'طلب تجريبي محتاج مساعدة الإدارة في التوزيع',
  DISPATCH_OFFERED: 'عندك عرض طلب تجريبي • راجع المتاح قبل القبول',
  DISPATCH_ACCEPTED: 'اتسجل قبول عرض تجريبي',
  DISPATCH_REJECTED: 'اتسجل رفض عرض تجريبي',
  DISPATCH_EXPIRED: 'انتهت مدة عرض تجريبي',
  DISPATCH_REVOKED: 'عرض تجريبي اتقفل أو اتسحب',
};
/** A real order's wording. */
export const liveDispatchNoticeTitles: Record<keyof typeof dispatchNoticeTitles, string> = {
  ADMIN_ASSISTANCE: 'طلب محتاج مساعدة الإدارة في التوزيع',
  DISPATCH_OFFERED: 'عندك عرض طلب جديد • راجعه قبل ما يخلص وقته',
  DISPATCH_ACCEPTED: 'اتسجل قبولك للعرض',
  DISPATCH_REJECTED: 'اتسجل رفضك للعرض',
  DISPATCH_EXPIRED: 'وقت العرض خلص',
  DISPATCH_REVOKED: 'العرض اتقفل أو اتسحب',
};
const kinds: Record<DispatchOfferState, keyof typeof dispatchNoticeTitles> = {
  OFFERED: 'DISPATCH_OFFERED', ACCEPTED: 'DISPATCH_ACCEPTED', REJECTED: 'DISPATCH_REJECTED', EXPIRED: 'DISPATCH_EXPIRED', REVOKED: 'DISPATCH_REVOKED',
};
export async function emitDispatchNotices(tx: Prisma.TransactionClient, jobId: string) {
  const job = await tx.dispatchJob.findFirst({ where: { id: jobId, ...(sandboxMessagingEnabled() ? {} : { order: { isSandbox: false } }) }, select: { orderId: true, regionId: true, state: true } });
  if (!job) return;
  const now = Date.now();
  const offers = await tx.dispatchOffer.findMany({ where: { jobId, expiresAt: { gt: new Date(now - 24 * 3600000) }, rider: { user: { isActive: true, role: 'RIDER' } } }, select: { id: true, state: true, expiresAt: true, rider: { select: { userId: true } } } });
  const rows = offers.filter(offer => offer.state !== 'OFFERED' || offer.expiresAt.getTime() > now).map(offer => ({ orderId: job.orderId, recipientId: offer.rider.userId, channel: 'offers', kind: kinds[offer.state], messageId: `dispatch:${offer.id}:${offer.state}:${offer.expiresAt.toISOString()}` }));
  if (job.state === 'ADMIN' && !await tx.dispatchOffer.count({ where: { jobId, state: 'OFFERED', expiresAt: { gt: new Date(now) } } })) {
    // Fingerprint the actual offer cycle, not job version: repeated escalation
    // audits must not create duplicate assistance for the same exhausted offers.
    const history = await tx.dispatchOffer.findMany({ where: { jobId }, orderBy: { id: 'asc' }, select: { id: true, state: true, expiresAt: true } });
    const cycle = createHash('sha256').update(JSON.stringify(history)).digest('hex');
    const recipients = await tx.user.findMany({ where: { isActive: true, OR: [{ role: 'SUPER_ADMIN' }, { role: 'ADMIN', regions: { some: { regionId: job.regionId } } }] }, select: { id: true } });
    for (const user of recipients) rows.push({ orderId: job.orderId, recipientId: user.id, channel: jobId, kind: 'ADMIN_ASSISTANCE', messageId: `assistance:${jobId}:${cycle}` });
  }
  for (let offset = 0; offset < rows.length; offset += 200) await tx.chatNotice.createMany({ data: rows.slice(offset, offset + 200), skipDuplicates: true });
}
