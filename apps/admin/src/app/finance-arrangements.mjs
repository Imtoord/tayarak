/**
 * «المراجعة المحاسبية» (design v5): which goods arrangements need a person, and why, in a few words. The rules are the
 * service's own fields (reconciliationHold and its reason, open claims, goodsSettled); nothing is decided here.
 */
import { fill } from '../l10n/text.mjs';

const holds = {
  CANCELLED_GOODS_REVIEW: 'طلب اتلغى بعد ما اتدفع فيه',
  CONFLICTING_OUTGOING_PROOFS: 'نتائج صرف تجريبية متعارضة',
  OUTGOING_OBSERVATION_UNRECONCILED: 'نتيجة صرف تجريبية محتاجة مصالحة',
};
/** On hold for reconciliation, or with a payment claim nobody has confirmed yet. */
export const needsReview = row => row.reconciliationHold === true || row.openClaimCount > 0;
/** What the reviewer looks at first. A hold comes before open claims. */
export function reviewProblem(row) {
  if (row.reconciliationHold) return holds[row.reconciliationHoldReason] ?? 'قيد تعويضي • التمويل متوقف للمصالحة';
  if (row.openClaimCount > 0) return fill('مطالبات دفع مستنية تأكيد: {count}', { count: row.openClaimCount });
  return '';
}
export function arrangementState(row) {
  if (row.reconciliationHold) return { label: 'متوقف للمراجعة', tone: 'danger' };
  if (row.openClaimCount > 0) return { label: 'مطالبة مستنية', tone: 'warning' };
  return row.goodsSettled ? { label: 'مطابق', tone: 'success' } : { label: 'التزامات مفتوحة', tone: 'neutral' };
}
