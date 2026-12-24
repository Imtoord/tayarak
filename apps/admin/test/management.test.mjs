import assert from 'node:assert/strict';
import { it } from 'node:test';
import { calculateDeliveryQuote } from '../../api/src/domain/pricing.mjs';
import { accepted, attention, foundOrder, limitText, needsReview, orderStates, parseActivity, parseLogistics, parseOrders, parseOverview, parseProducts, parseRiders, parseVendors, policyFields, policyFrom, productChanges, riderChanges, riderStates, scaled, tariffExample, tariffFrom, unscaled, vehicleKinds, vendorCategories, newRider, preparationSeconds } from '../src/app/management.mjs';
import { ApiError } from '../src/app/web-session.mjs';

const product = { id: 'p1', name: 'عيش', pricePiasters: 1050, stockQuantity: 5, isAvailable: true, isApproved: true, version: 3, weightGrams: 500, volumeCm3: 1200, cargoClass: 'GENERAL' };
const form = { name: 'عيش', price: '10.50', stock: '5', weight: '0.5', volume: '1.2', cargoClass: 'GENERAL', isAvailable: true, isApproved: true };
const rider = { id: 'r1', userId: 'u1', regionId: 'g1', status: 'ACTIVE', vehicleType: 'CAR', operationVersion: 2, activeMasterOrderCount: 0, capacityWeightGrams: 1, capacityVolumeCm3: 1, cashLimitPiasters: 0, maxOrdersOverride: null, cargoClasses: [], settlementCycle: 'WEEKLY' };

