import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balanceWords, besidePeriod, foundShops, mayReverse, monthTotals, parseCommission, parseOwnCommission, parseShopAccount, paymentFrom, percentFrom, percentText, refusedWords, rowState, waiverFrom } from '../src/app/commission.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { open, service } from './screen.mjs';

const at = '2026-12-25T10:00:00.000Z';
const shop = (extra = {}) => ({ branchId: 'b1', name: 'مخبز', label: 'الرئيسي', category: 'BAKERY', isActive: true, commissionBps: 0, version: 0, since: null, monthPiasters: 0, outstandingPiasters: 0, lastPaidAt: null, ...extra });
const page = (extra = {}) => ({ canSet: true, canPay: true, delivery: [{ vehicleType: 'CAR', commissionBps: 2000, version: 1, since: at }], rides: [], shops: [shop()], month: { from: at, to: at, shopDeliveryPiasters: 100, parcelsPiasters: 20, anythingPiasters: 3, ridesPiasters: 400, shopsPiasters: 5000 }, outstanding: { ridersPiasters: 9, shopsPiasters: 8 }, waiting: [], ...extra });
const row = (extra = {}) => ({ id: 'e1', kind: 'ACCRUAL', amountPiasters: 100, signedPiasters: 100, goodsPiasters: 1000, commissionBps: 1000, orderId: 'o1', evidenceReference: null, recordedAt: at, answer: null, reversed: false, reversalOpen: false, ...extra });
const account = (extra = {}) => ({ branchId: 'b1', name: 'مخبز', label: 'الرئيسي', commissionBps: 1000, version: 1, since: at, period: 'WEEK', periodStart: '2026-12-18T22:00:00.000Z', periodEnd: '2026-12-25T22:00:00.000Z', canPay: true, position: { outstandingPiasters: 150 }, openingPiasters: 50, closingPiasters: 150, goodsPiasters: 1000, rows: [row()], rates: [], ...extra });

