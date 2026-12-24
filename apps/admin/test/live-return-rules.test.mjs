import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveReturnReason, liveReturnRefundState, liveReturnState, riderFaultState } from '../src/app/live-return-rules.mjs';
import { open, service } from './screen.mjs';
import { ApiError, serviceOff } from '../src/app/web-session.mjs';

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

test('"goods received" and money disputes are asked on the page, not with confirm() or prompt() (1.0.0 re-test)', async () => {
  const { receiveQuestion } = await import('../src/app/live-return-rules.mjs');
  const { askProblem, evidenceLimit, evidenceMissing, noteLimit } = await import('../src/app/ask-rules.mjs');
  assert.match(receiveQuestion(true).question, /هترجع للبيع/);
  assert.match(receiveQuestion(false).question, /مش هترجع للبيع/);
  assert.notEqual(receiveQuestion(true).submit, receiveQuestion(false).submit, 'each answer says which one it records');
  assert.equal(askProblem('   '), 'اكتب السبب علشان يتسجل.');
  assert.equal(askProblem('', { empty: evidenceMissing }), evidenceMissing);
  assert.equal(askProblem('', { required: false }), null);
  assert.equal(askProblem('x'.repeat(noteLimit + 1)), 'النص طويل. اختصره شوية.');
  assert.equal(askProblem('x'.repeat(evidenceLimit + 1), { maxLength: evidenceLimit }), 'النص طويل. اختصره شوية.');
  assert.equal(askProblem(' Synthetic reason '), null);
  const { readFileSync } = await import('node:fs');
  for (const file of ['live-returns.tsx', 'money-gaps-panel.tsx', 'merchant/live-cash.tsx', 'finance/live/page.tsx']) {
    assert.doesNotMatch(readFileSync(new URL(`../src/app/${file}`, import.meta.url), 'utf8'), /window\.(confirm|prompt)\(|[=(&|!{;]\s*(confirm|prompt)\(/, file);
  }
  const form = readFileSync(new URL('../src/app/inline-ask.tsx', import.meta.url), 'utf8');
  assert.match(form, /className="return-form"/, 'the 48 px buttons of the return forms');
  assert.match(form, /htmlFor=\{field\}/, 'a visible label for the field');
});

// ---- the card itself, as staff see it on /recovery -----------------------------------------------------------------

const disputed = { id: 'case1', orderId: 'order1', vendorOrderId: 'v1', shop: 'Synthetic shop', reason: 'DAMAGED', note: null, goodsPiasters: 1500, state: 'RECEIVED', version: 3, lines: [], events: [], refundPolicy: 'SHOP_REFUNDS_GOODS_FEE_KEPT', refundState: 'DISPUTED', refundEntryId: 'entry1',
  refund: { entryId: 'entry1', amountPiasters: 1500, evidenceReference: null, recordedAt: '2026-12-20T10:00:00.000Z', answer: 'DISPUTED', answeredBy: 'CUSTOMER', answeredAt: '2026-12-20T11:00:00.000Z' }, riderFault: null };
const returnsCard = async (role, row = disputed) => {
  const session = service((path, { method }) => method === 'POST' ? { requestId: 'q1' } : [row], role);
  return { session, screen: await open('app/live-returns.tsx', { session, props: { audience: 'STAFF', regionId: 'r1' } }) };
};

test('staff with a money role can ask to cancel a refund the customer says never came', async () => {
  // The older API has no refundEntryId; the refund itself names the row.
  for (const row of [disputed, { ...disputed, refundEntryId: undefined }]) {
    const { session, screen } = await returnsCard('ADMIN', row);
    await screen.press('اطلب إلغاء القيد');
    await screen.press('إرسال طلب الإلغاء'); assert.equal(session.sent('').length, 0, 'a reason is needed');
    await screen.type('ليه قيد رجوع الفلوس ده غلط', 'the shop had not paid'); await screen.press('إرسال طلب الإلغاء');
    assert.deepEqual(session.sent('').map(c => [c.path, c.body]), [['live/ledger/entry1/reversal-requests', { reason: 'the shop had not paid' }]]);
    assert.match(screen.words(), /طلب الإلغاء اتسجل/); assert.equal(screen.button('اطلب إلغاء القيد'), undefined, 'asked once');
    screen.close();
  }
});

test('support cannot ask for it, and a refund nobody disputes has no such button', async () => {
  for (const [role, row] of [['SUPPORT', disputed], ['ADMIN', { ...disputed, refundState: 'AWAITING_CUSTOMER' }], ['ADMIN', { ...disputed, refundEntryId: null, refund: null }]]) {
    const { screen } = await returnsCard(role, row);
    assert.match(screen.words(), /Synthetic shop/); assert.equal(screen.button('اطلب إلغاء القيد'), undefined, `${role} ${row.refundState}`);
    screen.close();
  }
});

test('refresh on the returns pages reads the real returns again, and a card opens with its order', async () => {
  for (const [page, list] of [['app/recovery/page.tsx', 'live/regions/r1/returns'], ['app/merchant/returns/page.tsx', 'live/merchant/returns']]) {
    let rows = [];
    const session = service(path => { if (path === list) return rows; throw new ApiError(503, serviceOff); });
    const screen = await open(page, { session }); assert.match(screen.words(), /مفيش مرتجعات للطلبات الحقيقية/, page);
    rows = [disputed]; await screen.press('تحديث');
    assert.match(screen.words(), /طلب ORDER1/, page); assert.match(screen.words(), /Synthetic shop • السبب/, page);
    assert.equal(session.calls.filter(c => c.path === list).length, 2, page);
    assert.equal(screen.button('مستنية حد تاني'), undefined, 'the views of the demo returns go with the demo');
    screen.close();
  }
});