it('turns typed decimals into exact integers without floating point', () => {
  for (const [input, scale, expected] of [['٠٫٢٩', 100, 29], ['1.1', 1000, 1100], ['20', 100, 2000], ['0', 1, 0], ['21474836.47', 100, 2147483647]]) assert.equal(scaled(input, scale, 'x'), expected);
  for (const [input, scale] of [['', 1], ['-1', 1], ['1.5', 1], ['1.001', 100], ['1,000', 100], ['1e3', 1], ['21474836.48', 100], [undefined, 1]]) assert.throws(() => scaled(input, scale, 'x'), ApiError, String(input));
  assert.throws(() => scaled('0', 1000, 'x', { min: 1 }), ApiError);
  assert.equal(unscaled(1050, 100), '10.5'); assert.equal(unscaled(null, 100), ''); assert.equal(unscaled(undefined, 1), '');
});
it('sends only changed product fields and never approves for a merchant', () => {
  assert.throws(() => productChanges(product, form, 'x', true), /مفيش تغيير/);
  assert.deepEqual(productChanges(product, { ...form, price: '11' }, 'x', false), { pricePiasters: 1100, expectedVersion: 3, reason: 'x' });
  const renamed = productChanges(product, { ...form, name: 'عيش بلدي', isApproved: true }, 'x', false); assert.equal('isApproved' in renamed, false); assert.equal(needsReview(renamed), true); assert.equal(needsReview({ pricePiasters: 1 }), false);
  assert.throws(() => productChanges(product, { ...form, price: '0' }, 'x', false), /السعر/, 'a product is never free');
  assert.equal(productChanges({ ...product, isApproved: false }, form, 'x', true).isApproved, true);
  const created = productChanges(null, form, 'x', false); assert.equal('expectedVersion' in created, false); assert.equal(created.weightGrams, 500);
});
it('puts a product on offer above its price, in Cairo time, and ends it cleanly', () => {
  assert.deepEqual(productChanges(product, { ...form, wasPrice: '12.75' }, 'x', false), { wasPricePiasters: 1275, expectedVersion: 3, reason: 'x' });
  const timed = productChanges(product, { ...form, wasPrice: '12', offerEndsAt: '2026-12-20T23:30' }, 'x', false);
  assert.deepEqual(timed, { wasPricePiasters: 1200, offerEndsAt: '2026-12-20T21:30:00.000Z', expectedVersion: 3, reason: 'x' });
  for (const wasPrice of ['10.50', '9', '0']) assert.throws(() => productChanges(product, { ...form, wasPrice }, 'x', false), ApiError, wasPrice);
  const onOffer = { ...product, wasPricePiasters: 1200, offerEndsAt: '2026-12-20T21:30:12.345Z' };
  assert.throws(() => productChanges(onOffer, { ...form, wasPrice: '12', offerEndsAt: '2026-12-20T23:30' }, 'x', false), /مفيش تغيير/, 'an unchanged end keeps its stored time');
  assert.deepEqual(productChanges(onOffer, { ...form, wasPrice: '', offerEndsAt: '2026-12-20T23:30' }, 'x', false), { wasPricePiasters: null, offerEndsAt: null, expectedVersion: 3, reason: 'x' }, 'no offer, no end');
  assert.throws(() => productChanges(onOffer, { ...form, price: '12', wasPrice: '12', offerEndsAt: '2026-12-20T23:30' }, 'x', false), ApiError, 'a price raised to the old price');
  const created = productChanges(null, form, 'x', false); assert.equal(created.wasPricePiasters, null); assert.equal(created.offerEndsAt, null);
  assert.deepEqual(parseProducts([onOffer])[0].wasPricePiasters, 1200);
  assert.throws(() => parseProducts([{ ...onOffer, offerEndsAt: 'soon' }]), ApiError);
  assert.throws(() => parseProducts([{ ...onOffer, wasPricePiasters: -1 }]), ApiError);
});
it('shows the same fee the server charges for 1, 4 and 30 vendors on every vehicle', () => {
  const tariff = tariffFrom({ base: '10', perKm: '3.25', extraPickup: '1.5', min: '14', commission: '12.5' }, 'x');
  for (const vehicleType of Object.keys(vehicleKinds)) for (const [vendors, km] of [[1, 0], [1, 2.1], [4, 6], [30, 12.4]]) {
    const server = calculateDeliveryQuote({ vehicleType, pickupStops: vendors, roadDistanceMeters: km * 1000, tariff: { ...tariff, vehicleType, version: 1 } });
    assert.deepEqual(tariffExample(tariff, vendors, km), { fee: server.deliveryFeePiasters, commission: server.platformCommissionPiasters, rider: server.riderEarningsPiasters });
  }
  assert.throws(() => tariffFrom({ base: '1', perKm: '1', extraPickup: '1', min: '1', commission: '100.01' }, 'x'), ApiError);
});
it('builds complete Rider and policy commands from the version that was read', () => {
  const values = { status: 'SUSPENDED', vehicleType: 'CAR', settlementCycle: 'MONTHLY', weight: '40', volume: '60', cash: '500', maxOrders: '' }, command = riderChanges(rider, values, 'سبب');
  assert.deepEqual(command, { userId: 'u1', regionId: 'g1', expectedVersion: 2, vehicleType: 'CAR', status: 'SUSPENDED', settlementCycle: 'MONTHLY', capacityWeightGrams: 40000, capacityVolumeCm3: 60000, cashLimitPiasters: 50000, maxOrdersOverride: null, cargoClasses: ['GENERAL'], reason: 'سبب' });
  assert.throws(() => riderChanges(rider, { ...values, maxOrders: '0' }, 'x'), ApiError);
  const typed = Object.fromEntries(policyFields.map(field => [field.name, String(field.min ?? 1)])); assert.equal(policyFrom(null, typed, 'x').expectedVersion, 0); assert.equal(policyFrom({ version: 7, cargoClasses: ['COLD'], incompatibleCargoPairs: [] }, typed, 'x').cargoClasses[0], 'COLD');
  assert.deepEqual([policyFrom(null, typed, 'x').searchStartMeters, policyFrom(null, { ...typed, searchMaxMeters: '15000' }, 'x').searchMaxMeters], [100, 15000]);
  for (const bad of [{ groupSize: '11' }, { quoteTtlSeconds: '301' }, { maxDeliverySeconds: '0' }, { maxDetourBps: '100.5' }, { searchStartMeters: '99' }, { searchStepSeconds: '601' }, { searchMaxMeters: '50001' }, { searchStepMeters: '1.5' }]) assert.throws(() => policyFrom(null, { ...typed, ...bad }, 'x'), ApiError, JSON.stringify(bad));
});
it('refuses malformed rows instead of showing guesses', () => {
  assert.equal(parseProducts([product]).length, 1); assert.equal(parseRiders([rider]).length, 1);
  assert.equal(parseVendors([{ id: 'v1', category: 'BAKERY', branches: [{ id: 'b1', regionId: 'g1', isActive: true, readyInSeconds: null }] }]).length, 1);
  assert.equal(preparationSeconds('١٥'), 900); assert.throws(() => preparationSeconds('')); assert.throws(() => preparationSeconds('1441'));
  assert.deepEqual(riderChanges(newRider('u1', 'g1'), { vehicleType: 'CAR', status: 'ACTIVE', settlementCycle: 'WEEKLY', weight: '20', volume: '30', cash: '500', maxOrders: '' }, 'first profile'), { userId: 'u1', regionId: 'g1', expectedVersion: 0, vehicleType: 'CAR', status: 'ACTIVE', settlementCycle: 'WEEKLY', capacityWeightGrams: 20000, capacityVolumeCm3: 30000, cashLimitPiasters: 50000, maxOrdersOverride: null, cargoClasses: ['GENERAL'], reason: 'first profile' });
  assert.equal(parseOrders({ items: [{ id: 'o1', status: 'DELIVERED', vendorOrderCount: 30, productsTotalPiasters: 5 }], pageInfo: { nextCursor: null } }).nextCursor, null);
  // The goods without a shop that refused its part; an older service only has the whole order's total.
  const goods = more => parseOrders({ items: [{ id: 'o1', status: 'DELIVERED', vendorOrderCount: 3, productsTotalPiasters: 96800, ...more }], pageInfo: {} }).items[0].goodsPiasters;
  assert.equal(goods({ goodsPiasters: 5000 }), 5000); assert.equal(goods({}), 96800); assert.throws(() => goods({ goodsPiasters: -1 }), ApiError);
  for (const bad of [() => parseProducts([{ ...product, pricePiasters: -1 }]), () => parseProducts([{ ...product, isApproved: 1 }]), () => parseRiders([{ ...rider, status: 'GONE' }]), () => parseRiders([{ ...rider, settlementCycle: 'DAILY' }]), () => parseVendors([{ id: 'v1', category: 'x', branches: [] }]), () => parseOrders({ items: [] }), () => parseLogistics({ policies: null, tariffs: [] }), () => accepted(null)]) assert.throws(bad, ApiError);
});
it('has Arabic wording for every value', () => { for (const map of [vehicleKinds, vendorCategories, riderStates, orderStates]) for (const value of Object.values(map)) assert.match(value.label ?? value, /[؀-ۿ]/); });
it('links every waiting count to a screen and refuses unknown or missing overview data', () => {
  const full = Object.fromEntries(['newToday', 'deliveredToday', 'activeOrders', 'ridersOnline', 'ridersActive', 'branchesClosed', ...attention.map(row => row.key)].map(key => [key, 0]));
  assert.equal(parseOverview(full), full); for (const key of Object.keys(full)) assert.throws(() => parseOverview({ ...full, [key]: undefined }), ApiError, key);
  const row = { id: 'a1', action: 'TARIFF_VERSION_CREATED', subject: 'CAR', reason: null, actorName: null, actorRole: null, createdAt: '2026-12-02T10:00:00.000Z' };
  assert.equal(parseActivity({ items: [row], nextBefore: null }).items[0].subject, 'عربية');
  for (const bad of [{ action: 'UNKNOWN' }, { createdAt: 'x' }, { subject: 1 }]) assert.throws(() => parseActivity({ items: [{ ...row, ...bad }] }), ApiError);
});

