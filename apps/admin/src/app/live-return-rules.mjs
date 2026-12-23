// Labels for real-order returns (docs/production/LIVE_COD.md), kept apart so they can be tested without React.

/** @typedef {{ orderItemId: string, qty: number, name: string, unitPricePiasters: number }} LiveReturnLine */
/** @typedef {{ version: number, kind: string, state: string, note: string | null, actorRole: string, occurredAt: string }} LiveReturnEvent */
/** @typedef {{ id: string, orderId: string, vendorOrderId: string, shop: string, reason: string, note: string | null, goodsPiasters: number, state: string, version: number, lines: LiveReturnLine[], events: LiveReturnEvent[], refundPolicy: string, refundState: string, refund: LiveReturnRefund | null, riderFault: { id: string, feePiasters: number, state: string } | null }} LiveReturn */
/** @typedef {{ entryId: string, amountPiasters: number, evidenceReference: string | null, recordedAt: string, answer: string | null, answeredBy: string | null, answeredAt: string | null }} LiveReturnRefund */

const states = { REQUESTED: 'مستني قرار خدمة العملاء', APPROVED: 'اتوافق عليه • مستني المحل يستلم', REFUSED: 'اترفض', RECEIVED: 'المحل استلم البضاعة' };
const reasons = { DAMAGED: 'تالف', WRONG_ITEM: 'منتج غلط', EXPIRED: 'منتهي الصلاحية', NOT_AS_DESCRIBED: 'مش زي الوصف', OTHER: 'سبب تاني' };

// Owner decision D4: the shop refunds the goods principal once it has the goods back; the customer confirms.
const refundStates = { AFTER_GOODS_BACK: 'الفلوس بترجع بعد ما المحل يستلم البضاعة', SHOP_TO_REFUND: 'المحل لازم يرجّع فلوس البضاعة للعميل', AWAITING_CUSTOMER: 'المحل سجّل إنه رجّع الفلوس • مستني العميل يأكد', CONFIRMED: 'العميل أكد إن فلوسه رجعت', DISPUTED: 'العميل بيقول الفلوس مرجعتش • للدعم', NONE: 'مفيش فلوس بترجع' };
const faultStates = { REQUESTED: 'خطأ المندوب • مستني قرار المالية', APPROVED: 'خطأ المندوب اتأكد • رسوم التوصيل بترجع للعميل', REFUSED: 'المالية رفضت إن المندوب غلطان' };

/** @param {string} state */
export const liveReturnRefundState = state => refundStates[/** @type {keyof typeof refundStates} */ (state)] ?? state;
/** @param {string} state */
export const riderFaultState = state => faultStates[/** @type {keyof typeof faultStates} */ (state)] ?? state;
/** @param {string} state */
export const liveReturnState = state => states[/** @type {keyof typeof states} */ (state)] ?? state;
/** @param {string} reason */
export const liveReturnReason = reason => reasons[/** @type {keyof typeof reasons} */ (reason)] ?? reason;

/**
 * 1.0.0 QA B12: the in-page forms that replaced the browser's prompt() for return decisions and refunds. Each has a
 * visible label, a limit the API accepts and a check before sending; an optional field may stay empty.
 */
const forms = {
  approve: { label: 'ليه الموافقة؟ (هتتسجل في سجل المرتجع)', submit: 'تأكيد الموافقة', required: true, maxLength: 500 },
  refuse: { label: 'ليه الرفض؟ (العميل هيشوف إن الطلب اترفض)', submit: 'تأكيد الرفض', required: true, maxLength: 500 },
  refund: { label: 'رقم إيصال أو مرجع (اختياري)', submit: 'تسجيل إن الفلوس رجعت', required: false, maxLength: 120 },
  onBehalf: { label: 'العميل أكد إزاي إن فلوسه رجعت؟ (مثلًا: مكالمة الساعة كام) • هيتسجل كدليل', submit: 'تسجيل تأكيد العميل', required: true, maxLength: 500 },
  fault: { label: 'ليه المندوب هو الغلطان؟ موظف مالية تاني هيقرر، ولو وافق رسوم التوصيل ترجع للعميل وتتحسب على المندوب.', submit: 'إرسال للمالية', required: true, maxLength: 500 },
};
/**
 * 1.0.0 re-test: the shop's "goods received" answer, asked on the page (it replaced the browser's confirm()).
 * @param {boolean} restock
 */
export const receiveQuestion = restock => restock
  ? { question: 'البضاعة رجعت سليمة وهترجع للبيع؟ المخزون هيزيد بالكمية دي مرة واحدة.', submit: 'أيوه، استلمتها وهترجع للبيع' }
  : { question: 'البضاعة رجعت بس مش هترجع للبيع (تالفة أو منتهية)؟', submit: 'أيوه، استلمتها ومش هترجع للبيع' };
/** A refund the customer says never came: money staff ask to cancel its row, and once a second one approves the shop records it again (LEDGER.md). */
export const refundReversal = { question: 'ليه قيد رجوع الفلوس ده غلط؟ موظف تاني لازم يوافق على إلغائه، وبعدها يتسجّل من جديد لما الفلوس توصل للعميل.', submit: 'إرسال طلب الإلغاء' };
/** @param {string} kind */
export function returnForm(kind) { const form = forms[kind]; if (!form) throw new Error(`Unknown return form ${kind}`); return form; }
/** The problem with what was typed, or null when it may be sent. @param {string} kind @param {string} value */
export function returnFormProblem(kind, value) {
  const form = returnForm(kind), text = value.trim();
  if (form.required && !text) return 'اكتب السبب علشان يتسجل.';
  if (text.length > form.maxLength) return 'النص طويل. اختصره شوية.';
  return null;
}
