import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// F10.9: missing items and substitutions on real cash-on-delivery orders, through the public API. Every test checks
// the database sums: a shop order totals exactly what its lines still hold, and the order totals its shop orders.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
let L, saved = {}, cheap, pricey, empty, hidden;
const roads = mock => { L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: mock ? 'SYNTHETIC_NOT_ROADS' : 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: mock, obtainedAt: Date.now() }; } }; };

describe('Substitutions and missing items', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 3 });
    roads(false);
    const product = (name, pricePiasters, extra = {}) => L.db.product.create({ data: { branchId: L.branches[0].id, name, pricePiasters, stockQuantity: 100, isApproved: true, weightGrams: 1000, volumeCm3: 1000, cargoClass: 'GENERAL', ...extra } });
    cheap = await product('Synthetic cheaper alternative', 500);
    pricey = await product('Synthetic pricier alternative', 1500);
    empty = await product('Synthetic sold out', 400, { stockQuantity: 0 });
    hidden = await product('Synthetic unapproved', 400, { isApproved: false });
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const open = () => Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id }, rules);
  /** A real order over the given [product index, qty] lines, one shop per product. */
  async function place(preference, lines = [[0, 3]]) {
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const [i, qty] of lines) c = await L.ok(customer, `/cart/items/${L.products[i].id}`, 'PUT', { qty, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const order = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id, ...(preference ? { substitutionPreference: preference } : {}) });
    return { ...order, customer };
  }
  const shopOf = async (o, i = 0) => L.db.vendorOrder.findFirstOrThrow({ where: { orderId: o.id, branchId: L.branches[i].id }, include: { items: { orderBy: { id: 'asc' } } } });
  const propose = async (o, body, { i = 0, actor, key } = {}) => {
    const v = await shopOf(o, i);
    return L.api(actor ?? L.merchantOf(v.branchId), `/vendor-orders/${v.id}/substitutions`, 'POST', { orderItemId: v.items[0].id, expectedVersion: v.version, ...body }, key);
  };
  const decide = (actor, proposal, approve, key) => L.api(actor, `/substitutions/${proposal.id}/decision`, 'POST', { approve, expectedVersion: proposal.version }, key);
  const pending = async o => (await L.ok(o.customer, `/orders/${o.id}/substitutions`)).substitutions.find(p => p.needsCustomer);
  const stock = id => L.db.product.findUniqueOrThrow({ where: { id } }).then(p => p.stockQuantity);
  /** The database sums every participant reads from. */
  async function consistent(o) {
    const row = await L.db.order.findUniqueOrThrow({ where: { id: o.id }, include: { vendorOrders: { include: { items: true } } } });
    let sum = 0;
    for (const v of row.vendorOrders) {
      assert.equal(v.itemTotalPiasters, v.items.reduce((s, i) => s + (i.qty - i.removedQty) * i.unitPricePiasters, 0), 'shop total = its remaining lines');
      sum += v.itemTotalPiasters;
    }
    assert.equal(row.productsTotalPiasters, sum, 'order goods = its shop orders');
    return row;
  }
  const prepare = async (o, i = 0, until = 'READY') => {
    let v = await shopOf(o, i);
    for (const status of ['ACCEPTED', 'PREPARING', 'READY']) {
      if (['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].indexOf(v.status) >= ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].indexOf(status)) { if (status === until) break; continue; }
      const r = await L.api(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: v.version, reason: 'Synthetic preparation' });
      if (r.status >= 300) return r;
      v = await shopOf(o, i);
      if (status === until) break;
    }
    return { status: 200 };
  };

  it('stores the checkout preference: CONTACT_ME when absent, refused when unknown', async () => {
    const plain = await place();
    assert.equal(plain.substitutionPreference, 'CONTACT_ME');
    const chosen = await place('ACCEPT_ALTERNATIVES');
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: chosen.id } })).substitutionPreference, 'ACCEPT_ALTERNATIVES');
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    c = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    assert.equal((await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id, substitutionPreference: 'ANYTHING' })).status, 400);
    await assert.rejects(L.db.order.update({ where: { id: chosen.id }, data: { substitutionPreference: 'CONTACT_ME' } }), /fixed at checkout/);
  });

  it('applies a removal at once under REMOVE_MISSING and ACCEPT_ALTERNATIVES, releasing the stock once', async () => {
    for (const preference of ['REMOVE_MISSING', 'ACCEPT_ALTERNATIVES']) {
      const o = await place(preference), before = await stock(L.products[0].id);
      const r = await propose(o, { kind: 'REMOVE', keptQty: 1, reason: 'Only one left' });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.proposals[0].status, 'APPLIED');
      assert.equal(r.body.itemTotalPiasters, L.products[0].pricePiasters);
      assert.equal(await stock(L.products[0].id), before + 2);
      const row = await consistent(o);
      assert.equal(row.productsTotalPiasters, L.products[0].pricePiasters);
      assert.equal(row.vendorOrders[0].items.length, 1, 'the original line stays as history');
      assert.equal(row.vendorOrders[0].items[0].removedQty, 2);
      assert.deepEqual((await L.db.substitutionEvent.findMany({ where: { proposalId: r.body.proposals[0].id }, orderBy: { createdAt: 'asc' } })).map(e => e.action), ['PROPOSED', 'APPLIED']);
      assert.equal(await L.db.auditLog.count({ where: { entityId: (await shopOf(o)).id, action: 'SUBSTITUTION_APPLIED' } }), 1);
      // The customer's view and receipt show the history and the new amount to pay.
      const mine = (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);
      assert.equal(mine.toPayPiasters, L.products[0].pricePiasters + row.deliveryFeePiasters);
      assert.equal(mine.vendorOrders[0].items[0].removedQty, 2);
      assert.equal(mine.substitutions[0].status, 'APPLIED');
    }
  });

  it('waits for the customer under CONTACT_ME; a missing item is acknowledged, never refused', async () => {
    const o = await place(), before = await stock(L.products[0].id);
    const r = await propose(o, { kind: 'REMOVE', keptQty: 0 });
    assert.equal(r.body.proposals[0].status, 'PENDING');
    assert.ok(new Date(r.body.proposals[0].expiresAt) > new Date(), 'a real order waits as long as the shop answer window');
    assert.equal((await consistent(o)).productsTotalPiasters, 3 * L.products[0].pricePiasters, 'nothing changes before the customer answers');
    assert.equal(await stock(L.products[0].id), before);
    const p = await pending(o);
    assert.equal(p.canReject, false);
    assert.equal((await decide(o.customer, p, false)).status, 409);
    const done = await L.ok(o.customer, `/substitutions/${p.id}/decision`, 'POST', { approve: true, expectedVersion: p.version });
    assert.equal(done.substitutions[0].status, 'APPLIED');
    // The only line is gone: the shop part follows the refusal path, and the order closes with it.
    const row = await consistent(o);
    assert.equal(row.vendorOrders[0].status, 'CANCELLED');
    assert.equal(row.status, 'CANCELLED');
    assert.equal(await stock(L.products[0].id), before + 3, 'restocked once, not again by the refusal');
    assert.equal(await L.db.auditLog.count({ where: { entityId: row.vendorOrders[0].id, action: 'LIVE_VENDOR_ORDER_REFUSED' } }), 1);
  });

  it('replaces with a cheaper product at once under ACCEPT_ALTERNATIVES, as a new line with its own price', async () => {
    const o = await place('ACCEPT_ALTERNATIVES'), was = [await stock(L.products[0].id), await stock(cheap.id)];
    const r = await propose(o, { kind: 'REPLACE', replacementProductId: cheap.id, replacementQty: 3 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const p = r.body.proposals[0];
    assert.equal(p.status, 'APPLIED');
    assert.equal(p.differencePiasters, 3 * 500 - 3 * L.products[0].pricePiasters);
    assert.equal(p.oldNameSnapshot, L.products[0].name); assert.equal(p.newNameSnapshot, cheap.name);
    const row = await consistent(o), lines = row.vendorOrders[0].items;
    assert.equal(lines.length, 2);
    const replacement = lines.find(l => l.replacesItemId);
    assert.equal(replacement.productId, cheap.id); assert.equal(replacement.unitPricePiasters, 500); assert.equal(replacement.substitutionId, p.id);
    assert.equal(row.productsTotalPiasters, 1500);
    assert.deepEqual([await stock(L.products[0].id), await stock(cheap.id)], [was[0] + 3, was[1] - 3]);
  });

  it('never applies an increase without the customer, and approval reserves the replacement stock once', async () => {
    const o = await place('ACCEPT_ALTERNATIVES', [[0, 1]]), was = await stock(pricey.id);
    const r = await propose(o, { kind: 'REPLACE', replacementProductId: pricey.id, replacementQty: 1 });
    const p = r.body.proposals[0];
    assert.equal(p.status, 'PENDING'); assert.equal(p.differencePiasters, 1500 - L.products[0].pricePiasters);
    assert.equal((await consistent(o)).productsTotalPiasters, L.products[0].pricePiasters);
    const key = randomUUID();
    const first = await decide(o.customer, await pending(o), true, key);
    assert.equal(first.status, 201);
    assert.deepEqual((await decide(o.customer, p, true, key)).body, first.body, 'a double tap replays');
    assert.equal((await decide(o.customer, p, false, key)).status, 409, 'same key, other answer');
    assert.equal((await consistent(o)).productsTotalPiasters, 1500);
    assert.equal(await stock(pricey.id), was - 1);
    assert.equal(await L.db.orderItem.count({ where: { substitutionId: p.id } }), 1);
  });

  it('under REMOVE_MISSING a replacement waits; rejecting it removes the line and takes no replacement stock', async () => {
    const o = await place('REMOVE_MISSING', [[0, 2], [1, 1]]), was = [await stock(L.products[0].id), await stock(cheap.id)];
    await propose(o, { kind: 'REPLACE', keptQty: 1, replacementProductId: cheap.id, replacementQty: 1 });
    const p = await pending(o);
    assert.equal(p.canReject, true);
    await L.ok(o.customer, `/substitutions/${p.id}/decision`, 'POST', { approve: false, expectedVersion: p.version });
    const row = await consistent(o), shop = row.vendorOrders.find(v => v.branchId === L.branches[0].id);
    assert.equal(shop.itemTotalPiasters, L.products[0].pricePiasters, 'the kept unit stays');
    assert.equal(shop.items.length, 1);
    assert.deepEqual([await stock(L.products[0].id), await stock(cheap.id)], [was[0] + 1, was[1]]);
    assert.equal((await L.db.substitutionProposal.findUniqueOrThrow({ where: { id: p.id } })).status, 'REJECTED');
  });

  it('under CONTACT_ME even a cheaper replacement waits for approval', async () => {
    const o = await place('CONTACT_ME');
    const r = await propose(o, { kind: 'REPLACE', replacementProductId: cheap.id, replacementQty: 1 });
    assert.equal(r.body.proposals[0].status, 'PENDING');
    await L.ok(o.customer, `/substitutions/${r.body.proposals[0].id}/decision`, 'POST', { approve: true, expectedVersion: r.body.proposals[0].version });
    assert.equal((await consistent(o)).productsTotalPiasters, 500);
  });

  it('refuses READY while a change waits, and any change after READY or after the Rider paid', async () => {
    const o = await place(null, [[0, 2]]);
    await prepare(o, 0, 'PREPARING');
    await propose(o, { kind: 'REMOVE', keptQty: 1 });
    const v = await shopOf(o);
    assert.equal((await L.api(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status: 'READY', expectedVersion: v.version, reason: 'Synthetic' })).status, 409);
    const p = await pending(o);
    await L.ok(o.customer, `/substitutions/${p.id}/decision`, 'POST', { approve: true, expectedVersion: p.version });
    assert.equal((await prepare(o)).status, 200);
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 0 })).status, 409, 'not after READY');
    await assert.rejects(L.db.vendorOrder.update({ where: { id: v.id }, data: { itemTotalPiasters: 1 } }), /fixed once it is ready/);
    const r = await L.rider();
    await L.assign(o, r);
    const ready = await shopOf(o);
    await L.ok(r, `/live/rider/vendor-orders/${ready.id}/payment`, 'POST', { amountPiasters: ready.itemTotalPiasters });
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 0 })).status, 409, 'not after the Rider paid');
  });

  it('keeps the Rider, the shop and the customer on the same amounts through pickup and delivery', async () => {
    const o = await place('REMOVE_MISSING', [[0, 3], [1, 1]]);
    await prepare(o, 0, 'ACCEPTED');
    const r = await L.rider();
    await L.assign(o, r);
    assert.equal((await propose(o, { kind: 'REPLACE', replacementProductId: cheap.id, replacementQty: 1 })).status, 409, 'a Rider is assigned: only removals');
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 2 })).status, 201);
    await prepare(o, 0); await prepare(o, 1);
    const shop = await shopOf(o), other = await shopOf(o, 1);
    const ride = (await L.ok(r, '/live/rider/orders')).find(x => x.id === o.id);
    const seen = ride.vendorOrders.find(v => v.id === shop.id);
    assert.equal(seen.itemTotalPiasters, 2 * L.products[0].pricePiasters);
    assert.equal(seen.items[0].removedQty, 1);
    assert.equal((await L.ok(L.merchantOf(shop.branchId), `/live/vendor-orders/${shop.id}`)).goodsPiasters, seen.itemTotalPiasters);
    assert.equal((await L.api(r, `/live/rider/vendor-orders/${shop.id}/payment`, 'POST', { amountPiasters: 3 * L.products[0].pricePiasters })).status, 409, 'the old amount is refused');
    for (const v of [shop, other]) {
      const paid = await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
      await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/answer`, 'POST', { entryId: paid.entryId, answer: 'CONFIRMED' });
      await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/handover`, 'POST', { expectedVersion: (await shopOf(o, v === shop ? 0 : 1)).version });
    }
    const row = await consistent(o);
    const mine = (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);
    assert.equal(mine.toPayPiasters, row.productsTotalPiasters + row.deliveryFeePiasters);
    await L.ok(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: row.productsTotalPiasters, feePiasters: row.deliveryFeePiasters });
    const rows = await L.db.cashLedgerEntry.findMany({ where: { orderId: o.id } });
    const sum = kind => rows.filter(x => x.kind === kind).reduce((s, x) => s + x.amountPiasters, 0);
    assert.equal(sum('MERCHANT_GOODS_PAYMENT'), row.productsTotalPiasters);
    assert.equal(sum('CUSTOMER_GOODS_COLLECTION'), row.productsTotalPiasters);
    assert.equal(sum('CUSTOMER_FEE_COLLECTION'), row.deliveryFeePiasters, 'the fee did not change');
    assert.equal(sum('RIDER_COMMISSION_ACCRUAL'), row.commissionPiasters, 'nor the commission');
  });

  it('empties one shop of a two-shop order through the refusal path, and the order goes on', async () => {
    const o = await place('REMOVE_MISSING', [[0, 1], [1, 1]]), before = await stock(L.products[1].id);
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 0 }, { i: 1 })).status, 201);
    const row = await consistent(o);
    assert.equal(row.vendorOrders.find(v => v.branchId === L.branches[1].id).status, 'CANCELLED');
    assert.equal(row.status, 'PENDING_CONFIRMATION');
    assert.equal(await stock(L.products[1].id), before + 1);
    const mine = (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);
    assert.equal(mine.toPayPiasters, L.products[0].pricePiasters + row.deliveryFeePiasters, 'the emptied shop is not paid for');
  });

  it('checks the input and the product: same branch, approved, in stock, different', async () => {
    const o = await place('ACCEPT_ALTERNATIVES', [[0, 2]]);
    // Saved at 0 before prices started at one piaster: a shop part worth nothing could never be picked up.
    const free = await L.db.product.create({ data: { branchId: L.branches[0].id, name: 'Synthetic free', pricePiasters: 0, stockQuantity: 10, isApproved: true } });
    const { alternatives } = await L.ok(L.merchantOf(L.branches[0].id), `/vendor-orders/${(await shopOf(o)).id}/substitutions`);
    assert.ok(alternatives.some(a => a.id === cheap.id)); assert.ok(!alternatives.some(a => a.id === free.id), 'not offered to the shop either');
    for (const [body, status] of [
      [{ kind: 'REPLACE', replacementProductId: free.id, replacementQty: 1 }, 409],
      [{ kind: 'REPLACE', replacementProductId: L.products[1].id, replacementQty: 1 }, 409],
      [{ kind: 'REPLACE', replacementProductId: empty.id, replacementQty: 1 }, 409],
      [{ kind: 'REPLACE', replacementProductId: hidden.id, replacementQty: 1 }, 409],
      [{ kind: 'REPLACE', replacementProductId: L.products[0].id, replacementQty: 1 }, 400],
      [{ kind: 'REPLACE', replacementProductId: cheap.id, replacementQty: 0 }, 400],
      [{ kind: 'REMOVE', keptQty: 2 }, 400],
      [{ kind: 'REMOVE' }, 400],
      [{ kind: 'REMOVE', keptQty: 0, replacementQty: 1 }, 400],
      [{ kind: 'SWAP', keptQty: 0 }, 400],
      [{ kind: 'REMOVE', keptQty: 0, extra: true }, 400],
    ]) assert.equal((await propose(o, body)).status, status, JSON.stringify(body));
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 1, expectedVersion: 99 })).status, 409, 'stale version');
    assert.equal(await L.db.substitutionProposal.count({ where: { orderId: o.id } }), 0);
    await consistent(o);
  });

  it('lets only the shop propose and only the order\'s customer answer', async () => {
    const o = await place('CONTACT_ME', [[0, 2]]), v = await shopOf(o);
    const stranger = await L.user('CUSTOMER'), r = await L.rider(), otherShop = L.merchantOf(L.branches[1].id);
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 1 }, { actor: otherShop })).status, 404, 'another shop');
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 1 }, { actor: o.customer })).status, 403, 'the customer');
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 1 }, { actor: r })).status, 403, 'a Rider');
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 1 }, { actor: L.admin })).status, 403, 'staff');
    assert.equal((await L.api(otherShop, `/vendor-orders/${v.id}/substitutions`)).status, 404);
    assert.equal((await L.api(stranger, `/orders/${o.id}/substitutions`)).status, 404);
    assert.equal((await L.api(r, `/orders/${o.id}/substitutions`)).status, 403);
    assert.equal((await L.api(L.admin, `/vendor-orders/${v.id}/substitutions`)).status, 200, 'regional staff can read');
    const shopView = await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/substitutions`);
    assert.ok(shopView.alternatives.some(p => p.id === cheap.id) && !shopView.alternatives.some(p => [empty.id, hidden.id, L.products[1].id].includes(p.id)), 'the picker shows this branch\'s sellable products only');
    await propose(o, { kind: 'REMOVE', keptQty: 1 });
    const p = await pending(o);
    for (const actor of [stranger]) assert.equal((await decide(actor, p, true)).status, 404);
    for (const actor of [r, L.admin, L.merchantOf(v.branchId)]) assert.equal((await decide(actor, p, true)).status, 403);
    assert.equal((await L.db.substitutionProposal.findUniqueOrThrow({ where: { id: p.id } })).status, 'PENDING');
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 0 })).status, 409, 'one waiting change per line');
  });

  it('lets exactly one of a concurrent approval and rejection win', async () => {
    const o = await place('CONTACT_ME', [[0, 2]]);
    await propose(o, { kind: 'REPLACE', replacementProductId: cheap.id, replacementQty: 2 });
    const p = await pending(o);
    const results = await Promise.all([decide(o.customer, p, true), decide(o.customer, p, false)]);
    assert.deepEqual(results.map(x => x.status).sort(), [201, 409], JSON.stringify(results.map(x => x.body)));
    const events = await L.db.substitutionEvent.findMany({ where: { proposalId: p.id, action: { in: ['APPROVED', 'REJECTED'] } } });
    assert.equal(events.length, 1);
    const row = await consistent(o);
    assert.equal(row.productsTotalPiasters, events[0].action === 'APPROVED' ? 1000 : 0);
  });

  it('replays a proposal on the same key and refuses the key for another body', async () => {
    const o = await place('CONTACT_ME', [[0, 3]]), key = randomUUID();
    const first = await propose(o, { kind: 'REMOVE', keptQty: 2 }, { key });
    const v = await shopOf(o);
    const again = await L.api(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/substitutions`, 'POST', { orderItemId: v.items[0].id, expectedVersion: v.version - 1, kind: 'REMOVE', keptQty: 2 }, key);
    assert.deepEqual(again.body, first.body);
    assert.equal((await propose(o, { kind: 'REMOVE', keptQty: 1 }, { key })).status, 409);
    assert.equal(await L.db.substitutionProposal.count({ where: { orderId: o.id } }), 1);
  });

  it('keeps the cash-on-delivery limit: an increase above it is refused when proposed and when approved', async () => {
    const o = await place('ACCEPT_ALTERNATIVES', [[0, 1]]), row = await consistent(o);
    const at = row.productsTotalPiasters + row.deliveryFeePiasters;
    process.env.LIVE_COD_MAX_ORDER_PIASTERS = String(at + 100);
    assert.equal((await propose(o, { kind: 'REPLACE', replacementProductId: pricey.id, replacementQty: 1 })).status, 409);
    open();
    await propose(o, { kind: 'REPLACE', replacementProductId: pricey.id, replacementQty: 1 });
    const p = await pending(o);
    process.env.LIVE_COD_MAX_ORDER_PIASTERS = String(at + 100);
    assert.equal((await decide(o.customer, p, true)).status, 409);
    assert.equal((await consistent(o)).productsTotalPiasters, row.productsTotalPiasters);
    open();
    assert.equal((await decide(o.customer, p, true)).status, 201);
  });

  it('expires a waiting change after the shop answer window; it then changes nothing and no longer blocks READY', async () => {
    const o = await place('CONTACT_ME', [[0, 2]]), v = await shopOf(o);
    const p = await L.db.substitutionProposal.create({ data: { orderId: o.id, vendorOrderId: v.id, orderItemId: v.items[0].id, kind: 'REMOVE', preference: 'CONTACT_ME', oldNameSnapshot: v.items[0].productNameSnapshot, oldUnitPricePiasters: v.items[0].unitPricePiasters, oldQty: 2,
      oldLineTotalPiasters: 2 * v.items[0].unitPricePiasters, keptQty: 1, newLineTotalPiasters: v.items[0].unitPricePiasters, differencePiasters: -v.items[0].unitPricePiasters, proposedById: L.merchantOf(v.branchId).id, expiresAt: new Date(Date.now() - 1000) } });
    const seen = (await L.ok(o.customer, `/orders/${o.id}/substitutions`)).substitutions[0];
    assert.equal(seen.status, 'EXPIRED'); assert.equal(seen.needsCustomer, false);
    assert.equal((await decide(o.customer, p, true)).status, 409);
    assert.equal((await prepare(o)).status, 200);
    assert.equal((await L.db.substitutionProposal.findUniqueOrThrow({ where: { id: p.id } })).status, 'EXPIRED');
    assert.equal(await L.db.substitutionEvent.count({ where: { proposalId: p.id, action: 'EXPIRED' } }), 1);
    assert.equal((await consistent(o)).productsTotalPiasters, 2 * v.items[0].unitPricePiasters);
    await assert.rejects(L.db.substitutionProposal.update({ where: { id: p.id }, data: { keptQty: 0, version: 9 } }), /decided once/);
    await assert.rejects(L.db.substitutionEvent.updateMany({ where: { proposalId: p.id }, data: { actorRole: 'X' } }), /cannot be rewritten/);
  });

  it('closes waiting changes when the shop refuses its part', async () => {
    const o = await place('CONTACT_ME', [[0, 2]]);
    await propose(o, { kind: 'REMOVE', keptQty: 1 });
    const v = await shopOf(o), before = await stock(L.products[0].id);
    await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status: 'CANCELLED', expectedVersion: v.version, reason: 'Closing early' });
    assert.equal((await L.db.substitutionProposal.findFirstOrThrow({ where: { orderId: o.id } })).status, 'CANCELLED');
    assert.equal(await stock(L.products[0].id), before + 2);
  });

  it('SEC-01: stops a shop from asking the customer about the same line again and again', async () => {
    const o = await place('CONTACT_ME', [[0, 8]]);
    for (let round = 0; round < 5; round++) {
      const v = await shopOf(o), line = v.items[0], left = line.qty - line.removedQty;
      const r = await propose(o, { kind: 'REPLACE', keptQty: left - 1, replacementProductId: cheap.id, replacementQty: 1 });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const p = await pending(o); await L.ok(o.customer, `/substitutions/${p.id}/decision`, 'POST', { approve: false, expectedVersion: p.version });
    }
    const v = await shopOf(o), line = v.items[0];
    const sixth = await propose(o, { kind: 'REPLACE', keptQty: line.qty - line.removedQty - 1, replacementProductId: cheap.id, replacementQty: 1 });
    assert.equal(sixth.status, 409); assert.match(sixth.body.message, /5 changes/);
    assert.equal(await L.db.substitutionProposal.count({ where: { orderItemId: line.id } }), 5);
    await consistent(o);
  });

  it('records the preference on sandbox checkout too, and keeps sandbox funded amounts fixed', async () => {
    roads(true);
    try {
      const customer = await L.user('CUSTOMER');
      let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
      c = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 2, expectedVersion: c.version });
      const quote = await L.ok(customer, '/customer/sandbox-journey/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.008, destinationLng: 31.008, locationConsent: true });
      const review = await L.ok(customer, `/customer/sandbox-journey/checkout-review?quoteId=${quote.id}`);
      const created = await L.ok(customer, '/customer/sandbox-journey/checkout', 'POST', { cartVersion: c.version, quoteId: quote.id, reviewVersion: review.reviewVersion, termsVersion: review.termsVersion, consent: true, substitutionPreference: 'REMOVE_MISSING',
        branches: review.branches.map(b => ({ branchId: b.branchId, mode: 'CUSTOMER_DIRECT', rail: 'SANDBOX_MANUAL', expectedGoodsPiasters: b.goodsPiasters })) });
      assert.equal(created.substitutionPreference, 'REMOVE_MISSING');
      const r = await propose({ id: created.id }, { kind: 'REMOVE', keptQty: 1 });
      assert.equal(r.status, 409, JSON.stringify(r.body));
      const plain = await L.order(1);
      assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: plain.id } })).substitutionPreference, 'CONTACT_ME');
    } finally { roads(false); }
  });
});
