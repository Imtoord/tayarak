import { ApiError } from './web-session.mjs';

export const caseStates = {
  WITH_RIDER: { label: 'البضاعة مع المندوب', tone: 'warning' },
  AWAITING_MERCHANT: { label: 'مستنية رد الفرع', tone: 'warning' },
  AWAITING_GOODS: { label: 'الفرع وافق • مستني البضاعة', tone: 'info' },
  REFUSED: { label: 'الفرع رفض • القرار للعميل', tone: 'danger' },
  DISPUTED: { label: 'نزاع محتاج قرار الإدارة', tone: 'danger' },
  CLOSED_RETURNED: { label: 'رجعت للفرع', tone: 'success' },
  CLOSED_ACCEPTED: { label: 'الشكوى اتقبلت بدون رجوع بضاعة', tone: 'success' },
  CLOSED_NOT_RETURNED: { label: 'اتقفلت من غير رجوع البضاعة', tone: 'neutral' },
  CLOSED_WITHDRAWN: { label: 'العميل سحب الطلب', tone: 'neutral' },
};
export const reasonLabels = {
  ORDER_CANCELLED: 'إلغاء الطلب بالكامل', DAMAGED_ITEM: 'منتج تالف', WRONG_ITEM: 'منتج غلط', MISSING_ITEM: 'منتج ناقص', CHANGED_MIND: 'العميل غيّر رأيه',
  GOODS_LOST: 'البضاعة ضاعت', GOODS_DAMAGED: 'البضاعة اتضررت', BRANCH_CLOSED: 'الفرع مقفول', BRANCH_REFUSED: 'الفرع رفض الاستلام',
  GOODS_INCOMPLETE: 'البضاعة ناقصة', NOT_RETURNABLE: 'منتج مينفعش يرجع', CLAIM_NOT_SUPPORTED: 'مفيش اللي يثبت الشكوى',
};
export const eventLabels = {
  OPENED: 'اتفتح سجل المرتجع', RIDER_HANDED_BACK: 'المندوب سجّل تسليم البضاعة للفرع', RIDER_REPORTED_PROBLEM: 'المندوب بلّغ عن مشكلة',
  MERCHANT_APPROVED: 'الفرع وافق على الشكوى', MERCHANT_RECEIVED: 'الفرع أكد استلام البضاعة', MERCHANT_REFUSED: 'الفرع رفض',
  CUSTOMER_DISPUTED: 'العميل اعترض على الرفض', CUSTOMER_WITHDREW: 'العميل سحب الطلب', ADMIN_ESCALATED: 'الإدارة حولته لنزاع',
  ADMIN_RETRY_RETURN: 'الإدارة طلبت محاولة إرجاع تانية', ADMIN_RESOLVED_RETURNED: 'قرار الإدارة: البضاعة رجعت',
  ADMIN_RESOLVED_ACCEPTED: 'قرار الإدارة: الشكوى مقبولة', ADMIN_RESOLVED_NOT_RETURNED: 'قرار الإدارة: البضاعة مرجعتش',
};
export const actionForms = {
  MERCHANT_RECEIVED: { label: 'أكدت استلام البضاعة', confirm: 'عدّيت البضاعة المكتوبة في السجل واستلمتها في الفرع.' },
  MERCHANT_APPROVED: { label: 'الموافقة على الشكوى', confirm: 'راجعت شكوى العميل وموافق عليها. الموافقة مش استرداد فلوس.' },
  MERCHANT_REFUSED: { label: 'رفض', danger: true, reasons: ['GOODS_DAMAGED', 'GOODS_INCOMPLETE', 'NOT_RETURNABLE', 'CLAIM_NOT_SUPPORTED'], confirm: 'راجعت السجل وعارف إن الرفض ممكن يتحول لنزاع.' },
  ADMIN_ESCALATED: { label: 'تحويل لنزاع', danger: true, note: true, confirm: 'محتاج تدخل الإدارة لأن الأطراف مش هتقفله لوحدها.' },
  ADMIN_RETRY_RETURN: { label: 'محاولة إرجاع تانية', note: true, confirm: 'البضاعة لسه مع المندوب وهيحاول يرجعها للفرع.' },
  ADMIN_RESOLVED_RETURNED: { label: 'البضاعة رجعت', note: true, confirm: 'اتأكدت إن البضاعة رجعت للفرع.' },
  ADMIN_RESOLVED_ACCEPTED: { label: 'قبول الشكوى', note: true, confirm: 'الشكوى مقبولة بدون رجوع بضاعة. القرار مش بيسجل استرداد.' },
  ADMIN_RESOLVED_NOT_RETURNED: { label: 'البضاعة مرجعتش', danger: true, note: true, confirm: 'القرار بيسجل الواقعة بس ومش بيحدد مين يتحمل قيمتها.' },
};

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
/** A response that claims money moved is never rendered: this flow cannot move any. */
const noMoney = row => { if (!row || row.isSandbox !== true || row.financialMovement !== false || row.refundRecorded !== false || row.refundPromised !== false) bad(); return row; };
export function parseCase(row) {
  noMoney(row); id(row.id); id(row.orderId); count(row.version);
  if (!Object.hasOwn(caseStates, row.state) || !Object.hasOwn(reasonLabels, row.reason) || !Array.isArray(row.items) || !Array.isArray(row.events) || !row.events.length || !Array.isArray(row.actions)) bad();
  if (row.events.some((event, index) => event.version !== index + 1 || !Object.hasOwn(eventLabels, event.kind)) || row.events.at(-1).state !== row.state || row.version !== row.events.length) bad();
  count(row.goodsPiasters);
  return row;
}
/**
 * 1.0.0 QA B7: the cancellation and return-case lists here are the synthetic (sandbox) recovery desk, which answers 503
 * when SANDBOX_RECOVERY_ENABLED is off. That is not an error of the page: real-order returns (LiveReturns) still work.
 * Returns null for that answer, so the page shows a calm note instead of «الخدمة دي غير مفعّلة حاليًا.».
 */