test('reads the page and refuses an answer that is not whole', () => {
  assert.equal(parseCommission(page()).shops[0].commissionBps, 0);
  assert.equal(parseCommission(page({ shops: [shop({ outstandingPiasters: -30 })] })).shops[0].outstandingPiasters, -30);
  for (const extra of [{ shops: [shop({ commissionBps: 10_001 })] }, { shops: [shop({ outstandingPiasters: 1.5 })] }, { delivery: [{ vehicleType: 'PLANE', commissionBps: 0, version: 1, since: at }] }, { canPay: 'yes' }, { month: null }, { waiting: [{ id: 'w', kind: 'ACCRUAL' }] }]) assert.throws(() => parseCommission(page(extra)));
  assert.throws(() => parseOwnCommission([{ branchId: 'b1', name: 'x', label: 'y', commissionBps: -1, version: 0, since: null, outstandingPiasters: 0 }]));
});
test('shows a shop\'s account only when its rows lead from the first balance to the last', () => {
  assert.equal(parseShopAccount(account()).closingPiasters, 150);
  assert.throws(() => parseShopAccount(account({ closingPiasters: 151 })));
  assert.throws(() => parseShopAccount(account({ rows: [row({ kind: 'GIFT' })] })));
});
test('adds the month up: shop orders, parcels and «اطلب أي حاجة» are deliveries', () => assert.deepEqual(monthTotals(page().month), { delivery: 123, total: 5523 }));
test('writes a percentage and a balance as people say them', () => {
  assert.deepEqual([percentText(0), percentText(1000), percentText(1250), percentText(5)], ['0%', '10%', '12.5%', '0.05%']);
  assert.deepEqual([balanceWords(1), balanceWords(0), balanceWords(-1)], ['عليه', 'مفيش حاجة عليه', 'ليه عند طيارك']);
});
test('a typed percentage is exact, Arabic digits included, and between 0 and 100', () => {
  assert.deepEqual(percentFrom({ commission: '١٢.٥' }, 3, 'اتفاق'), { commissionBps: 1250, expectedVersion: 3, reason: 'اتفاق' });
  assert.equal(percentFrom({ commission: '0' }, 0, 'x').commissionBps, 0);
  for (const commission of ['101', '-1', '1.234', '', 'ten']) assert.throws(() => percentFrom({ commission }, 0, 'x'), commission);
});
test('a payment or a waiver is never more than the shop owes, and a payment has a receipt', () => {
  assert.deepEqual(paymentFrom({ amount: '1.50', reference: ' 77 ', note: '' }, 150), { amountPiasters: 150, evidenceReference: '77' });
  assert.equal(paymentFrom({ amount: '1', reference: '7', note: 'كاش' }, 150).note, 'كاش');
  for (const form of [{ amount: '1.51', reference: '7' }, { amount: '0', reference: '7' }, { amount: '1', reference: ' ' }]) assert.throws(() => paymentFrom(form, 150));
  assert.deepEqual(waiverFrom({ amount: '0.5' }, 150, 'غلط'), { amountPiasters: 50, reason: 'غلط' }); assert.throws(() => waiverFrom({ amount: '2' }, 150, 'x'));
});
test('says where a row stands and when it may be cancelled', () => {
  const pay = extra => row({ kind: 'PAYMENT', ...extra });
  assert.equal(rowState(row()), null); assert.equal(rowState(row({ kind: 'RETURN_CREDIT' })), null);
  assert.deepEqual([pay(), pay({ answer: 'CONFIRMED' }), pay({ answer: 'DISPUTED' }), pay({ answer: 'CONFIRMED', reversalOpen: true }), pay({ answer: 'CONFIRMED', reversed: true }), row({ kind: 'WAIVER' })].map(r => rowState(r).label), ['محسوب • مستني تأكيد', 'اتأكد', 'مترفض', 'مطلوب إلغاؤه', 'اتلغى', 'مستني تأكيد']);
  assert.deepEqual([pay({ answer: 'CONFIRMED' }), pay(), row(), pay({ answer: 'CONFIRMED', reversalOpen: true }), pay({ answer: 'CONFIRMED', reversed: true }), row({ kind: 'REVERSAL', answer: 'CONFIRMED' })].map(mayReverse), [true, false, false, false, false, false]);
});
test('finds a shop by its name, branch or kind', () => {
  const shops = [shop(), shop({ branchId: 'b2', name: 'صيدلية النور', category: 'PHARMACY' })];
  assert.deepEqual([foundShops(shops, ' النور ').length, foundShops(shops, 'مخبز').length, foundShops(shops, '').length, foundShops(shops, 'zz').length], [1, 1, 2, 0]);
});
test('steps to the week or month beside the shown one, over a year and a clock change', () => {
  assert.deepEqual([besidePeriod(account(), -1), besidePeriod(account(), 1)], ['?weekOf=2026-12-12', '?weekOf=2026-12-26']);
  const month = periodStart => ({ period: 'MONTH', periodStart });
  assert.deepEqual([besidePeriod(month('2026-11-30T22:00:00.000Z'), 1), besidePeriod(month('2026-12-31T22:00:00.000Z'), -1)], ['?monthOf=2027-01', '?monthOf=2026-12']);
  // Egypt's clock goes forward at the end of April and back at the end of October.
  assert.equal(besidePeriod({ period: 'WEEK', periodStart: '2026-04-24T21:00:00.000Z' }, -1), '?weekOf=2026-04-18');
  assert.equal(besidePeriod({ period: 'WEEK', periodStart: '2026-10-23T21:00:00.000Z' }, 1), '?weekOf=2026-10-31');
});

const waiting = (extra = {}) => ({ id: 'w1', kind: 'PAYMENT', reverses: null, amountPiasters: 5000, evidenceReference: '77', note: null, recordedAt: at, branchId: 'b1', shop: 'مخبز', label: 'الرئيسي', recordedBy: 'سارة', mine: false, ...extra });
/** The page with one shop that owes 1.50 and another at 0 %; every write is answered like the service does. */
const desk = (extra = {}, refuse) => service((path, { method }) => {
  if (method !== 'GET') { if (refuse) throw refuse; return { ok: true }; }
  if (path.includes('/statement')) return account();
  return page({ shops: [shop({ commissionBps: 1000, version: 2, since: at, outstandingPiasters: 150 }), shop({ branchId: 'b2', name: 'صيدلية النور', category: 'PHARMACY' })], ...extra });
});
const screen = session => open('app/commission/page.tsx', { session });
/** Fills a form that reads itself with FormData, which the small React of these tests has no real form for. */
const send = async (view, values) => {
  const form = view.all().find(node => node.type === 'form'), Real = globalThis.FormData;
  globalThis.FormData = class { *[Symbol.iterator]() { yield* Object.entries(values); } }; form.querySelectorAll = () => [];
  try { form.props.onSubmit({ preventDefault() {}, currentTarget: form }); } finally { globalThis.FormData = Real; }
  await view.settle();
};

