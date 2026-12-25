import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beforeReversal, parseMoneyQueue, poundsToPiasters } from '../src/app/money-gaps.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { open, service } from './screen.mjs';

// The finance desk for money after delivery (owner decisions D4 and D19). The API enforces every rule; these checks only
// hide buttons that would be refused.
test('reads the money queue and refuses a malformed amount', () => {
  const q = parseMoneyQueue({ faultsToDecide: [{ id: 'f', feePiasters: 1100, riderName: 'Synthetic', state: 'REQUESTED', requestedById: 'a' }], feeRefundsToPay: [], refusalsToReimburse: [{ id: 'r', receiptPiasters: 15000 }], unconfirmedChargePayments: [] });
  assert.equal(q.faultsToDecide[0].feePiasters, 1100);
  assert.throws(() => parseMoneyQueue({ faultsToDecide: [{ feePiasters: -1 }], feeRefundsToPay: [], refusalsToReimburse: [], unconfirmedChargePayments: [] }));
  assert.throws(() => parseMoneyQueue({ faultsToDecide: [] }));
});

test('turns pounds into whole piasters, never a float', () => {
  assert.equal(poundsToPiasters('12.5'), 1250);
  assert.equal(poundsToPiasters('11'), 1100);
  assert.equal(poundsToPiasters('0.07'), 7);
  for (const bad of ['', '0', '-5', '1.234', 'abc', '1e3']) assert.equal(poundsToPiasters(bad), null, bad);
  // The same digits as every other pounds field of the portal: an Arabic keyboard types these.
  assert.equal(poundsToPiasters('١٢٫٥'), 1250);
  assert.equal(poundsToPiasters(' ۱۲٫۵۰ '), 1250);
  assert.equal(poundsToPiasters('١٢٫٣٤٥'), null);
});

// ---- /finance/live, the screen itself -----------------------------------------------------------------------------

const emptyGaps = { faultsToDecide: [], feeRefundsToPay: [], refusalsToReimburse: [], unconfirmedChargePayments: [] };
const row = (id, kind, change = {}) => ({ id, kind, amountPiasters: 2000, orderId: 'order1', reversalOfId: null, evidenceReference: null, recordedAt: '2026-12-20T10:00:00.000Z', acknowledgement: null, reversedBy: null, ...change });
/** A Rider's code as the database makes them. */
const rider = 'crider1'.padEnd(25, '0');
const statement = (position = {}, rows = []) => ({ riderId: rider, currency: 'EGP', period: 'WEEK', periodStart: '2026-12-18T22:00:00.000Z', periodEnd: '2026-12-25T22:00:00.000Z', rows, position,
  summary: { trips: 0, goodsCollectedPiasters: 0, feesCollectedPiasters: 0, cashCollectedPiasters: 0, goodsPaidToShopsPiasters: 0, goodsRefundedByShopsPiasters: 0, commissionAccruedPiasters: 0, commissionPaidPiasters: 0 } });
/** The finance desk over a small service: what waits, one Rider's statement, and `write` for everything recorded. */
async function desk({ queue = { reversals: [], unconfirmedCommissionPayments: [] }, gaps = emptyGaps, account = statement(), write = () => ({}), read } = {}) {
  const session = service((path, options) => options.method === 'POST' ? write(path, options) : read?.(path) ?? (path.includes('finance-queue') ? queue : path.includes('money-queue') ? gaps : account), 'FINANCE');
  const screen = await open('app/finance/live/page.tsx', { session });
  return { session, screen, show: async () => { await screen.type('كود المندوب', rider); await screen.press('اعرض الكشف'); } };
}

test('the finance desk opens with every waiting row, not only the ones of the panel under it', async () => {
  const { session, screen } = await desk({ gaps: { ...emptyGaps, faultsToDecide: [{ id: 'f1', feePiasters: 1100, riderName: 'Synthetic Rider', state: 'REQUESTED', requestedById: 'a', reason: 'late' }] },
    queue: { unconfirmedCommissionPayments: [{ id: 'p1', riderId: rider, amountPiasters: 500, evidenceReference: 'cash-box-7', actorId: 'a', recordedAt: '2026-12-20T10:00:00.000Z' }],
      reversals: [{ id: 'q1', reason: 'wrong amount', requestedById: 'a', createdAt: '2026-12-20T10:00:00.000Z', entry: { id: 'e1', kind: 'SHOP_CUSTOMER_REFUND', amountPiasters: 1000, riderId: 'rider1', orderId: 'order1' } }] } });
  assert.deepEqual(session.calls.map(c => c.path).sort(), ['live/regions/r1/finance-queue', 'live/regions/r1/money-queue']);
  assert.match(screen.words(), /cash-box-7/); assert.match(screen.words(), /Synthetic Rider/);
  // A refund to a customer reaches this queue only as a request to cancel it: its name, never the raw code.
  assert.match(screen.words(), /المحل رجّع فلوس بضاعة مرتجعة للعميل/); assert.doesNotMatch(screen.words(), /[A-Z]+_[A-Z]+_[A-Z]+/);
  screen.close();
});

