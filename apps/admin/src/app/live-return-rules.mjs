// Labels for real-order returns (docs/production/LIVE_COD.md), kept apart so they can be tested without React.

/** @typedef {{ orderItemId: string, qty: number, name: string, unitPricePiasters: number }} LiveReturnLine */
/** @typedef {{ version: number, kind: string, state: string, note: string | null, actorRole: string, occurredAt: string }} LiveReturnEvent */
/** @typedef {{ id: string, orderId: string, vendorOrderId: string, shop: string, reason: string, note: string | null, goodsPiasters: number, state: string, version: number, lines: LiveReturnLine[], events: LiveReturnEvent[], refundDecision: string }} LiveReturn */

const states = { REQUESTED: 'مستني قرار خدمة العملاء', APPROVED: 'اتوافق عليه • مستني المحل يستلم', REFUSED: 'اترفض', RECEIVED: 'المحل استلم البضاعة' };
const reasons = { DAMAGED: 'تالف', WRONG_ITEM: 'منتج غلط', EXPIRED: 'منتهي الصلاحية', NOT_AS_DESCRIBED: 'مش زي الوصف', OTHER: 'سبب تاني' };

/** @param {string} state */
export const liveReturnState = state => states[/** @type {keyof typeof states} */ (state)] ?? state;
/** @param {string} reason */
export const liveReturnReason = reason => reasons[/** @type {keyof typeof reasons} */ (reason)] ?? reason;
