import { Prisma } from '@prisma/client';

export type OrderNoticeKind = 'ORDER_CREATED' | 'ORDER_CANCELLATION' | 'VENDOR_STATUS' | 'VENDOR_READY' | 'ORDER_ASSIGNED' | 'SANDBOX_MERCHANT_DECLARED' | 'SANDBOX_RIDER_ACKNOWLEDGED' | 'RETURN_UPDATED' | 'ORDER_SUBSTITUTION' | 'ORDER_ITEM_REMOVED' | 'SCHEDULE_CHANGED' | 'SCHEDULED_STOCK_UNAVAILABLE'
  | 'LIVE_SHOP_PAID' | 'LIVE_SHOP_REFUND' | 'LIVE_PICKED_UP' | 'LIVE_DELIVERED'
  // «استلام من المحل»: the customer collects at the shop (commerce/pickup.ts).
  | 'PICKUP_ACCEPTED' | 'PICKUP_READY' | 'PICKUP_COLLECTED' | 'PICKUP_NO_SHOW'
  | 'PARCEL_PICKED_UP' | 'PARCEL_DELIVERED' | 'PARCEL_RETURNING' | 'PARCEL_RETURNED'
  // Personal rides (rides/rides.ts writes these itself: a ride has no shop, and its Rider is told on their own channel).
  | 'RIDE_OFFER' | 'RIDE_ACCEPTED' | 'RIDE_ARRIVED' | 'RIDE_STARTED' | 'RIDE_COMPLETED' | 'RIDE_CANCELLED' | 'RIDE_RIDER_LEFT' | 'RIDE_OFFER_TAKEN' | 'RIDE_PRICE_PROPOSED' | 'RIDE_PRICE_AGREED';
export const orderNoticeTitles: Record<OrderNoticeKind, string> = {
  ORDER_CREATED: 'طلب تجريبي جديد اتسجل',
  ORDER_ASSIGNED: 'مندوب قبل طلب تجريبي',
  ORDER_CANCELLATION: 'في طلب إلغاء للطلب بالكامل • محتاج متابعة',
  RETURN_UPDATED: 'في تحديث على مرتجع فرع • مش تأكيد استرداد فلوس',
  ORDER_SUBSTITUTION: 'في تغيير في منتجات طلب • راجع الطلب',
  ORDER_ITEM_REMOVED: 'العميل شال منتج من الطلب • راجع المنتجات والإجمالي',
  VENDOR_STATUS: 'في تحديث في تجهيز طلب',
  VENDOR_READY: 'في تحديث جاهزية لمحل في طلب',
  SANDBOX_MERCHANT_DECLARED: 'اتسجل إعلان تسليم تجريبي من التاجر • راجع سجل الفرع',
  SANDBOX_RIDER_ACKNOWLEDGED: 'اتسجل تأكيد استلام تجريبي من المندوب • مش تسليم للعميل',
  SCHEDULE_CHANGED: 'ميعاد الطلب المجدول اتغير',
  SCHEDULED_STOCK_UNAVAILABLE: 'منتج في طلبك المجدول خلص • خدمة العملاء هتكلمك',
  LIVE_SHOP_PAID: 'المندوب دفع واستلم الطلب • لو ده محصلش قولنا',
  LIVE_SHOP_REFUND: 'المندوب سجّل إنك رجّعتله فلوس بضاعة ملغية • أكّد أو اعترض',
  LIVE_PICKED_UP: 'المندوب استلم الطلب من المحل',
  LIVE_DELIVERED: 'طلبك اتسلّم • أكّد الاستلام أو قول لو في مشكلة',
  PICKUP_ACCEPTED: 'المحل قبل طلبك وبيجهّزه • شوف هيبقى جاهز إمتى',
  PICKUP_READY: 'طلبك جاهز، تعالى استلمه',
  PICKUP_COLLECTED: 'استلمت طلبك من المحل • شكرًا',
  PICKUP_NO_SHOW: 'المحل لغى طلبك علشان محدش جه يستلمه',
  PARCEL_PICKED_UP: 'المندوب استلم الطرد وفي الطريق للمستلم',
  PARCEL_DELIVERED: 'الطرد اتسلّم للمستلم',
  PARCEL_RETURNING: 'المستلم مكانش موجود • المندوب راجعلك بالطرد',
  PARCEL_RETURNED: 'الطرد رجعلك',
  RIDE_OFFER: 'عندك طلب مشوار جديد • راجعه وقرّر',
  RIDE_ACCEPTED: 'مندوب قبل مشوارك وجايلك',
  RIDE_ARRIVED: 'المندوب وصل ومستنيك عند نقطة الركوب',
  RIDE_STARTED: 'مشوارك بدأ • لو مركبتش كلّم الدعم',
  RIDE_COMPLETED: 'مشوارك خلص • قيّم المندوب',
  RIDE_CANCELLED: 'المشوار اتلغى',
  RIDE_RIDER_LEFT: 'المندوب اعتذر عن المشوار • بندوّرلك على مندوب تاني',
  RIDE_OFFER_TAKEN: 'المشوار ده اتقبل من مندوب تاني',
  RIDE_PRICE_PROPOSED: 'مندوب اقترح سعر لمشوارك • شوفه واختار',
  RIDE_PRICE_AGREED: 'العميل وافق على سعرك • المشوار معاك',
};
/** A real order's wording, where the sandbox one says "تجريبي" (test). */
export const liveOrderNoticeTitles: Partial<Record<OrderNoticeKind, string>> = {
  ORDER_CREATED: 'طلب جديد اتسجل',
  ORDER_ASSIGNED: 'مندوب قبل الطلب',
  ORDER_CANCELLATION: 'الطلب اتلغى • راجعه لو فيه فلوس أو بضاعة لسه هترجع',
};
/** Who hears a notice. A kind not listed reaches the customer, every shop of the order and the assigned Rider. */
const audience: Partial<Record<OrderNoticeKind, ('customer' | 'vendor' | 'rider')[]>> = {
  // The customer removed it themselves: the shop of that part and the Rider need the new lines.
  ORDER_ITEM_REMOVED: ['vendor', 'rider'],
  LIVE_SHOP_PAID: ['vendor'], LIVE_SHOP_REFUND: ['vendor'], LIVE_PICKED_UP: ['customer'], LIVE_DELIVERED: ['customer'],
  PICKUP_ACCEPTED: ['customer'], PICKUP_READY: ['customer'], PICKUP_COLLECTED: ['customer'], PICKUP_NO_SHOW: ['customer'],
  PARCEL_PICKED_UP: ['customer'], PARCEL_DELIVERED: ['customer'], PARCEL_RETURNING: ['customer'], PARCEL_RETURNED: ['customer'],
};