test('finance finds a refund the customer says never came, and cancels its row', async () => {
  const queue = { reversals: [], unconfirmedCommissionPayments: [], disputedRefunds: [{ refundEntryId: 'e9', kind: 'SHOP_CUSTOMER_REFUND', amountPiasters: 1500, orderId: 'cxyzabc123456', liveReturnCaseId: 'case1', recordedAt: '2026-12-20T10:00:00.000Z' }] };
  const { session, screen } = await desk({ queue });
  assert.match(screen.words(), /فلوس العميل بيقول إنها مرجعتلوش/); assert.match(screen.words(), /المحل رجّع فلوس بضاعة مرتجعة للعميل • 15\.00 ج\.م • طلب 123456/, 'finance has to find out about this order');
  await screen.press('إلغاء القيد'); await screen.type('ليه قيد رجوع الفلوس ده غلط', 'the shop had not paid'); await screen.press('ألغي القيد');
  assert.deepEqual(session.sent('').map(c => [c.path, c.body]), [['live/ledger/e9/reversal-requests', { reason: 'the shop had not paid', approve: true }]]);
  screen.close();
});

test('a request to record a cancelled row again is not offered as another cancellation', async () => {
  const { session, screen } = await desk({ queue: { unconfirmedCommissionPayments: [], reversals: [{ id: 'q1', action: 'RECORD_AGAIN', reason: 'cancelled by mistake', requestedById: 'a', createdAt: '2026-12-20T10:00:00.000Z', entry: { id: 'e1', kind: 'RIDER_COMMISSION_ACCRUAL', amountPiasters: 1000, riderId: 'rider1', orderId: 'order1' } }] } });
  assert.match(screen.words(), /تسجيل قيد ملغي من جديد/); assert.equal(screen.button('موافق على الإلغاء'), undefined); assert.doesNotMatch(screen.words(), /مش هيتسجل تاني/);
  await screen.press('موافق على التسجيل من جديد');
  assert.deepEqual(session.sent('').map(c => [c.path, c.body]), [['live/reversal-requests/q1/decision', { approve: true }]]);
  screen.close();
});

test('one finance member decides, pays back and confirms, whoever asked or recorded', async () => {
  const me = 'staff1', gaps = { faultsToDecide: [{ id: 'f1', feePiasters: 1100, riderName: 'Synthetic Rider', state: 'REQUESTED', requestedById: me, reason: 'late' }], feeRefundsToPay: [],
    refusalsToReimburse: [{ id: 'x1', anythingOrderId: 'any1', receiptPiasters: 2500, note: 'refused', decidedById: me, customerName: 'Synthetic', customerPaused: false, reimbursement: null }],
    unconfirmedChargePayments: [{ id: 'p9', riderId: rider, amountPiasters: 300, evidenceReference: 'cash-box-9', actorId: me, recordedAt: '2026-12-20T10:00:00.000Z' }] };
  const { session, screen } = await desk({ gaps }); session.actor.id = me;
  for (const button of ['المندوب غلطان فعلًا', 'سجّل إن المنصة رجّعت فلوس المندوب', 'الفلوس وصلت فعلًا']) assert.ok(screen.button(button), button);
  await screen.press('الفلوس وصلت فعلًا'); assert.deepEqual(session.sent('p9/answer').map(c => c.body), [{ answer: 'CONFIRMED' }]);
  assert.doesNotMatch(screen.words(), /تاني غير|مينفعش/); screen.close();
});

test('a Rider who is out of pocket or paid too much commission has a statement with minus amounts', async () => {
  const { screen, show } = await desk({ account: statement({ net_cash_piasters: -2000, commission_outstanding_piasters: -1005, charges_outstanding_piasters: 0, goods_paid_to_shops_piasters: 2000 }) });
  await show();
  assert.match(screen.words(), /صافي الكاش مع المندوب \u2066-20\.00\u2069 ج\.م/);
  assert.match(screen.words(), /عمولة لسه مستحقة \u2066-10\.05\u2069 ج\.م/);
  assert.match(screen.words(), /دفعه للمحلات 20\.00 ج\.م/);
  screen.close();
});