test('the page shows every shop\'s own percentage, and a new one is sent for that shop alone', async () => {
  const session = desk(), view = await screen(session);
  assert.match(view.words(), /مخبز.*10%.*صيدلية النور.*0%/);
  await view.press('عمولة صيدلية النور الرئيسي'); await view.press('تغيير النسبة');
  await send(view, { commission: '7.5', reason: 'اتفاق مع المحل' });
  assert.deepEqual(session.sent('commission/shops', 'PUT').map(call => [call.path, call.body]), [['commission/shops/b2', { commissionBps: 750, expectedVersion: 0, reason: 'اتفاق مع المحل' }]]);
  assert.match(view.words(), /نسبة المحل اتغيّرت/);
  view.close();
});
test('a payment more than the shop owes is not sent; a right one is, and the account is read again', async () => {
  const session = desk(), view = await screen(session);
  await view.press('عمولة مخبز الرئيسي'); await view.press('المحل دفع');
  await send(view, { amount: '2', reference: '77', note: '' });
  assert.match(view.words(), /المبلغ أكتر من اللي على المحل/); assert.equal(session.sent('payments').length, 0);
  const read = session.calls.filter(call => call.path.includes('/statement')).length;
  await send(view, { amount: '1.5', reference: '77', note: '' });
  assert.deepEqual(session.sent('payments').map(call => call.body), [{ amountPiasters: 150, evidenceReference: '77' }]);
  assert.ok(session.calls.filter(call => call.path.includes('/statement')).length > read);
  view.close();
});
test('a shop that owes nothing takes no payment and no waiver', async () => {
  const view = await screen(desk()); await view.press('عمولة صيدلية النور الرئيسي');
  await assert.rejects(view.press('المحل دفع'), /disabled/); await assert.rejects(view.press('إعفاء من مبلغ'), /disabled/); view.close();
});
test('the percentage of a vehicle keeps the version it was read with; one without a price is priced first', async () => {
  const session = desk(), view = await screen(session); await view.press('التوصيل');
  assert.match(view.words(), /عربية.*20%/); assert.match(view.words(), /حط السعر الأول/);
  await view.press('تغيير النسبة'); await send(view, { commission: '15', reason: 'تجربة' });
  assert.deepEqual(session.sent('delivery', 'PUT').map(call => [call.path, call.body]), [['commission/regions/r1/delivery/CAR', { commissionBps: 1500, expectedVersion: 1, reason: 'تجربة' }]]); view.close();
});
test('a row that still waits is answered by anyone, also by whoever recorded it, and a refusal says why', async () => {
  const session = desk({ waiting: [waiting(), waiting({ id: 'w2', kind: 'WAIVER', mine: true, evidenceReference: null, note: 'مجاملة' })] }), view = await screen(session);
  await view.press('مستني تأكيد (2)');
  await view.press('موافق'); assert.deepEqual(session.sent('w2/answer').map(call => call.body), [{ answer: 'CONFIRMED' }], 'the row this person recorded');
  await view.press('الفلوس ماوصلتش'); await view.press('ارفض'); assert.equal(session.sent('w1/answer').length, 0, 'not without a reason');
  await view.type('إيه المشكلة؟', 'التحويل ما جاش'); await view.press('ارفض');
  assert.deepEqual(session.sent('w1/answer').map(call => [call.path, call.body]), [['commission/entries/w1/answer', { answer: 'DISPUTED', note: 'التحويل ما جاش' }]]); view.close();
});
test('nothing waits for a second person: there is no such tab, and a wrong payment is cancelled from the account', async () => {
  const paid = account({ openingPiasters: 250, rows: [row({ id: 'p1', kind: 'PAYMENT', answer: 'CONFIRMED', signedPiasters: -100, evidenceReference: 'r-1', goodsPiasters: null, commissionBps: null, orderId: null })] }), session = service((path, { method }) => method !== 'GET' ? { ok: true } : path.includes('/statement') ? paid : page({ shops: [shop({ commissionBps: 1000, version: 2, since: at, outstandingPiasters: 150 })] })), view = await screen(session);
  assert.doesNotMatch(view.words(), /مستني تأكيد|موظف تاني/);
  await view.press('عمولة مخبز الرئيسي'); await view.press('إلغاء القيد'); await view.type('ليه القيد ده غلط؟', 'محل تاني'); await view.press('ألغي القيد');
  assert.deepEqual(session.sent('reversal').map(call => [call.path, call.body]), [['commission/entries/p1/reversal', { reason: 'محل تاني' }]]); assert.match(view.words(), /القيد اتلغى\./); view.close();
});
test('an accountant sees the percentages and changes none', async () => {
  const view = await screen(desk({ canSet: false })); await view.press('عمولة مخبز الرئيسي');
  assert.equal(view.button('تغيير النسبة'), undefined); assert.ok(view.button('المحل دفع'));
  await view.press('التوصيل'); assert.equal(view.button('تغيير النسبة'), undefined); view.close();
});
test('the shop reads its own percentage and what it owes, and has no button that changes it', async () => {
  const own = { branchId: 'b1', name: 'مخبز', label: 'الرئيسي', commissionBps: 1000, version: 1, since: at, outstandingPiasters: 150 };
  const view = await open('app/own-commission.tsx', { session: service(path => path === 'commission/own' ? [own] : account({ canPay: false }), 'MERCHANT') });
  assert.match(view.words(), /نسبتك 10%.*عليك لطيارك/); assert.match(view.words(), /عمولة طلب/);
  assert.deepEqual(view.all().filter(node => node.type === 'button').map(node => node.children.join('')).sort(), ['اللي بعده', 'اللي قبله', 'بالأسبوع', 'بالشهر'].sort()); view.close();
  const free = service(path => path === 'commission/own' ? [{ ...own, commissionBps: 0, version: 0, since: null, outstandingPiasters: 0 }] : assert.fail(path), 'MERCHANT'), quiet = await open('app/own-commission.tsx', { session: free });
  assert.match(quiet.words(), /0%.*مفيش حاجة عليك/); quiet.close();
});

