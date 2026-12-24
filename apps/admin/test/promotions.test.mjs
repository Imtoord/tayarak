import assert from 'node:assert/strict';
import { it } from 'node:test';
import { cairoInstant, cairoLocal, consequence, describeRule, parseMerchantPromotions, parsePromotions, promotionActions, promotionForm, promotionFrom, promotionReasons } from '../src/app/promotions.mjs';
import { ApiError } from '../src/app/web-session.mjs';

const usage = { redemptions: 2, sandboxRedemptions: 2, released: 1, goodsDiscountPiasters: 600, deliveryDiscountPiasters: 0 };
const row = { id: 'p1', regionId: 'r1', code: 'SAVE-10', branchId: null, branchLabel: null, vendorName: null, kind: 'PERCENT_GOODS', amountPiasters: null, percentBps: 1250, maxDiscountPiasters: 1000, minGoodsPiasters: 5000,
  startsAt: '2026-12-01T08:00:00.000Z', endsAt: '2099-12-31T08:00:00.000Z', perCustomerLimit: 1, totalLimit: 100, funding: 'PLATFORM', budgetPiasters: 10000, status: 'DRAFT', version: 2, redeemedCount: 2, spentPiasters: 600,
  remainingBudgetPiasters: 9400, remainingUses: 98, merchantAnswer: null, merchantAnsweredAt: null, activatedAt: null, createdByMe: false, editedByMe: false, usage };
const form = { code: ' save-10 ', kind: 'PERCENT_GOODS', funding: 'PLATFORM', branchId: '', percent: '12.5', cap: '10', minGoods: '50', startsAt: '2026-12-10T09:00', endsAt: '2026-12-20T23:30', perCustomer: '1', total: '100', budget: '' };

it('turns Cairo wall-clock time into the exact instant, with and without summer time', () => {
  assert.equal(cairoInstant('2026-12-10T09:00'), '2026-12-10T07:00:00.000Z', 'winter: UTC+2');
  assert.equal(cairoInstant('2026-07-10T09:00'), '2026-07-10T06:00:00.000Z', 'summer: UTC+3');
  assert.equal(cairoLocal('2026-12-10T07:00:00.000Z'), '2026-12-10T09:00');
  assert.throws(() => cairoInstant('10/12/2026'), ApiError);
});

it('builds the exact API body from the form, in piasters and basis points', () => {
  assert.deepEqual(promotionFrom(form, 'Ramadan'), { code: 'SAVE-10', kind: 'PERCENT_GOODS', funding: 'PLATFORM', branchId: null, amountPiasters: null, percentBps: 1250, maxDiscountPiasters: 1000, minGoodsPiasters: 5000,
    startsAt: '2026-12-10T07:00:00.000Z', endsAt: '2026-12-20T21:30:00.000Z', perCustomerLimit: 1, totalLimit: 100, budgetPiasters: null, reason: 'Ramadan' });
  const fee = promotionFrom({ ...form, kind: 'DELIVERY_FEE', amountMode: 'AMOUNT', amount: '٥', cap: '' }, 'x');
  assert.deepEqual([fee.amountPiasters, fee.percentBps, fee.maxDiscountPiasters], [500, null, null]);
  const feePercent = promotionFrom({ ...form, kind: 'DELIVERY_FEE', amountMode: 'PERCENT', cap: '' }, 'x');
  assert.deepEqual([feePercent.amountPiasters, feePercent.percentBps, feePercent.maxDiscountPiasters], [null, 1250, null], 'the cap is optional for the fee');
  for (const [change, label] of [[{ code: 'x' }, 'code'], [{ cap: '' }, 'percent needs its cap'], [{ percent: '100.01' }, 'above 100%'], [{ endsAt: '2026-12-01T09:00' }, 'ends first'],
    [{ perCustomer: '5', total: '2' }, 'customer above total'], [{ funding: 'MERCHANT' }, 'shop without a branch'], [{ total: '0' }, 'zero total'], [{ kind: 'BOGUS' }, 'kind']])
    assert.throws(() => promotionFrom({ ...form, ...change }, 'x'), ApiError, label);
  assert.equal(promotionFrom(promotionForm({ ...row, minGoodsPiasters: 5000 }), 'again').percentBps, 1250, 'an edit form round-trips');
});

it('describes the rule and its consequences in Egyptian Arabic', () => {
  assert.equal(describeRule(row), '12.5% من المنتجات، بحد أقصى 10.00 ج.م • لطلب منتجاته 50.00 ج.م أو أكتر');
  assert.match(describeRule({ ...row, kind: 'DELIVERY_FEE', percentBps: null, maxDiscountPiasters: null, amountPiasters: 500, minGoodsPiasters: 0 }), /^5\.00 ج\.م من رسوم التوصيل • عمره ما يزيد عن رسوم التوصيل$/);
  assert.match(consequence('activate', row), /طيارك هي اللي هتتحمل الخصم/); assert.match(consequence('activate', row), /الطلبات الحقيقية مش هتستخدمه لحد قرار الحسابات/);
  assert.match(consequence('activate', { ...row, funding: 'MERCHANT', branchLabel: 'فرع الدقي' }), /فرع الدقي/);
  assert.match(consequence('end', row), /نهائيًا/); assert.match(consequence('pause', row), /زميل تاني/);
  assert.equal(promotionReasons.OTHER_REGION, promotionReasons.NOT_FOUND, 'another region reads exactly like an unknown code');
});

it('shows activation only to a second staff member, and only once the shop accepted', () => {
  assert.deepEqual(promotionActions(row, true), { edit: true, activate: true, blocked: null, pause: false, end: true });
  assert.equal(promotionActions({ ...row, createdByMe: true }, true).activate, false);
  assert.match(promotionActions({ ...row, editedByMe: true }, true).blocked, /زميل تاني/);
  assert.match(promotionActions({ ...row, funding: 'MERCHANT', branchId: 'b1' }, true).blocked, /موافقة المحل/);
  assert.equal(promotionActions({ ...row, funding: 'MERCHANT', branchId: 'b1', merchantAnswer: 'ACCEPTED' }, true).activate, true);
  assert.deepEqual(promotionActions({ ...row, status: 'ACTIVE' }, true), { edit: false, activate: false, blocked: null, pause: true, end: true });
  assert.equal(promotionActions({ ...row, status: 'ENDED' }, true).end, false);
  assert.deepEqual(promotionActions(row, false), { edit: false, activate: false, blocked: null, pause: false, end: false }, 'finance only reads');
});

it('refuses malformed answers instead of showing them', () => {
  const page = { items: [row], totals: { PLATFORM: { redemptions: 2, goodsDiscountPiasters: 600, deliveryDiscountPiasters: 0 }, MERCHANT: { redemptions: 0, goodsDiscountPiasters: 0, deliveryDiscountPiasters: 0 } }, realOrdersEnabled: false };
  assert.equal(parsePromotions(page).items[0].code, 'SAVE-10');
  for (const broken of [{ ...page, items: [{ ...row, code: 'lower' }] }, { ...page, items: [{ ...row, kind: 'FREE' }] }, { ...page, items: [{ ...row, usage: { ...usage, redemptions: -1 } }] }, { ...page, totals: {} }, { ...page, realOrdersEnabled: 'no' }])
    assert.throws(() => parsePromotions(broken), ApiError);
  assert.throws(() => parseMerchantPromotions({ items: [row] }), ApiError, 'a shop list holds only shop-funded promotions');
  assert.equal(parseMerchantPromotions({ items: [{ ...row, funding: 'MERCHANT', branchId: 'b1' }] }).length, 1);
});