/** Sandbox notices need the chat sandbox (test only); real-order notices are always written. */
export function sandboxMessagingEnabled() {
  try { return process.env.CHAT_SANDBOX_ENABLED === 'true' && process.env.NODE_ENV === 'test' && new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'); } catch { return false; }
}

export async function emitOrderNotice(tx: Prisma.TransactionClient, orderId: string, kind: OrderNoticeKind, event: string, vendorOrderId?: string) {
  const order = await tx.order.findFirst({ where: { id: orderId, ...(sandboxMessagingEnabled() ? {} : { isSandbox: false }) }, select: { customerId: true, vendorOrders: { where: { ...(vendorOrderId ? { id: vendorOrderId } : {}), branch: { vendor: { category: { not: 'PHARMACY' } } } }, select: { id: true, branchId: true } } } });
  if (!order) return;
  const to = audience[kind] ?? ['customer', 'vendor', 'rider'];
  const rows: Prisma.ChatNoticeCreateManyInput[] = to.includes('customer') ? [{ orderId, kind, channel: 'order', recipientId: order.customerId, messageId: `event:${event}:customer` }] : [];
  const byBranch = new Map<string, string[]>();
  for (let offset = 0; to.includes('vendor') && offset < order.vendorOrders.length; offset += 500) {
    const members = await tx.branchMembership.findMany({ where: { branchId: { in: order.vendorOrders.slice(offset, offset + 500).map(child => child.branchId) }, user: { isActive: true, role: 'MERCHANT' } }, select: { branchId: true, userId: true } });
    for (const member of members) { const ids = byBranch.get(member.branchId) ?? []; ids.push(member.userId); byBranch.set(member.branchId, ids); }
  }
  for (const child of order.vendorOrders) for (const recipientId of byBranch.get(child.branchId) ?? []) rows.push({ orderId, kind, channel: child.id, recipientId, messageId: `event:${event}:vendor:${child.id}` });
  const assignment = await tx.dispatchAssignment.findFirst({ where: { orderId, active: true, route: { rider: { user: { isActive: true, role: 'RIDER' } } } }, select: { route: { select: { rider: { select: { userId: true } } } } } });
  if (assignment && to.includes('rider')) rows.push({ orderId, kind, channel: 'route', recipientId: assignment.route.rider.userId, messageId: `event:${event}:rider` });
  // A released master has no active assignment, but its original Rider still
  // holds the goods and needs the next step.
  if (kind === 'RETURN_UPDATED' && vendorOrderId) {
    const held = await tx.sandboxReturnCase.findFirst({ where: { orderId, vendorOrderId, riderUser: { isActive: true, role: 'RIDER' } }, select: { riderUserId: true } });
    if (held?.riderUserId) rows.push({ orderId, kind, channel: 'return', recipientId: held.riderUserId, messageId: `event:${event}:return-rider` });
  }
  for (let offset = 0; offset < rows.length; offset += 200) await tx.chatNotice.createMany({ data: rows.slice(offset, offset + 200), skipDuplicates: true });
}
