import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// F11.2c: sizes and add-ons (docs/production/VARIANTS.md). The shop edits the groups; the customer chooses; the server
// alone prices a line, keeps one cart line per choice, and snapshots the chosen options on the order line for good.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '10000000', LIVE_COD_MAX_OPEN_ORDERS: '20', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
let L, saved = {}, pizza, plain, branch, shop;

const menu = [
  { kind: 'SIZE', name: 'الحجم', options: [{ name: 'صغير', pricePiasters: 8000 }, { name: 'وسط', pricePiasters: 11000 }, { name: 'كبير', pricePiasters: 14000 }] },
  { kind: 'ADDONS', name: 'إضافات', minChoices: 0, maxChoices: 2, options: [{ name: 'جبنة زيادة', pricePiasters: 1500 }, { name: 'زيتون', pricePiasters: 700 }, { name: 'سجق', pricePiasters: 2500, isAvailable: false }] },
];
const ids = (product, ...wanted) => wanted.map(name => product.optionGroups.flatMap(g => g.options).find(o => o.name === name).id);

describe('Product sizes and add-ons', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    branch = L.branches[0]; shop = L.merchantOf(branch.id);
    const make = (name, pricePiasters, stockQuantity = 100) => L.db.product.create({ data: { branchId: branch.id, name, pricePiasters, stockQuantity, isApproved: true, weightGrams: 500, volumeCm3: 500, cargoClass: 'GENERAL' } });
    pizza = await make('بيتزا مارجريتا', 9000, 6);
    plain = await make('مية معدنية', 500);
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const version = async id => (await L.db.product.findUniqueOrThrow({ where: { id } })).version;
  const put = async (actor, id, groups, extra = {}) => L.api(actor, `/products/${id}/options`, 'PUT', { groups, expectedVersion: await version(id), reason: 'Synthetic menu', ...extra });
  const shown = async id => (await L.ok(await L.user('CUSTOMER'), `/branches/${branch.id}/products`)).find(p => p.id === id);

  it('lets the shop build the groups, checks every rule, and sends a merchant wording change back to review', async () => {
    const bad = [
      [[menu[0], { ...menu[0], name: 'حجم تاني' }], /one size group/],
      [[{ kind: 'SIZE', name: 'الحجم', options: [{ name: 'واحد', pricePiasters: 100 }] }], /at least two sizes/],
      [[{ kind: 'ADDONS', name: 'إضافات', minChoices: 3, maxChoices: 1, options: menu[1].options }], /Invalid limits/],
      [[{ kind: 'ADDONS', name: 'إضافات', maxChoices: 5, options: menu[1].options }], /Invalid limits/],
      [[{ kind: 'ADDONS', name: 'إضافات', options: [{ name: 'زيتون', pricePiasters: 1 }, { name: ' زيتون ', pricePiasters: 2 }] }], /same name/],
      [[{ kind: 'ADDONS', name: 'إضافات', options: [{ name: 'غالي', pricePiasters: 10_000_001 }] }], /pricePiasters/],
      [[{ kind: 'SIZE', name: 'الحجم', options: [{ name: 'صغير', pricePiasters: 0 }, { name: 'كبير', pricePiasters: 9000 }] }], /pricePiasters/],
      [[{ kind: 'COLOR', name: 'لون', options: [{ name: 'أحمر', pricePiasters: 0 }] }], /kind/],
    ];
    for (const [groups, problem] of bad) { const r = await put(shop, pizza.id, groups); assert.equal(r.status, 400, JSON.stringify(groups)); assert.match(r.body.message, problem); }
    assert.equal((await L.api(shop, `/products/${pizza.id}/options`, 'PUT', { groups: menu, expectedVersion: 999, reason: 'x' })).status, 409, 'stale version');
    assert.equal((await put(L.merchantOf(L.branches[1].id), pizza.id, menu)).status, 404, 'another shop');
    assert.equal((await put(await L.user('CUSTOMER'), pizza.id, menu)).status, 403, 'a customer');

    const key = 'options-first-save';
    const body = { groups: menu, expectedVersion: await version(pizza.id), reason: 'Synthetic menu' };
    const saved = await L.ok(shop, `/products/${pizza.id}/options`, 'PUT', body, key);
    assert.deepEqual(await L.ok(shop, `/products/${pizza.id}/options`, 'PUT', body, key), saved, 'a double tap replays');
    assert.deepEqual(saved.optionGroups.map(g => [g.kind, g.name, g.minChoices, g.maxChoices, g.options.map(o => [o.name, o.pricePiasters, o.isAvailable])]), [
      ['SIZE', 'الحجم', 1, 1, [['صغير', 8000, true], ['وسط', 11000, true], ['كبير', 14000, true]]],
      ['ADDONS', 'إضافات', 0, 2, [['جبنة زيادة', 1500, true], ['زيتون', 700, true], ['سجق', 2500, false]]],
    ]);
    assert.equal(saved.isApproved, false, 'new wording from a merchant waits for review');
    assert.equal(await L.db.auditLog.count({ where: { entityId: pizza.id, action: 'PRODUCT_OPTIONS_UPDATED' } }), 1);
    await L.ok(L.admin, `/products/${pizza.id}`, 'PATCH', { isApproved: true, expectedVersion: saved.version, reason: 'Synthetic review' });

    // Reorder and reprice: the same ids, new positions and prices, and the approval stays.
    const read = await L.ok(shop, `/products/${pizza.id}/options`);
    const [size, extras] = read.groups;
    const reordered = [{ ...extras, options: [...extras.options].reverse().map(({ position, ...o }) => o) }, { ...size, options: size.options.map(({ position, ...o }) => ({ ...o, pricePiasters: o.pricePiasters })) }].map(({ position, ...g }) => g);
    const moved = await L.ok(shop, `/products/${pizza.id}/options`, 'PUT', { groups: reordered, expectedVersion: read.version, reason: 'Synthetic order' });
    assert.equal(moved.isApproved, true, 'order and prices keep the approval');
    assert.deepEqual(moved.optionGroups.map(g => g.id), [extras.id, size.id]);
    assert.deepEqual(moved.optionGroups[0].options.map(o => o.name), ['سجق', 'زيتون', 'جبنة زيادة']);
    const foreign = await L.api(shop, `/products/${plain.id}/options`, 'PUT', { groups: [{ ...reordered[0], id: undefined }], expectedVersion: await version(plain.id), reason: 'x' });
    assert.equal(foreign.status, 400, 'option ids of another product');
    // Back to the menu order for the next tests.
    await L.ok(shop, `/products/${pizza.id}/options`, 'PUT', { groups: [reordered[1], reordered[0]], expectedVersion: moved.version, reason: 'Synthetic order' });

    const customerView = await shown(pizza.id);
    assert.deepEqual(customerView.optionGroups.map(g => g.kind), ['SIZE', 'ADDONS']);
    assert.deepEqual((await shown(plain.id)).optionGroups, [], 'a product without choices is unchanged');
    pizza = { ...pizza, optionGroups: customerView.optionGroups };
  });

  it('prices a line on the server, keeps one line per choice, and checks every choice', async () => {
    const customer = await L.user('CUSTOMER');
    let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    const set = (body, key) => L.api(customer, `/cart/items/${pizza.id}`, 'PUT', { expectedVersion: cart.version, ...body }, key);
    assert.match((await set({ qty: 1 })).body.message, /Choose a size/);
    assert.match((await set({ qty: 1, optionIds: ids(pizza, 'صغير', 'وسط') })).body.message, /at most 1/);
    assert.match((await set({ qty: 1, optionIds: ids(pizza, 'كبير', 'سجق') })).body.message, /unavailable/);
    assert.match((await set({ qty: 1, optionIds: [...ids(pizza, 'كبير'), plain.id] })).body.message, /does not belong/);
    assert.equal((await set({ qty: 1, optionIds: ids(pizza, 'كبير'), unitPricePiasters: 1 })).status, 400, 'a client price is refused');
    assert.equal((await set({ qty: 1, optionIds: [...ids(pizza, 'كبير'), ...ids(pizza, 'كبير')] })).status, 400, 'twice the same option');
    assert.equal((await L.api(customer, `/cart/items/${plain.id}`, 'PUT', { qty: 1, expectedVersion: cart.version, optionIds: ids(pizza, 'كبير') })).status, 409, 'a plain product has nothing to choose');

    const key = 'cart-large-cheese';
    const first = await set({ qty: 2, optionIds: ids(pizza, 'جبنة زيادة', 'كبير') }, key);
    assert.equal(first.status, 200);
    assert.deepEqual((await set({ qty: 2, optionIds: ids(pizza, 'جبنة زيادة', 'كبير') }, key)).body, first.body, 'replayed');
    cart = first.body;
    const large = cart.items[0];
    assert.equal(large.observedUnitPricePiasters, 14000 + 1500, 'the size replaces the price, the add-on adds its own');
    assert.deepEqual(large.options.map(o => [o.kind, o.name, o.pricePiasters]), [['SIZE', 'كبير', 14000], ['ADDONS', 'جبنة زيادة', 1500]]);
    // The same choices in another order are the same line; other choices are another line.
    cart = (await set({ qty: 3, optionIds: ids(pizza, 'كبير', 'جبنة زيادة') })).body;
    assert.equal(cart.items.length, 1); assert.equal(cart.items[0].qty, 3);
    cart = (await set({ qty: 1, optionIds: ids(pizza, 'صغير', 'زيتون', 'جبنة زيادة') })).body;
    assert.equal(cart.items.length, 2);
    assert.equal(cart.items.find(i => i.qty === 1).observedUnitPricePiasters, 8000 + 700 + 1500);
    assert.equal(cart.productsTotalPiasters, 3 * 15500 + 10200);
    // Stock (6) belongs to the product: 3 + 1 held, so 3 more on a third line is refused.
    assert.match((await set({ qty: 3, optionIds: ids(pizza, 'وسط') })).body.message, /insufficient stock/);
    cart = (await L.ok(customer, `/cart/items/${plain.id}`, 'PUT', { qty: 2, expectedVersion: cart.version }));
    const water = cart.items.find(i => i.productId === plain.id);
    assert.deepEqual([water.optionIds, water.options, water.observedUnitPricePiasters], [[], [], 500], 'an old product works as before');
    // Zero removes only that line.
    cart = (await set({ qty: 0, optionIds: ids(pizza, 'صغير', 'زيتون', 'جبنة زيادة') })).body;
    assert.deepEqual(cart.items.map(i => i.qty).sort(), [2, 3]);
  });

  async function place(lines) {
    const customer = await L.user('CUSTOMER');
    let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const [product, qty, optionIds] of lines) cart = await L.ok(customer, `/cart/items/${product.id}`, 'PUT', { qty, expectedVersion: cart.version, ...(optionIds ? { optionIds } : {}) });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    return { customer, cart, quote, create: () => L.api(customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: quote.id }) };
  }

  it('snapshots the chosen options on the order line, takes stock once per unit, and never lets the snapshot change', async () => {
    await L.db.product.update({ where: { id: pizza.id }, data: { stockQuantity: 10 } });
    const p = await place([[pizza, 2, ids(pizza, 'وسط', 'زيتون')], [pizza, 1, ids(pizza, 'صغير')], [plain, 1]]);
    assert.equal(p.quote.productsPiasters ?? p.quote.productsTotalPiasters, 2 * 11700 + 8000 + 500, 'the quote prices the choices');
    const order = (await p.create()).body;
    assert.equal(order.productsTotalPiasters, 2 * 11700 + 8000 + 500);
    const items = order.vendorOrders[0].items;
    const medium = items.find(i => i.qty === 2);
    assert.equal(medium.unitPricePiasters, 11700); assert.equal(medium.totalPiasters, 23400);
    assert.deepEqual(medium.optionsSnapshot.map(o => [o.group, o.kind, o.name, o.pricePiasters]), [['الحجم', 'SIZE', 'وسط', 11000], ['إضافات', 'ADDONS', 'زيتون', 700]]);
    assert.deepEqual(items.find(i => i.productId === plain.id).optionsSnapshot, []);
    assert.equal((await L.db.product.findUniqueOrThrow({ where: { id: pizza.id } })).stockQuantity, 10 - 3, 'both lines took stock');
    const row = await L.db.orderItem.findUniqueOrThrow({ where: { id: medium.id } });
    await assert.rejects(L.db.orderItem.update({ where: { id: row.id }, data: { optionsSnapshot: [] } }), /immutable/);
    await assert.rejects(L.db.$executeRawUnsafe(`UPDATE "OrderItem" SET "optionsSnapshot" = '{}'::jsonb WHERE id = $1`, row.id), /immutable|options_snapshot/);

    // The shop's order screen shows the choices.
    const vendorOrderId = order.vendorOrders[0].id;
    const seen = await L.ok(shop, `/vendor-orders/${vendorOrderId}`);
    assert.ok(seen.items.some(i => i.optionsSnapshot.some(o => o.name === 'زيتون')));
    // A later price change of an option never touches the order.
    const read = await L.ok(shop, `/products/${pizza.id}/options`);
    const groups = read.groups.map(({ position, ...g }) => ({ ...g, options: g.options.map(({ position, ...o }) => ({ ...o, pricePiasters: o.name === 'زيتون' ? 900 : o.pricePiasters })) }));
    await L.ok(shop, `/products/${pizza.id}/options`, 'PUT', { groups, expectedVersion: read.version, reason: 'Synthetic price' });
    assert.equal((await L.db.orderItem.findUniqueOrThrow({ where: { id: medium.id } })).unitPricePiasters, 11700);
    pizza = { ...pizza, optionGroups: (await shown(pizza.id)).optionGroups };
  });

  it('asks the customer to acknowledge a new option price and refuses a choice that is no longer valid', async () => {
    const p = await place([[pizza, 1, ids(pizza, 'كبير', 'زيتون')]]);
    const read = await L.ok(shop, `/products/${pizza.id}/options`);
    const priced = read.groups.map(({ position, ...g }) => ({ ...g, options: g.options.map(({ position, ...o }) => ({ ...o, pricePiasters: o.name === 'كبير' ? 15000 : o.pricePiasters })) }));
    await L.ok(shop, `/products/${pizza.id}/options`, 'PUT', { groups: priced, expectedVersion: read.version, reason: 'Synthetic price' });
    const line = (await L.ok(p.customer, '/cart')).items[0];
    assert.deepEqual([line.priceChanged, line.observedUnitPricePiasters, line.currentUnitPricePiasters], [true, 14900, 15900]);
    assert.equal((await p.create()).status, 409, 'checkout refuses an unacknowledged price');

    // The shop switches the olives off: the line cannot be bought until the customer changes it.
    const now = await L.ok(shop, `/products/${pizza.id}/options`);
    const off = now.groups.map(({ position, ...g }) => ({ ...g, options: g.options.map(({ position, ...o }) => ({ ...o, isAvailable: o.name === 'زيتون' ? false : o.isAvailable })) }));
    await L.ok(shop, `/products/${pizza.id}/options`, 'PUT', { groups: off, expectedVersion: now.version, reason: 'Synthetic out of olives' });
    const stale = (await L.ok(p.customer, '/cart')).items[0];
    assert.equal(stale.available, false); assert.match(stale.optionsProblem, /unavailable/);
    assert.deepEqual([stale.priceChanged, stale.currentUnitPricePiasters], [false, null], 'no new price to accept: the line only waits to be removed');
    const quote = await L.api(p.customer, '/quotes', 'POST', { cartVersion: (await L.ok(p.customer, '/cart')).version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    assert.equal(quote.status, 409);
    const removed = await L.ok(p.customer, `/cart/items/${pizza.id}`, 'PUT', { qty: 0, expectedVersion: (await L.ok(p.customer, '/cart')).version, optionIds: stale.optionIds });
    assert.deepEqual(removed.items, [], 'and removing it always works');
    const back = now.groups.map(({ position, ...g }) => ({ ...g, options: g.options.map(({ position, ...o }) => o) }));
    await L.ok(shop, `/products/${pizza.id}/options`, 'PUT', { groups: back, expectedVersion: now.version + 1, reason: 'Synthetic olives back' });
    pizza = { ...pizza, optionGroups: (await shown(pizza.id)).optionGroups };
  });

  it('replaces a missing line only with a product that needs no choice, and the kept units keep their options', async () => {
    await L.db.product.update({ where: { id: pizza.id }, data: { stockQuantity: 20 } });
    const p = await place([[pizza, 2, ids(pizza, 'صغير', 'جبنة زيادة')]]);
    const order = (await p.create()).body;
    const vendorOrderId = order.vendorOrders[0].id;
    const view = await L.ok(shop, `/vendor-orders/${vendorOrderId}/substitutions`);
    assert.ok(!view.alternatives.some(a => a.id === pizza.id), 'a sized product is not offered as a replacement');
    assert.ok(view.alternatives.some(a => a.id === plain.id));
    const sized = await L.db.product.create({ data: { branchId: branch.id, name: 'بيتزا خضار', pricePiasters: 100, stockQuantity: 10, isApproved: true, weightGrams: 500, volumeCm3: 500, cargoClass: 'GENERAL',
      optionGroups: { create: [{ kind: 'SIZE', name: 'الحجم', minChoices: 1, maxChoices: 1, position: 0, options: { create: [{ name: 'صغير', pricePiasters: 100, position: 0 }, { name: 'كبير', pricePiasters: 200, position: 1 }] } }] } } });
    const line = view.lines?.[0] ?? (await L.db.orderItem.findFirstOrThrow({ where: { vendorOrderId } }));
    const vendor = await L.db.vendorOrder.findUniqueOrThrow({ where: { id: vendorOrderId } });
    const refused = await L.api(shop, `/vendor-orders/${vendorOrderId}/substitutions`, 'POST', { orderItemId: line.id, kind: 'REPLACE', keptQty: 1, replacementProductId: sized.id, replacementQty: 1, expectedVersion: vendor.version });
    assert.equal(refused.status, 409); assert.match(refused.body.message, /needs no size/);
    const done = await L.ok(shop, `/vendor-orders/${vendorOrderId}/substitutions`, 'POST', { orderItemId: line.id, kind: 'REPLACE', keptQty: 1, replacementProductId: plain.id, replacementQty: 1, expectedVersion: vendor.version });
    assert.ok(done);
    const proposal = (await L.ok(p.customer, `/orders/${order.id}/substitutions`)).substitutions.find(s => s.needsCustomer);
    await L.ok(p.customer, `/substitutions/${proposal.id}/decision`, 'POST', { approve: true, expectedVersion: proposal.version });
    const lines = await L.db.orderItem.findMany({ where: { vendorOrderId }, orderBy: { id: 'asc' } });
    const original = lines.find(l => l.id === line.id), replacement = lines.find(l => l.replacesItemId === line.id);
    assert.deepEqual([original.qty, original.removedQty, original.unitPricePiasters], [2, 1, 9500]);
    assert.deepEqual(original.optionsSnapshot.map(o => o.name), ['صغير', 'جبنة زيادة'], 'kept units keep their options');
    assert.deepEqual([replacement.productId, replacement.unitPricePiasters, replacement.optionsSnapshot], [plain.id, 500, []], 'a replacement carries no options');
    const shopOrder = await L.db.vendorOrder.findUniqueOrThrow({ where: { id: vendorOrderId } });
    assert.equal(shopOrder.itemTotalPiasters, 9500 + 500);
    const again = await L.ok(p.customer, `/customer/orders/${order.id}/reorder-preview`, 'POST', {});
    assert.deepEqual(new Map(again.lines.map(l => [l.productId, l.oldQty])), new Map([[pizza.id, 1], [plain.id, 1]]), '«اطلب تاني» offers the kept unit and the replacement, not the replaced one');
  });

  it('reorders a line with its options, and says so when the options changed', async () => {
    await L.db.product.update({ where: { id: pizza.id }, data: { stockQuantity: 20 } });
    const p = await place([[pizza, 1, ids(pizza, 'وسط', 'زيتون')], [pizza, 1, ids(pizza, 'كبير')]]);
    const order = (await p.create()).body;
    const preview = await L.ok(p.customer, `/customer/orders/${order.id}/reorder-preview`, 'POST', {});
    assert.equal(preview.lines.length, 2, 'one line per choice');
    assert.ok(preview.lines.every(l => l.orderable));
    assert.deepEqual(preview.lines.map(l => l.optionNames).sort(), [['كبير'], ['وسط', 'زيتون']].sort());
    const added = await L.ok(p.customer, `/customer/orders/${order.id}/reorder`, 'POST', { expectedCartVersion: preview.cartVersion, productIds: [pizza.id] });
    assert.equal(added.added.length, 2);
    assert.deepEqual(added.cart.items.map(i => i.observedUnitPricePiasters).sort(), [11000 + 900, 15000].sort());
    // The medium size is removed by the shop: that line can no longer be reordered as it was.
    const read = await L.ok(shop, `/products/${pizza.id}/options`);
    const groups = read.groups.map(({ position, ...g }) => ({ ...g, options: g.options.filter(o => o.name !== 'وسط').map(({ position, ...o }) => o) }));
    await L.ok(shop, `/products/${pizza.id}/options`, 'PUT', { groups, expectedVersion: read.version, reason: 'Synthetic menu change' });
    assert.equal((await L.db.product.findUniqueOrThrow({ where: { id: pizza.id } })).isApproved, true, 'removing an option keeps the approval');
    const again = await L.ok(p.customer, `/customer/orders/${order.id}/reorder-preview`, 'POST', {});
    assert.equal(again.lines.find(l => l.optionNames.includes('وسط')).reason, 'OPTIONS_CHANGED');
    assert.equal(again.lines.find(l => l.optionNames.includes('كبير')).orderable, true);
  });
});