for (const [kind, amount, receipt, button, path] of [
  ['commission', 'المبلغ بالجنيه', 'رقم الإيصال أو المرجع', 'سجّل الدفعة', `live/riders/${rider}/commission-payments`],
  ['fine', 'المبلغ بالجنيه', 'رقم الإيصال أو المرجع', 'سجّل دفعة الغرامة', `live/riders/${rider}/charge-payments`],
]) test(`a ${kind} payment pressed again after a lost answer is the same payment, and a saved one leaves the form`, async () => {
  let answer = () => { throw new ApiError(0, 'مفيش اتصال بالخدمة. حدّث البيانات قبل إعادة أي تعديل.'); };
  const { session, screen, show } = await desk({ account: statement({ net_cash_piasters: 0, commission_outstanding_piasters: 500, charges_outstanding_piasters: kind === 'fine' ? 1100 : 0 }), write: () => answer() });
  await show();
  // Both forms have the same labels; the fine's one is the last on the page.
  const labels = () => screen.all().filter(n => n.type === 'input' && (n.props.inputMode === 'decimal' || n.props.dir === undefined && n.props.type === undefined)).slice(kind === 'fine' ? -2 : 0);
  const fill = async (pounds, reference) => { const [first, second] = labels(); first.props.onChange({ target: { value: pounds } }); second.props.onChange({ target: { value: reference } }); await screen.settle(); };
  await fill('5', 'cash-box-7'); await screen.press(button);
  assert.match(screen.words(), /مش متأكدين إن الدفعة اتسجلت/); assert.equal(labels()[1].props.value, 'cash-box-7', 'what was typed stays until it is saved');
  answer = () => ({ entryId: 'e1' }); await screen.press(button);
  const sent = session.sent(path);
  assert.deepEqual(sent.map(c => c.body), [{ amountPiasters: 500, evidenceReference: 'cash-box-7' }, { amountPiasters: 500, evidenceReference: 'cash-box-7' }]);
  assert.equal(sent[0].key, sent[1].key, 'the retry carries the same key, so it cannot be recorded twice');
  assert.match(screen.words(), /الدفعة اتسجلت/); assert.doesNotMatch(screen.words(), /مش متأكدين/);
  assert.deepEqual(labels().map(n => n.props.value), ['', '']); assert.equal(screen.button(button).props.disabled, true);
  // Another part payment with the same receipt later is a new payment.
  await fill('5', 'cash-box-7'); await screen.press(button);
  assert.notEqual(session.sent(path)[2].key, sent[0].key);
  screen.close();
});

test('an amount that is not pounds and piasters says why it cannot be saved', async () => {
  const { session, screen, show } = await desk(); await show();
  await screen.type('رقم الإيصال أو المرجع', 'cash-box-7'); await screen.type('المبلغ بالجنيه', '12.345');
  assert.equal(screen.button('سجّل الدفعة').props.disabled, true); assert.match(screen.words(), /لحد رقمين قروش/);
  await screen.type('المبلغ بالجنيه', '١٢٫٣٤'); assert.doesNotMatch(screen.words(), /لحد رقمين قروش/);
  await screen.press('سجّل الدفعة'); assert.equal(session.sent('commission-payments')[0].body.amountPiasters, 1234);
  screen.close();
});

test('a cancelled row says so and offers no second cancellation', async () => {
  const { screen, show } = await desk({ account: statement({}, [row('e1', 'RIDER_COMMISSION_ACCRUAL', { reversedBy: { id: 'e2' } }), row('e2', 'REVERSAL', { reversalOfId: 'e1' })]) });
  await show();
  assert.match(screen.words(), /عمولة مستحقة قيد ملغي/); assert.equal(screen.button('إلغاء القيد'), undefined);
  screen.close();
});

test('cancelling a row of an order says it is not recorded again by itself after delivery', async () => {
  assert.match(beforeReversal('MERCHANT_GOODS_PAYMENT'), /سجّله من جديد/); assert.match(beforeReversal('RIDER_COMMISSION_ACCRUAL'), /سجّله من جديد/); assert.match(beforeReversal('RIDER_FAULT_CHARGE'), /الغرامة دي مش هتتسجل تاني/);
  // These have a form or a queue that records them again.
  for (const kind of ['RIDER_COMMISSION_PAYMENT', 'RIDER_CHARGE_PAYMENT', 'SHOP_CUSTOMER_REFUND', 'CUSTOMER_FEE_REFUND', 'ANYTHING_REFUSAL_REIMBURSEMENT']) assert.equal(beforeReversal(kind), null, kind);
  const { session, screen, show } = await desk({ account: statement({}, [row('e1', 'MERCHANT_GOODS_PAYMENT')]) }); await show();
  assert.doesNotMatch(screen.words(), /مش هيتسجل تاني/);
  await screen.press('إلغاء القيد'); assert.match(screen.words(), /لو الطلب خلص، القيد ده مش هيتسجل تاني لوحده/);
  await screen.type('ليه القيد ده غلط', 'wrong amount'); const form = screen.all().find(n => n.type === 'form'); form.props.onSubmit({ preventDefault() {} }); await screen.settle();
  assert.deepEqual(session.sent('reversal-requests')[0].body, { reason: 'wrong amount', approve: true });
  screen.close();
});

