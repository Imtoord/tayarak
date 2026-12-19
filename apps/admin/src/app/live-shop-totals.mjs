/**
 * The tiles on top of the shop's real-cash statement (design v5): the branches' figures added up. Paid and refunded
 * stay apart; the net is the service's own per-branch net, summed, never recomputed here.
 */
export function liveStatementTotals(branches) {
  const sum = key => branches.reduce((total, branch) => {
    if (!Number.isSafeInteger(branch[key])) throw new Error('Invalid statement');
    return total + branch[key];
  }, 0);
  return { paidPiasters: sum('paidPiasters'), refundedPiasters: sum('refundedPiasters'), netPiasters: sum('netPiasters'), unanswered: sum('unanswered'), disputed: sum('disputed') };
}