test('a month whose returns are more than its commission opens like any other', async () => {
  const month = { ...page().month, shopDeliveryPiasters: 0, parcelsPiasters: 0, anythingPiasters: 0, ridesPiasters: 0, shopsPiasters: -1000 };
  const view = await screen(desk({ month, shops: [shop({ monthPiasters: -1000, outstandingPiasters: -1000 })], outstanding: { ridersPiasters: -5, shopsPiasters: 0 } }));
  assert.match(view.words(), /-10\.00/); assert.match(view.words(), /ليه عند طيارك/); view.close();
});
test('a refused payment keeps the form with what was typed, and the page is read again', async () => {
  const session = desk({}, new ApiError(409, 'الدفعة دي متسجلة قبل كده')), view = await screen(session);
  await view.press('عمولة مخبز الرئيسي'); await view.press('المحل دفع');
  await send(view, { amount: '1', reference: '77', note: '' });
  assert.match(view.words(), /متسجلة قبل كده/); assert.ok(view.button('سجّل الدفعة'), 'the form stays');
  assert.equal(session.sent('commission/regions', 'GET').length, 2); view.close();
});
test('the round button reads an open shop\'s account too', async () => {
  const session = desk(), view = await screen(session), reads = () => session.sent('/statement', 'GET').length;
  await view.press('عمولة مخبز الرئيسي'); const before = reads(); await view.press('تحديث'); assert.equal(reads(), before + 1); view.close();
});
test('a period whose answer never came is asked for again by the same button, and so is a first one', async () => {
  let down = false; const session = service(path => { if (down) throw new ApiError(0, 'مفيش اتصال'); return path.includes('/statement') ? account() : assert.fail(path); });
  const view = await open('app/shop-account.tsx', { session, props: { branchId: 'b1' } });
  down = true; await view.press('اللي قبله'); await view.press('اللي قبله');
  assert.equal(session.sent('weekOf=2026-12-12', 'GET').length, 2); view.close();
  const first = await open('app/shop-account.tsx', { session, props: { branchId: 'b1' } });
  down = false; await first.press('حاول تاني'); assert.match(first.words(), /عمولة طلب/); first.close();
});
test('a refusal says what it leaves on the shop', () => {
  assert.match(refusedWords.PAYMENT, /رجع على المحل/); assert.match(refusedWords.WAIVER, /لسه على المحل/); assert.match(refusedWords.REVERSAL, /لسه محسوب/);
});