test('a row cancelled by mistake is recorded again in one step, only where the service allows it', async () => {
  const cancelled = (id, canRecordAgain) => row(id, 'MERCHANT_GOODS_PAYMENT', { reversedBy: { id: `${id}-r` }, canRecordAgain });
  const closed = await desk({ account: statement({}, [cancelled('e1', false)]) }); await closed.show();
  assert.equal(closed.screen.button('سجّله من جديد'), undefined); closed.screen.close();
  const { session, screen, show } = await desk({ account: statement({}, [cancelled('e1', true)]) }); await show();
  await screen.press('سجّله من جديد'); await screen.type('ليه القيد ده لازم يرجع', 'the shop was paid after all');
  const form = screen.all().find(n => n.type === 'form'); form.props.onSubmit({ preventDefault() {} }); await screen.settle();
  assert.deepEqual(session.sent('record-again').map(c => [c.path, c.body]), [['live/ledger/e1/record-again', { reason: 'the shop was paid after all', approve: true }]]);
  assert.ok(session.sent('record-again')[0].key, 'every write carries a key');
  screen.close();
});

test('a queue that could not be read is not an empty one', async () => {
  const { screen } = await desk({ read: path => { if (path.includes('finance-queue')) throw new ApiError(0, 'no connection'); if (path.includes('money-queue')) throw new ApiError(0, 'no connection'); } });
  assert.match(screen.words(), /no connection/); assert.doesNotMatch(screen.words(), /مفيش\./);
  screen.close();
});

test('the finance desk comes back after the service was closed for a moment', async () => {
  let closed = true, lost = false;
  const { screen } = await desk({ read: path => { if (lost) throw new ApiError(0, 'no connection'); if (closed && path.includes('finance-queue')) throw new ApiError(503, 'closed'); } });
  assert.match(screen.words(), /الطلبات الحقيقية مش مفتوحة في المنطقة دي/);
  lost = true; await screen.press('تحديث'); assert.match(screen.words(), /no connection/, 'a press that did not get through says so'); lost = false;
  closed = false; await screen.press('تحديث');
  assert.match(screen.words(), /مفيش فلوس مستنية تأكيد أو قرار/); assert.match(screen.words(), /كشف حساب مندوب/); assert.doesNotMatch(screen.words(), /مش مفتوحة في المنطقة دي/);
  screen.close();
});

test('the money desk is one calm line when nothing waits, and an empty list never shows its heading', async () => {
  const { screen } = await desk();
  assert.match(screen.words(), /مفيش فلوس مستنية تأكيد أو قرار/);
  for (const heading of ['دفعات عمولة مستنية تأكيد', 'طلبات إلغاء قيود', 'خطأ المندوب • مستني قرار', 'رسوم توصيل لازم ترجع للعميل']) assert.doesNotMatch(screen.words(), new RegExp(heading));
  screen.close();
});

test('one waiting row in the lower panel is enough to take the calm line away', async () => {
  const { screen } = await desk({ gaps: { ...emptyGaps, feeRefundsToPay: [{ id: 'f2', feePiasters: 1100, riderName: 'Synthetic Rider', reason: 'late' }] } });
  assert.doesNotMatch(screen.words(), /مفيش فلوس مستنية تأكيد أو قرار/); assert.match(screen.words(), /رسوم توصيل لازم ترجع للعميل/); assert.doesNotMatch(screen.words(), /خطأ المندوب • مستني قرار/);
  screen.close();
});

