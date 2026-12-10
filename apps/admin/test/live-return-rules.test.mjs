import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveReturnReason, liveReturnState } from '../src/app/live-return-rules.mjs';

test('real-order return labels are Arabic and never invent a state', () => {
  assert.equal(liveReturnState('APPROVED'), 'اتوافق عليه • مستني المحل يستلم');
  assert.equal(liveReturnReason('WRONG_ITEM'), 'منتج غلط');
  assert.equal(liveReturnState('SOMETHING_NEW'), 'SOMETHING_NEW', 'an unknown state is shown as it came');
});
