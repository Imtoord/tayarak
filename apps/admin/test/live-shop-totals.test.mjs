import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveStatementTotals } from '../src/app/live-shop-totals.mjs';

const branch = (change = {}) => ({ branchId: 'b1', label: 'فرع', paidPiasters: 10000, refundedPiasters: 2000, netPiasters: 8000, unanswered: 1, disputed: 0, ...change });

test('the shop statement tiles add the branches up and keep paid and refunded apart', () => {
  assert.deepEqual(liveStatementTotals([branch(), branch({ paidPiasters: 5000, refundedPiasters: 0, netPiasters: 5000, unanswered: 0, disputed: 2 })]), { paidPiasters: 15000, refundedPiasters: 2000, netPiasters: 13000, unanswered: 1, disputed: 2 });
  assert.deepEqual(liveStatementTotals([]), { paidPiasters: 0, refundedPiasters: 0, netPiasters: 0, unanswered: 0, disputed: 0 });
});
test('a branch without whole numbers is refused, not shown as a total', () => {
  assert.throws(() => liveStatementTotals([branch({ paidPiasters: 10.5 })]));
  assert.throws(() => liveStatementTotals([branch({ netPiasters: undefined })]));
});