test('one press on «تحديث» reads both queues, so what came into the lower one shows and the calm line leaves', async () => {
  let gaps = emptyGaps; const { session, screen } = await desk({ read: path => path.includes('money-queue') ? gaps : undefined });
  assert.match(screen.words(), /مفيش فلوس مستنية تأكيد أو قرار/);
  gaps = { ...emptyGaps, faultsToDecide: [{ id: 'f1', feePiasters: 1100, riderName: 'Synthetic Rider', state: 'REQUESTED', requestedById: 'a', reason: 'late' }] };
  await screen.press('تحديث');
  assert.deepEqual(['finance-queue', 'money-queue'].map(path => session.sent(path, 'GET').length), [2, 2]);
  assert.match(screen.words(), /Synthetic Rider/); assert.doesNotMatch(screen.words(), /مفيش فلوس مستنية تأكيد أو قرار/);
  screen.close();
});

test('the period report and the accountant\'s file say how long a period can be, instead of asking for one that is refused', async () => {
  const { session, screen } = await desk({ read: path => path.includes('/report?') ? { from: '2026-09-24', to: '2026-12-24', totals: {}, days: [] } : undefined }), rule = /اختار من يوم لـ 92 يوم، والبداية قبل النهاية\./;
  const dates = () => screen.all().filter(node => node.props.type === 'date').slice(-2), choose = async (...period) => { dates().forEach((node, i) => node.props.onChange({ target: { value: period[i] } })); await screen.settle(); };
  const disabled = () => ['اعرض التقرير', 'نزّل ملف المحاسب (CSV)'].map(label => screen.button(label).props.disabled);
  assert.deepEqual(disabled(), [false, false]); assert.doesNotMatch(screen.words(), rule);
  for (const period of [['2026-09-01', '2026-12-24'], ['2026-12-24', '2026-12-01']]) {
    await choose(...period); assert.deepEqual(disabled(), [true, true], period.join()); assert.match(screen.words(), rule);
    assert.ok(dates().every(field => screen.all().some(node => node.props.id === field.props['aria-describedby'])), 'the date fields name the reason');
  }
  await choose('2026-09-24', '2026-12-24'); assert.deepEqual(disabled(), [false, false]); assert.doesNotMatch(screen.words(), rule);
  await screen.press('اعرض التقرير'); assert.deepEqual(session.sent('/report', 'GET').map(call => call.path), ['live/regions/r1/report?from=2026-09-24&to=2026-12-24']);
  screen.close();
});

test('the finance role writes the code of a Rider; a phone number is refused on the screen and never becomes part of an address', async () => {
  const { session, screen } = await desk();
  const refused = ['01012345678', '+20 101 234 5678', '٠١٠١٢٣٤٥٦٧٨', '010.1234.5678', '\u202a+20 101 234 5678\u202c', '\u200e01012345678', 'Synthetic Rider', 'synthetic', 'synthetic rider 01012345678', 'SyntheticRider01012345678', 'Tel 010 1234 5678', 'مندوب 01012345678', `${rider} 01012345678`];
  for (const typed of refused) { await screen.type('كود المندوب', typed); assert.match(screen.words(), /ده مش كود مندوب/, typed); await assert.rejects(screen.press('اعرض الكشف'), /disabled/); }
  assert.deepEqual(session.sent('/statement', 'GET'), []);
  await screen.type('كود المندوب', ` \u200e${rider}\u200f `); assert.doesNotMatch(screen.words(), /ده مش كود مندوب/); await screen.press('اعرض الكشف');
  assert.deepEqual(session.sent('/statement', 'GET').map(call => call.path), [`live/riders/${rider}/statement`]);
  screen.close();
});

test('an administrator chooses the Rider by name; a month and an older week go out as asked, this week as the default', async () => {
  const session = service(path => path.startsWith('admin/riders') ? [{ id: 'rider1', displayName: 'Synthetic Rider' }] : path.includes('finance-queue') ? { reversals: [], unconfirmedCommissionPayments: [{ id: 'p1', riderId: 'rider1', amountPiasters: 500, evidenceReference: 'box', actorId: 'a', recordedAt: '2026-12-20T10:00:00.000Z' }] } : path.includes('money-queue') ? emptyGaps : statement(), 'ADMIN');
  const screen = await open('app/finance/live/page.tsx', { session });
  assert.match(screen.words(), /مندوب Synthetic Rider •/, 'a waiting payment names its Rider');
  await screen.type('المندوب', 'rider1'); await screen.press('اعرض الكشف');
  await screen.type('أي يوم في الأسبوع', '2026-12-01'); await screen.press('اعرض الكشف');
  await screen.press('شهر'); await screen.type('الشهر', '2026-11'); await screen.press('اعرض الكشف');
  assert.deepEqual(session.calls.map(c => c.path).filter(path => path.includes('/statement')), ['live/riders/rider1/statement', 'live/riders/rider1/statement?weekOf=2026-12-01', 'live/riders/rider1/statement?monthOf=2026-11']);
  screen.close();
});