it('the overview lists every kind the bell counts, under the same words and on the same screen', async () => {
  const { readFileSync } = await import('node:fs'), { inboxLabels } = await import('../src/app/inbox.mjs');
  const api = readFileSync(new URL('../../api/src/management/inbox.ts', import.meta.url), 'utf8');
  const kinds = JSON.parse(api.match(/inboxKinds = (\[[^\]]+\])/)[1].replace(/'/g, '"')), pages = Object.fromEntries([...api.match(/inboxPages[^{]+\{([\s\S]+?)\};/)[1].matchAll(/(\w+): '([^']+)'/g)].map(m => [m[1], m[2]]));
  assert.deepEqual(kinds.map(kind => { const row = attention.find(a => a.key === kind); return [kind, row?.label, row?.href]; }), kinds.map(kind => [kind, inboxLabels[kind], pages[kind]]));
});
it('a search result names its kind, says its state in Arabic and opens the page of that kind', () => {
  const found = { id: 'o/1', code: 'ABC123', status: 'PICKING_UP', customerName: 'منى', createdAt: '2026-12-19T10:00:00.000Z', isSandbox: false };
  assert.deepEqual(['STORE', 'PARCEL', 'RIDE'].map(kind => foundOrder({ ...found, kind })).map(o => [o.kind, o.href]), [['طلب', '/orders?id=o%2F1'], ['طرد', '/parcels'], ['مشوار', '/rides']]);
  for (const status of Object.keys(orderStates)) assert.equal(foundOrder({ ...found, kind: 'STORE', status }).state, orderStates[status]);
  assert.deepEqual([foundOrder({ ...found, kind: 'NEW_KIND', status: 'NEW_STATUS' }).href, foundOrder({ ...found, status: 'NEW_STATUS' }).state.label], ['/orders?id=o%2F1', 'الحالة محتاجة تحديث']);
});

it('the quick product form: name, price and details; a size band instead of weight and volume (owner, 17 December 2026)', async () => {
  const { quickProduct } = await import('../src/app/management.mjs');
  const staff = quickProduct({ name: ' كشري وسط ', price: '30', description: ' رز ومكرونة ', section: '', size: 'SMALL' }, true);
  assert.deepEqual(staff, { name: 'كشري وسط', section: null, description: 'رز ومكرونة', pricePiasters: 3000, stockQuantity: 100, isAvailable: true, weightGrams: 1000, volumeCm3: 1500, cargoClass: 'GENERAL', reason: 'منتج جديد من لوحة التحكم', isApproved: true });
  const shop = quickProduct({ name: 'جركن زيت', price: '١٢٠٫٥', size: 'MEDIUM', stock: '7' }, false);
  assert.deepEqual([shop.pricePiasters, shop.stockQuantity, shop.weightGrams, 'isApproved' in shop], [12050, 7, 5000, false], 'Arabic digits; a shop cannot approve');
  assert.equal(quickProduct({ name: 'شكارة أسمنت', price: '90', size: 'LARGE' }, true).weightGrams, 15000);
  for (const bad of [{ name: 'ك', price: '5' }, { name: 'كشري', price: '' }, { name: 'كشري', price: '0' }, { name: 'كشري', price: '1.234' }]) assert.throws(() => quickProduct(bad, true), error => error.status === 400);
});

it('the activity log knows every action the service lists for it', async () => {
  const { readFileSync } = await import('node:fs');
  const api = readFileSync(new URL('../../api/src/management/overview.ts', import.meta.url), 'utf8');
  const listed = JSON.parse(api.match(/export const actions = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
  const row = { id: 'a1', subject: 'x', createdAt: '2026-12-19T10:00:00.000Z' };
  for (const action of listed) assert.doesNotThrow(() => parseActivity({ items: [{ ...row, action }], nextBefore: null }), action);
});

it('shows a saved limit in the unit people say, and never rounds it', () => {
  const field = name => policyFields.find(row => row.name === name), text = (name, stored) => { const { value, unit } = limitText(field(name), stored); return `${value} ${unit}`; };
  assert.equal(text('maxDetourSeconds', 1800), '30 دقيقة'); assert.equal(text('quoteTtlSeconds', 60), '1 دقيقة');
  assert.equal(text('quoteTtlSeconds', 45), '45 ثانية'); assert.equal(text('quoteTtlSeconds', 90), '90 ثانية', 'not a whole minute');
  assert.equal(text('searchMaxMeters', 15000), '15 كم'); assert.equal(text('searchMaxMeters', 1500), '1.5 كم');
  assert.equal(text('searchMaxMeters', 1250), '1250 متر'); assert.equal(text('searchStartMeters', 800), '800 متر');
  assert.equal(text('maxWeightGrams', 50000), '50 كجم'); assert.equal(text('maxCashPiasters', 500000), '5000 ج.م');
});
