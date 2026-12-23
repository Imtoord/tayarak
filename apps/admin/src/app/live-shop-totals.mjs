/**
 * The tiles on top of the shop's real-cash statement (design v5): the branches' figures added up. What Riders paid, what
 * went back to them and what went back to customers stay apart; the net is the service's own per-branch net, summed, never recomputed here.
 */
export function liveStatementTotals(branches) {
  const sum = key => branches.reduce((total, branch) => {
    if (!Number.isSafeInteger(branch[key])) throw new Error('Invalid statement');
    return total + branch[key];
  }, 0);
  return { paidPiasters: sum('paidPiasters'), refundedPiasters: sum('refundedPiasters'), refundedToCustomersPiasters: sum('refundedToCustomersPiasters'), netPiasters: sum('netPiasters'), unanswered: sum('unanswered'), disputed: sum('disputed') };
}
/** What one row of the statement was and where it stands. The shop answers a refund to a Rider; the customer answers a refund to the customer. */
export function statementMove(row) {
  const waits = { MERCHANT_GOODS_REFUND: 'مستني تأكيدك', SHOP_CUSTOMER_REFUND: 'مستني تأكيد العميل' }[row.kind];
  return {
    label: row.kind === 'MERCHANT_GOODS_PAYMENT' ? 'المندوب دفع' : row.kind === 'SHOP_CUSTOMER_REFUND' ? 'رجّعت للعميل (مرتجع)' : 'رجّعت للمندوب',
    state: row.reversed ? { label: 'قيد ملغي', tone: 'warning' } : row.answer === 'DISPUTED' ? { label: 'معترض عليه', tone: 'danger' } : row.answer === 'CONFIRMED' ? { label: 'اتأكد', tone: 'success' } : waits ? { label: waits, tone: 'warning' } : null,
  };
}
