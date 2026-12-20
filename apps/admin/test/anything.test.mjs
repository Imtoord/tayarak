import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { anythingStates, canAssign, canCancel, cancelWarning, eligibleRiders, eventLabels, itemsLine, parseAnything, parseAnythingList, toPay, anythingFigures } from '../src/app/anything.mjs';

const row = (extra = {}) => ({
  id: 'cmanything00000000000001', code: 'ABC123', status: 'OPEN', version: 1,
  items: [{ text: 'عيش بلدي', qty: 10, unavailable: false }, { text: 'لبن', qty: 2, unavailable: true }, { text: 'سكر', qty: 1 }],
  storeName: 'بقالة الحاج', storeLat: 30.05, storeLng: 31.33, notes: null, destinationText: 'البيت', vehicleType: 'MOTORCYCLE', routeMeters: 960,
  feePiasters: 1100, commissionPiasters: 220, maxGoodsPiasters: 20000, requestedGoodsPiasters: null, receiptPiasters: null, hasReceiptImage: false,
  customerName: 'سارة أحمد', rider: null, createdAt: '2026-12-10T10:00:00.000Z', cancelReason: null, cancelledBy: null, receiptAnswer: null, ...extra,
});

describe('Order anything for staff', () => {
  it('reads a request and keeps money in whole piasters', () => {
    const r = parseAnything(row({ rider: { id: 'r1', name: 'أحمد' }, events: [{ kind: 'CONFIRMED', actorRole: 'CUSTOMER', createdAt: 'x' }] }));
    assert.equal(r.storePinned, true); assert.equal(r.rider.name, 'أحمد'); assert.equal(r.items[1].unavailable, true); assert.equal(r.items[2].qty, 1);
    assert.equal(r.events[0].kind, 'CONFIRMED');
    assert.equal(r.receiptImageDeletedAt, null);
    assert.equal(parseAnything(row({ status: 'DELIVERED', hasReceiptImage: true, receiptImageDeletedAt: '2026-12-01T03:00:00.000Z' })).receiptImageDeletedAt, '2026-12-01T03:00:00.000Z', 'the photo was deleted after its keeping period');
    for (const broken of [null, row({ feePiasters: 1.5 }), row({ items: [] }), row({ version: 'x' }), row({ maxGoodsPiasters: -1 })]) assert.throws(() => parseAnything(broken), /استجابة غير صالحة/);
    assert.throws(() => parseAnythingList({}), /استجابة غير صالحة/);
    assert.equal(parseAnythingList([row(), row({ id: 'other' })]).length, 2);
  });

  it('says what the customer pays: the most before purchase, the exact amount after', () => {
    assert.deepEqual(toPay(parseAnything(row())), { exact: false, piasters: 21100 });
    assert.deepEqual(toPay(parseAnything(row({ status: 'PURCHASED', receiptPiasters: 18050 }))), { exact: true, piasters: 19150 });
  });

  it('sums up the list in one line', () => {
    assert.equal(itemsLine(parseAnything(row())), 'عيش بلدي × 10، و2 حاجات تانية');
    assert.equal(itemsLine(parseAnything(row({ items: [{ text: 'مياه', qty: 6 }, { text: 'عيش', qty: 1 }] }))), 'مياه × 6، وحاجة تانية');
    assert.equal(itemsLine(parseAnything(row({ items: [{ text: 'مياه', qty: 6 }] }))), 'مياه × 6');
  });

  it('allows admins to assign only an open request, and warns before stopping a bought one', () => {
    const open = parseAnything(row()), bought = parseAnything(row({ status: 'PURCHASED' })), done = parseAnything(row({ status: 'DELIVERED' }));
    assert.equal(canAssign(open, 'ADMIN'), true); assert.equal(canAssign(open, 'SUPPORT'), false); assert.equal(canAssign(bought, 'ADMIN'), false);
    assert.equal(canCancel(open), true); assert.equal(canCancel(bought), true); assert.equal(canCancel(done), false);
    assert.equal(cancelWarning(open), ''); assert.match(cancelWarning(bought), /D19/);
  });

  it('offers only active, online Riders with the same vehicle', () => {
    const riders = [{ id: 'a', status: 'ACTIVE', online: true, vehicleType: 'MOTORCYCLE' }, { id: 'b', status: 'ACTIVE', online: false, vehicleType: 'MOTORCYCLE' }, { id: 'c', status: 'ACTIVE', online: true, vehicleType: 'CAR' }, { id: 'd', status: 'SUSPENDED', online: true, vehicleType: 'MOTORCYCLE' }];
    assert.deepEqual(eligibleRiders(riders, parseAnything(row())).map(r => r.id), ['a']);
  });

  it('has a label for every status and history step the service writes', () => {
    for (const s of ['QUOTED', 'OPEN', 'ACCEPTED', 'PURCHASED', 'DELIVERED', 'CANCELLED', 'DISPUTED']) assert.ok(anythingStates[s]?.label, s);
    for (const k of ['QUOTED', 'CONFIRMED', 'ACCEPTED', 'ASSIGNED', 'RELEASED', 'BUDGET_REQUESTED', 'BUDGET_APPROVED', 'BUDGET_REFUSED', 'RECEIPT_PHOTO', 'PURCHASED', 'DELIVERED', 'CANCELLED', 'CANCELLATION_AFTER_PURCHASE_REQUESTED', 'REPORTED_RESTRICTED', 'RECEIPT_CONFIRMED', 'RECEIPT_DISPUTED']) assert.ok(eventLabels[k], k);
  });
});

it('the tiles count the requests by state and ignore states that need nobody', () => {
  const rows = ['OPEN', 'OPEN', 'ACCEPTED', 'PURCHASED', 'DISPUTED', 'DELIVERED', 'CANCELLED', 'QUOTED'].map(status => ({ status }));
  assert.deepEqual(anythingFigures(rows), { waiting: 2, buying: 1, onTheWay: 1, disputed: 1 });
  assert.deepEqual(anythingFigures([]), { waiting: 0, buying: 0, onTheWay: 0, disputed: 0 });
});