export async function sandboxList(read) {
  try { return await read(); } catch (error) { if (error instanceof ApiError && error.status === 503) return null; throw error; }
}

export function parsePage(page, parse) {
  noMoney(page);
  if (!Array.isArray(page.items) || (page.nextBefore !== null && typeof page.nextBefore !== 'string')) bad();
  return { items: page.items.map(parse), nextBefore: page.nextBefore };
}
export function parseCancellation(row) {
  noMoney(row); id(row.id); id(row.orderId); count(row.orderVersion); count(row.otherMastersWaiting); count(row.productsTotalPiasters);
  if (!Array.isArray(row.branches) || !row.branches.length || typeof row.canProcess !== 'boolean') bad();
  return row;
}
/** What processing will actually do, branch by branch, before anyone confirms it. */
export function cancellationPlan(row, holder = {}) {
  const collected = row.branches.filter(branch => branch.status === 'PICKED_UP' || holder[branch.vendorOrderId]).length;
  const delivered = row.orderStatus === 'DELIVERED';
  return { delivered, collected, stopped: delivered ? 0 : row.branches.filter(branch => ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].includes(branch.status) && !holder[branch.vendorOrderId]).length, returns: delivered ? row.branches.filter(branch => !branch.returnCaseId).length : collected };
}

/** The server was too busy for a step that may be recorded already by an earlier try: it does not say that nothing was. */
export const busyAgain = () => new ApiError(429, 'السيرفر مشغول دلوقتي. استنى شوية وأكّد نفس الخطوة.', true);
/** Sends one command at a time. When the outcome is unknown the exact same body
 * and key are kept, so a retry can never record a second step. */
export class RecoveryCommands {
  pending = null;
  /** The answer to an earlier try of this command never came, so it may be recorded already. */
  unsure = false;
  constructor(session, newKey = () => crypto.randomUUID(), check = noMoney) { this.session = session; this.check = check; this.newKey = newKey; this.revision = session.revision; }
  async send(path, body, method = 'POST', picture) {
    if (this.pending) throw new ApiError(409, 'في خطوة لسه نتيجتها مش مؤكدة. أكدها الأول.');
    this.unsure = false;
    this.pending = Object.freeze({ path, method, key: this.newKey(), ...(picture ? { picture } : { body: Object.freeze({ ...body }) }) });
    return this.retry();
  }
  async retry() {
    const command = this.pending;
    if (!command) throw new ApiError(409, 'مفيش خطوة معلقة.');
    if (this.session.revision !== this.revision) { this.pending = null; throw new ApiError(401, 'الجلسة اتغيّرت. سجّل دخولك من جديد.'); }
    try {
      const result = await this.session.request(command.path, { method: command.method, key: command.key, body: command.body, picture: command.picture });
      this.pending = null;
      return this.check(result);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      // Only an answer that proves nothing was recorded may drop the command. A busy server (429) proves it for this try
      // alone, so after a try whose answer was lost the command stays.
      if ([400, 401, 403, 404, 409, 413, 415].includes(status) || (status === 429 && !this.unsure)) this.pending = null;
      else if (status === 429) throw busyAgain();
      else this.unsure = true;
      throw error;
    }
  }
}

/**
 * Brings the screen up to date after a step. Recorded: `done` empties or closes the form, then `reload` reads the rows
 * again. Refused: only `reload`, because the screen was stale, and what the person typed stays for another try. A plain
 * function is a `reload` alone. A form for something new gives only `done`: a refusal leaves nothing stale behind it.
 */
export async function followUp(after, recorded, answer) {
  const { reload, done } = typeof after === 'function' ? { reload: after } : after ?? {};
  if (recorded) { await done?.(answer); await reload?.(); } else await reload?.().catch(() => {});
}

/**
 * The tiles on top of «الإلغاءات والمرتجعات» (design v5), counted from the open rows the page shows: open cancellation
 * requests, open return cases, what waits for this reader's decision, and goods still with a Rider.
 */
export function recoveryFigures(requests, cases) {
  return {
    cancellations: requests.length, cases: cases.length,
    mine: requests.filter(row => row.canProcess).length + cases.filter(row => row.actions.length > 0).length,
    withRider: cases.filter(row => row.state === 'WITH_RIDER').length,
  };
}
