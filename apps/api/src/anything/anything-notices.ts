/**
 * Push titles for order-anything notices. Their own file with no imports: the push worker reads them, and importing
 * the order-anything module from there would close an import cycle through dispatch.
 */
export const anythingNoticeTitles: Record<string, string> = {
  ANYTHING_OFFER: 'طلب «اطلب أي حاجة» جديد قريب منك • راجعه وقرّر',
  ANYTHING_ACCEPTED: 'مندوب قبل طلبك وهيشتريه',
  ANYTHING_ASSIGNED: 'اتعيّن عليك طلب «اطلب أي حاجة» جديد',
  ANYTHING_RELEASED: 'المندوب ساب طلبك • بندوّر على مندوب تاني',
  ANYTHING_BUDGET_REQUEST: 'المندوب محتاج يزوّد حد المشتريات • ردّ عليه',
  ANYTHING_BUDGET_ANSWERED: 'العميل ردّ على طلب زيادة حد المشتريات',
  ANYTHING_PURCHASED: 'المندوب اشترى طلبك وجاي في الطريق',
  ANYTHING_DELIVERED: 'طلبك اتسلّم • أكّد الاستلام أو قول لو في مشكلة',
  ANYTHING_CANCELLED: 'طلب «اطلب أي حاجة» اتلغى',
  // Never the message text (docs/production/PUSH.md).
  ANYTHING_CHAT_MESSAGE: 'عندك رسالة جديدة في طلب «اطلب أي حاجة»',
};
