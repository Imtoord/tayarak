import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrangementState, needsReview, reviewProblem } from '../src/app/finance-arrangements.mjs';

const row = (change = {}) => ({ reconciliationHold: false, reconciliationHoldReason: null, openClaimCount: 0, goodsSettled: false, ...change });

test('an arrangement needs review when it is on hold or has an unconfirmed claim, and says why', () => {
  assert.equal(needsReview(row()), false);
  assert.equal(needsReview(row({ goodsSettled: true })), false);
  assert.equal(needsReview(row({ openClaimCount: 2 })), true);
  assert.equal(needsReview(row({ reconciliationHold: true })), true);
  assert.equal(reviewProblem(row()), '');
  assert.equal(reviewProblem(row({ openClaimCount: 2 })), 'مطالبات دفع مستنية تأكيد: 2');
  assert.equal(reviewProblem(row({ reconciliationHold: true, reconciliationHoldReason: 'CANCELLED_GOODS_REVIEW', openClaimCount: 3 })), 'طلب اتلغى بعد ما اتدفع فيه');
  // A reason this portal does not know still reads as a hold, never as "fine".
  assert.match(reviewProblem(row({ reconciliationHold: true, reconciliationHoldReason: 'SOMETHING_NEW' })), /متوقف للمصالحة/);
});
test('the state chip never calls a held or claimed arrangement matched', () => {
  assert.deepEqual(arrangementState(row({ goodsSettled: true })), { label: 'مطابق', tone: 'success' });
  assert.equal(arrangementState(row()).tone, 'neutral');
  assert.equal(arrangementState(row({ goodsSettled: true, openClaimCount: 1 })).tone, 'warning');
  assert.equal(arrangementState(row({ goodsSettled: true, reconciliationHold: true })).tone, 'danger');
});
