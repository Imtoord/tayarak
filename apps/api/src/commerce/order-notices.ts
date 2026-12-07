import { Prisma } from '@prisma/client';

export type OrderNoticeKind = 'ORDER_CREATED' | 'ORDER_CANCELLATION' | 'VENDOR_STATUS' | 'VENDOR_READY' | 'ORDER_ASSIGNED' | 'SANDBOX_MERCHANT_DECLARED' | 'SANDBOX_RIDER_ACKNOWLEDGED' | 'RETURN_UPDATED' | 'ORDER_SUBSTITUTION' | 'SCHEDULE_CHANGED' | 'SCHEDULED_STOCK_UNAVAILABLE';
export const orderNoticeTitles: Record<OrderNoticeKind, string> = {
  ORDER_CREATED: 'طلب تجريبي جديد اتسجل',
  ORDER_ASSIGNED: 'مندوب قبل طلب تجريبي',
  ORDER_CANCELLATION: 'في طلب إلغاء للطلب بالكامل • محتاج متابعة',
  RETURN_UPDATED: 'في تحديث على مرتجع فرع • مش تأكيد استرداد فلوس',
  ORDER_SUBSTITUTION: 'في تغيير في منتجات طلب • راجع الطلب',
  VENDOR_STATUS: 'في تحديث في تجهيز طلب',
  VENDOR_READY: 'في تحديث جاهزية لمحل في طلب',
  SANDBOX_MERCHANT_DECLARED: 'اتسجل إعلان تسليم تجريبي من التاجر • راجع سجل الفرع',
  SANDBOX_RIDER_ACKNOWLEDGED: 'اتسجل تأكيد استلام تجريبي من المندوب • مش تسليم للعميل',
  SCHEDULE_CHANGED: 'ميعاد الطلب المجدول اتغير',
  SCHEDULED_STOCK_UNAVAILABLE: 'منتج في طلبك المجدول خلص • خدمة العملاء هتكلمك',
};

export async function emitOrderNotice(tx: Prisma.TransactionClient, orderId: string, kind: OrderNoticeKind, event: string, vendorOrderId?: string) {
  let enabled = false;
  try { enabled = process.env.CHAT_SANDBOX_ENABLED === 'true' && process.env.NODE_ENV === 'test' && new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'); } catch { /* fail closed */ }
  if (!enabled) return;
  const order = await tx.order.findFirst({ where: { id: orderId, isSandbox: true }, select: { customerId: true, vendorOrders: { where: { ...(vendorOrderId ? { id: vendorOrderId } : {}), branch: { vendor: { category: { not: 'PHARMACY' } } } }, select: { id: true, branchId: true } } } });
  if (!order) return;
  const rows: Prisma.ChatNoticeCreateManyInput[] = [{ orderId, kind, channel: 'order', recipientId: order.customerId, messageId: `event:${event}:customer` }];
  const byBranch = new Map<string, string[]>();
  for (let offset = 0; offset < order.vendorOrders.length; offset += 500) {
    const members = await tx.branchMembership.findMany({ where: { branchId: { in: order.vendorOrders.slice(offset, offset + 500).map(child => child.branchId) }, user: { isActive: true, role: 'MERCHANT' } }, select: { branchId: true, userId: true } });
    for (const member of members) { const ids = byBranch.get(member.branchId) ?? []; ids.push(member.userId); byBranch.set(member.branchId, ids); }
  }
  for (const child of order.vendorOrders) for (const recipientId of byBranch.get(child.branchId) ?? []) rows.push({ orderId, kind, channel: child.id, recipientId, messageId: `event:${event}:vendor:${child.id}` });
  const assignment = await tx.dispatchAssignment.findFirst({ where: { orderId, active: true, route: { rider: { user: { isActive: true, role: 'RIDER' } } } }, select: { route: { select: { rider: { select: { userId: true } } } } } });
  if (assignment) rows.push({ orderId, kind, channel: 'route', recipientId: assignment.route.rider.userId, messageId: `event:${event}:rider` });
  // A released master has no active assignment, but its original Rider still
  // holds the goods and needs the next step.
  if (kind === 'RETURN_UPDATED' && vendorOrderId) {
    const held = await tx.sandboxReturnCase.findFirst({ where: { orderId, vendorOrderId, riderUser: { isActive: true, role: 'RIDER' } }, select: { riderUserId: true } });
    if (held?.riderUserId) rows.push({ orderId, kind, channel: 'return', recipientId: held.riderUserId, messageId: `event:${event}:return-rider` });
  }
  for (let offset = 0; offset < rows.length; offset += 200) await tx.chatNotice.createMany({ data: rows.slice(offset, offset + 200), skipDuplicates: true });
}
