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

test('return decisions and refunds use labelled in-page forms with checks, not prompt() (1.0.0 QA B12)', async () => {
  const { returnForm, returnFormProblem } = await import('../src/app/live-return-rules.mjs');
  for (const kind of ['approve', 'refuse', 'onBehalf', 'fault']) { assert.ok(returnForm(kind).required); assert.equal(returnFormProblem(kind, '   '), 'اكتب السبب علشان يتسجل.'); assert.equal(returnFormProblem(kind, 'Synthetic reason'), null); }
  assert.equal(returnForm('refund').required, false); assert.equal(returnFormProblem('refund', ''), null);
  assert.equal(returnFormProblem('refund', 'x'.repeat(121)), 'النص طويل. اختصره شوية.');
  assert.throws(() => returnForm('other'));
  const { readFileSync } = await import('node:fs');
  assert.doesNotMatch(readFileSync(new URL('../src/app/live-returns.tsx', import.meta.url), 'utf8'), /window\.prompt/);
});
