import { DispatchOfferState, Prisma } from '@prisma/client';

export const dispatchNoticeTitles = {
  DISPATCH_OFFERED: 'عندك عرض طلب تجريبي • راجع المتاح قبل القبول',
  DISPATCH_ACCEPTED: 'اتسجل قبول عرض تجريبي',
  DISPATCH_REJECTED: 'اتسجل رفض عرض تجريبي',
  DISPATCH_EXPIRED: 'انتهت مدة عرض تجريبي',
  DISPATCH_REVOKED: 'عرض تجريبي اتقفل أو اتسحب',
};
const kinds: Record<DispatchOfferState, keyof typeof dispatchNoticeTitles> = {
  OFFERED: 'DISPATCH_OFFERED', ACCEPTED: 'DISPATCH_ACCEPTED', REJECTED: 'DISPATCH_REJECTED', EXPIRED: 'DISPATCH_EXPIRED', REVOKED: 'DISPATCH_REVOKED',
};
export async function emitDispatchNotices(tx: Prisma.TransactionClient, jobId: string) {
  let enabled = false;
  try { enabled = process.env.CHAT_SANDBOX_ENABLED === 'true' && process.env.NODE_ENV === 'test' && new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'); } catch { /* closed */ }
  if (!enabled) return;
  const job = await tx.dispatchJob.findFirst({ where: { id: jobId, order: { isSandbox: true } }, select: { orderId: true } });
  if (!job) return;
  const now = Date.now();
  const offers = await tx.dispatchOffer.findMany({ where: { jobId, expiresAt: { gt: new Date(now - 24 * 3600000) }, rider: { user: { isActive: true, role: 'RIDER' } } }, select: { id: true, state: true, expiresAt: true, rider: { select: { userId: true } } } });
  const rows = offers.filter(offer => offer.state !== 'OFFERED' || offer.expiresAt.getTime() > now).map(offer => ({ orderId: job.orderId, recipientId: offer.rider.userId, channel: 'offers', kind: kinds[offer.state], messageId: `dispatch:${offer.id}:${offer.state}:${offer.expiresAt.toISOString()}` }));
  for (let offset = 0; offset < rows.length; offset += 200) await tx.chatNotice.createMany({ data: rows.slice(offset, offset + 200), skipDuplicates: true });
}
