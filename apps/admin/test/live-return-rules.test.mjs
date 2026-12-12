import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveReturnReason, liveReturnRefundState, liveReturnState, riderFaultState } from '../src/app/live-return-rules.mjs';

test('real-order return labels are Arabic and never invent a state', () => {
  assert.equal(liveReturnState('APPROVED'), 'اتوافق عليه • مستني المحل يستلم');
  assert.equal(liveReturnReason('WRONG_ITEM'), 'منتج غلط');
  assert.equal(liveReturnState('SOMETHING_NEW'), 'SOMETHING_NEW', 'an unknown state is shown as it came');
});

test('D4 refund and Rider-fault labels say who owes what, and never claim money moved before it is recorded', () => {
  assert.equal(liveReturnRefundState('SHOP_TO_REFUND'), 'المحل لازم يرجّع فلوس البضاعة للعميل');
  assert.match(liveReturnRefundState('AWAITING_CUSTOMER'), /مستني العميل يأكد/);
  assert.match(liveReturnRefundState('AFTER_GOODS_BACK'), /بعد ما المحل يستلم/);
  assert.match(riderFaultState('APPROVED'), /رسوم التوصيل بترجع للعميل/);
  assert.equal(riderFaultState('NEW'), 'NEW');
});
