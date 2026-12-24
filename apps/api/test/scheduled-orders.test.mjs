import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { ConfigError, loadConfig } from '../dist/config.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Directive F10.7: scheduled orders. Synthetic owner settings (D15) only, set per test.
const scheduling = { SCHEDULED_SLOT_MINUTES: '60', SCHEDULED_MAX_DAYS_AHEAD: '2', SCHEDULED_SLOT_CAPACITY: '2', SCHEDULED_HOLD_STOCK: 'true', SCHEDULED_DISPATCH_LEAD_MINUTES: '30' };
const liveRules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(scheduling), ...Object.keys(liveRules)];
const days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const cairo = (t, options) => new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', ...options }).format(new Date(t));
const weekdayOf = t => days[cairo(t, { weekday: 'short' })];
const hourOf = t => Number(cairo(t, { hour: 'numeric', hourCycle: 'h23' }));
const dayOf = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(t));
const MIN = 60_000;
let L, saved = {}, sandboxRoads;

describe('Scheduled orders', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    for (const n of names) delete process.env[n];
    L = await openRecoveryLab({ vendors: 4 });
    sandboxRoads = L.app.get(RoadRouting).provider;
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const on = (extra = {}) => Object.assign(process.env, scheduling, extra);
  const off = () => { for (const n of Object.keys(scheduling)) delete process.env[n]; };
  async function basket(n = 1, from = 0) {
    const customer = await L.user('CUSTOMER');
    let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const p of L.products.slice(from, from + n)) cart = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    return { customer, cart };
  }
  /** A priced sandbox basket, ready to check out with or without a slot. */
  async function sandbox(n = 1, from = 0) {
    const { customer, cart } = await basket(n, from);
    const quote = await L.ok(customer, '/customer/sandbox-journey/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.008, destinationLng: 31.008, locationConsent: true });
    const review = await L.ok(customer, `/customer/sandbox-journey/checkout-review?quoteId=${quote.id}`);
    const body = scheduledFor => ({ cartVersion: cart.version, quoteId: quote.id, reviewVersion: review.reviewVersion, termsVersion: review.termsVersion, consent: true,
      branches: review.branches.map(b => ({ branchId: b.branchId, mode: 'CUSTOMER_DIRECT', rail: 'SANDBOX_MANUAL', expectedGoodsPiasters: b.goodsPiasters })), ...(scheduledFor ? { scheduledFor } : {}) });
    return { customer, cart, checkout: (scheduledFor, key) => L.api(customer, '/customer/sandbox-journey/checkout', 'POST', body(scheduledFor), key) };
  }
  const slots = async customer => L.ok(customer, '/customer/cart/slots');
  const taken = async startsAt => (await L.db.scheduledSlot.findUnique({ where: { regionId_startsAt: { regionId: L.region.id, startsAt: new Date(startsAt) } } }))?.taken ?? 0;
  const tick = () => L.ok(L.admin, `/admin/dispatch/tick/${L.region.id}`, 'POST', {});
  const hoursPath = id => `/branches/${id}/hours`;
  const reset = async id => { await L.db.branchHours.deleteMany({ where: { branchId: id } }); await L.db.branchClosure.updateMany({ where: { branchId: id, removedAt: null }, data: { removedAt: new Date(), removedById: L.admin.id } }); };
  /** A scheduled sandbox order in the n-th offered slot. */
  async function scheduled(index, from = 0) {
    const s = await sandbox(1, from), list = await slots(s.customer), slot = list.slots.filter(x => x.available)[index];
    const placed = await s.checkout(slot.startsAt); assert.equal(placed.status, 201, JSON.stringify(placed.body));
    return { ...s, slot, list, order: placed.body };
  }
  function useLiveRoads() {
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, liveRules);
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
  }
  function sandboxRoadsBack() { L.app.get(RoadRouting).provider = sandboxRoads; for (const n of ['LOGISTICS_DISPATCH_ENABLED', 'LIVE_COD_REGIONS', ...Object.keys(liveRules)]) delete process.env[n]; }
  async function live(from, scheduledFor) {
    const { customer, cart } = await basket(1, from);
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const slot = scheduledFor === 'first' ? (await slots(customer)).slots.find(s => s.available).startsAt : scheduledFor;
    const placed = await L.api(customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: quote.id, ...(slot ? { scheduledFor: slot } : {}) });
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    return { customer, order: placed.body, slot };
  }

  it('is off while the owner has not set D15: no slots, and a scheduled checkout is 409', async () => {
    off();
    const s = await sandbox();
    assert.deepEqual(await slots(s.customer), { enabled: false });
    const refused = await s.checkout(new Date(Date.now() + 86_400_000).toISOString());
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(await L.db.order.count({ where: { customerId: s.customer.id } }), 0);
    assert.equal((await s.checkout(null)).status, 201, 'ordering now is unchanged');
  });

  it('refuses to start with some settings but not all, or invalid ones', () => {
    const base = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://tayarak:x@127.0.0.1:5432/tayarak_dev', IDENTITY_STAFF_MFA_REQUIRED: 'false' };
    assert.doesNotThrow(() => loadConfig(base));
    assert.doesNotThrow(() => loadConfig({ ...base, ...scheduling }));
    const refused = env => { try { loadConfig(env); } catch (error) { assert.ok(error instanceof ConfigError); return error.problems.join('\n'); } assert.fail('accepted'); };
    for (const name of Object.keys(scheduling)) {
      const partial = { ...base, ...scheduling }; delete partial[name];
      assert.match(refused(partial), new RegExp(name));
    }
    assert.match(refused({ ...base, SCHEDULED_SLOT_MINUTES: '30' }), /SCHEDULED_MAX_DAYS_AHEAD/);
    for (const [name, value] of [['SCHEDULED_SLOT_MINUTES', '7'], ['SCHEDULED_SLOT_MINUTES', '0'], ['SCHEDULED_MAX_DAYS_AHEAD', '40'], ['SCHEDULED_SLOT_CAPACITY', '0'], ['SCHEDULED_HOLD_STOCK', 'yes'], ['SCHEDULED_DISPATCH_LEAD_MINUTES', '-5']])
      assert.match(refused({ ...base, ...scheduling, [name]: value }), new RegExp(name), `${name}=${value}`);
  });

  it('offers only slots where every branch is open, after preparation and the dispatch lead, within the days ahead', async () => {
    on({ SCHEDULED_DISPATCH_LEAD_MINUTES: '90' });
    const [a, b] = L.branches, shop = L.merchantOf(a.id);
    const { customer } = await basket(1, 1);
    const all = await slots(customer), now = Date.now();
    assert.equal(all.enabled, true); assert.equal(all.timeZone, 'Africa/Cairo'); assert.equal(all.slotMinutes, 60);
    const first = Date.parse(all.slots[0].startsAt);
    assert.ok(first > now + 90 * MIN && first - 60 * MIN <= now + 90 * MIN + 1000, 'the first slot is the first one after the lead');
    assert.ok(all.slots.every(s => Date.parse(s.startsAt) <= now + 2 * 86_400_000 + 1000 && new Date(s.startsAt).getUTCMinutes() % 30 === 0 && Date.parse(s.endsAt) - Date.parse(s.startsAt) === 60 * MIN && s.day === dayOf(s.startsAt)));
    assert.ok(all.slots.every(s => Object.keys(s).sort().join() === 'available,day,endsAt,from,startsAt,to'), 'no counts of other orders');
    // Preparation time pushes the first slot further.
    await L.db.vendorBranch.update({ where: { id: b.id }, data: { readyInSeconds: 4 * 3600 } });
    assert.ok(Date.parse((await slots(customer)).slots[0].startsAt) > Date.now() + 4 * 3600_000);
    await L.db.vendorBranch.update({ where: { id: b.id }, data: { readyInSeconds: 0 } });
    // Branch a opens tomorrow (Cairo) from 10:00 to 12:00 only.
    const tomorrow = (weekdayOf(now) + 1) % 7;
    try {
    assert.equal((await L.api(shop, hoursPath(a.id), 'PUT', { expectedVersion: (await L.ok(shop, hoursPath(a.id))).version, intervals: [{ weekday: tomorrow, openMinute: 600, closeMinute: 720 }] })).status, 200);
    const mixed = await basket(2, 0);
    const only = (await slots(mixed.customer)).slots;
    assert.deepEqual(only.map(s => [weekdayOf(s.startsAt), hourOf(s.startsAt)]), [[tomorrow, 10], [tomorrow, 11]], 'both branches open: the intersection');
    // A closure over 10:00-11:00 leaves 11:00.
    assert.equal((await L.api(shop, `/branches/${a.id}/closures`, 'POST', { startsAt: only[0].startsAt, endsAt: only[1].startsAt, reason: 'جرد' })).status, 201);
    assert.deepEqual((await slots(mixed.customer)).slots.map(s => hourOf(s.startsAt)), [11]);
    // Checkout re-checks: a closed hour is refused, a time between slots is invalid.
    off(); on();
    const s = await sandbox(1, 0), closedHour = new Date(Date.parse(only[0].startsAt) - 3600_000).toISOString();
    assert.equal((await s.checkout(closedHour)).status, 409);
    assert.equal((await s.checkout(new Date(Date.parse(only[1].startsAt) + 30 * MIN).toISOString())).status, 400);
    assert.equal((await s.checkout(only[0].startsAt)).status, 409, 'closed by the closure');
    assert.equal((await s.checkout('not a time')).status, 400);
    const ok = await s.checkout(only[1].startsAt); assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.scheduledFor, only[1].startsAt);
    // A branch closed now but open within the days ahead can be put in a basket, but not ordered for now.
    const now_ = await sandbox(1, 0);
    assert.equal((await now_.checkout(null)).status, 409);
    } finally { await reset(a.id); }
  });

  it('never fills a slot past its capacity, even with concurrent checkouts', async () => {
    on();
    const baskets = await Promise.all([0, 1, 2, 3].map(from => sandbox(1, from)));
    const slot = (await slots(baskets[0].customer)).slots.filter(s => s.available)[6].startsAt;
    const results = await Promise.all(baskets.map(b => b.checkout(slot)));
    assert.deepEqual(results.map(r => r.status).sort(), [201, 201, 409, 409], JSON.stringify(results.map(r => r.body)));
    assert.equal(await taken(slot), 2);
    assert.equal(await L.db.order.count({ where: { scheduledFor: new Date(slot) } }), 2);
    const viewer = await basket(1, 0), row = (await slots(viewer.customer)).slots.find(s => s.startsAt === slot);
    assert.deepEqual(row.available, false);
  });

  it('starts dispatch only at slot minus lead, once, through the scoped tick', async () => {
    on();
    const { order, slot } = await scheduled(8, 1);
    const stored = await L.db.order.findUniqueOrThrow({ where: { id: order.id }, include: { vendorOrders: true } });
    assert.equal(stored.dispatchAt.getTime(), Date.parse(slot.startsAt) - 30 * MIN);
    assert.ok(stored.deliveryBy > stored.dispatchAt && stored.vendorOrders.every(v => v.expectedReadyAt >= stored.dispatchAt), 'its timeline is the quote\'s, moved to the dispatch start');
    assert.equal(await L.db.dispatchJob.count({ where: { orderId: order.id } }), 0);
    await tick();
    assert.equal(await L.db.dispatchJob.count({ where: { orderId: order.id } }), 0, 'never early');
    assert.equal((await L.api(L.admin, `/admin/dispatch/orders/${order.id}/match`, 'POST', { reason: 'Too early' })).status, 409);
    // The clock reaches the dispatch start.
    await L.db.order.update({ where: { id: order.id }, data: { dispatchAt: new Date(Date.now() - 1000) } });
    await tick(); await tick();
    const jobs = await L.db.dispatchJob.findMany({ where: { orderId: order.id }, include: { events: true } });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].events.filter(e => e.action === 'SCHEDULED_DISPATCH_STARTED').length, 1);
  });

  it('measures the shop\'s answer time from the slot, not from checkout', async () => {
    on(); useLiveRoads();
    try {
      const now = await live(2, null), later = await live(3, 'first');
      assert.ok(later.order.scheduledFor);
      const hourAgo = new Date(Date.now() - 3600_000);
      await L.db.order.updateMany({ where: { id: { in: [now.order.id, later.order.id] } }, data: { createdAt: hourAgo } });
      const overdue = async () => (await L.ok(L.support, `/live/regions/${L.region.id}/overdue`)).map(r => r.orderId);
      let list = await overdue();
      assert.ok(list.includes(now.order.id)); assert.ok(!list.includes(later.order.id), 'the clock has not started');
      // The shop already sees it, marked as scheduled.
      const shop = L.merchantOf(L.branches[3].id), seen = (await L.ok(shop, '/vendor-orders?limit=20')).items.find(v => v.orderCode === later.order.id.slice(-6).toUpperCase());
      // Found by its own order: earlier tests leave other scheduled orders waiting at this shop.
      assert.equal(seen.scheduledFor, later.order.scheduledFor);
      await L.db.order.update({ where: { id: later.order.id }, data: { dispatchAt: new Date(Date.now() - 5 * MIN) } });
      assert.ok(!(await overdue()).includes(later.order.id), 'five of ten minutes gone');
      await L.db.order.update({ where: { id: later.order.id }, data: { dispatchAt: new Date(Date.now() - 11 * MIN) } });
      list = await overdue(); assert.ok(list.includes(later.order.id));
      // The customer's real orders show the slot.
      const mine = (await L.ok(later.customer, '/live/customer/orders'))[0];
      assert.equal(mine.scheduledFor, later.order.scheduledFor);
    } finally { sandboxRoadsBack(); }
  });

  it('reschedules atomically before the cutoff, and refuses after it', async () => {
    on();
    const { customer, order, slot, list } = await scheduled(10, 0);
    assert.ok(list.slots.length);
    const choices = await L.ok(customer, `/customer/orders/${order.id}/slots`);
    assert.equal(choices.orderVersion, order.version);
    assert.equal((await L.api(await L.user('CUSTOMER'), `/customer/orders/${order.id}/slots`)).status, 404);
    const target = choices.slots.filter(s => s.available)[11];
    assert.match(target.from, /^\d\d:00$/); assert.equal(Number(target.from.slice(0, 2)), hourOf(target.startsAt));
    const [beforeOld, beforeNew] = [await taken(slot.startsAt), await taken(target.startsAt)];
    const path = `/customer/orders/${order.id}/reschedule`, key = randomUUID(), body = { scheduledFor: target.startsAt, expectedVersion: order.version };
    const before_ = await L.db.order.findUniqueOrThrow({ where: { id: order.id } });
    assert.equal((await L.api(customer, path, 'POST', { ...body, expectedVersion: order.version + 3 })).status, 409, 'stale version');
    assert.equal((await L.api(customer, path, 'POST', { ...body, scheduledFor: slot.startsAt })).status, 409, 'same time');
    assert.equal((await L.api(customer, path, 'POST', { expectedVersion: order.version })).status, 400);
    const moved = await L.api(customer, path, 'POST', body, key); assert.equal(moved.status, 201, JSON.stringify(moved.body));
    assert.deepEqual((await L.api(customer, path, 'POST', body, key)).body, moved.body, 'a retry replays');
    assert.deepEqual([await taken(slot.startsAt), await taken(target.startsAt)], [beforeOld - 1, beforeNew + 1]);
    const after_ = await L.db.order.findUniqueOrThrow({ where: { id: order.id } }), delta = Date.parse(target.startsAt) - Date.parse(slot.startsAt);
    assert.equal(after_.scheduledFor.toISOString(), target.startsAt);
    assert.equal(after_.dispatchAt.getTime(), Date.parse(target.startsAt) - 30 * MIN);
    assert.equal(after_.deliveryBy.getTime() - before_.deliveryBy.getTime(), delta);
    assert.equal(await L.db.auditLog.count({ where: { entityId: order.id, action: 'SCHEDULED_ORDER_RESCHEDULED', actorId: customer.id } }), 1);
    // Once a shop accepted, the time is fixed.
    await L.advance({ id: order.id }, 'ACCEPTED');
    const fresh = await L.db.order.findUniqueOrThrow({ where: { id: order.id } });
    assert.equal((await L.api(customer, path, 'POST', { scheduledFor: slot.startsAt, expectedVersion: fresh.version })).status, 409);
    // After slot minus lead, too.
    const other = await scheduled(12, 1);
    await L.db.order.update({ where: { id: other.order.id }, data: { dispatchAt: new Date(Date.now() - 1000) } });
    const v = (await L.db.order.findUniqueOrThrow({ where: { id: other.order.id } })).version;
    assert.equal((await L.api(other.customer, `/customer/orders/${other.order.id}/reschedule`, 'POST', { scheduledFor: target.startsAt, expectedVersion: v })).status, 409);
    // A full slot is refused and nothing moves.
    const third = await scheduled(13, 2), full = (await slots((await basket(1, 2)).customer)).slots.find(s => !s.available);
    assert.ok(full, 'the capacity test left a full slot');
    const before3 = await taken(third.slot.startsAt);
    assert.equal((await L.api(third.customer, `/customer/orders/${third.order.id}/reschedule`, 'POST', { scheduledFor: full.startsAt, expectedVersion: third.order.version })).status, 409);
    assert.equal(await taken(third.slot.startsAt), before3);
  });

  it('gives the place back exactly once when a scheduled order is cancelled', async () => {
    on();
    // Sandbox: the customer asks, staff process; the order ends CANCELLED.
    const s = await scheduled(14, 0), held = await taken(s.slot.startsAt);
    await L.cancel({ id: s.order.id, customer: s.customer });
    assert.equal(await taken(s.slot.startsAt), held, 'a request alone keeps the place');
    const done = await L.process({ id: s.order.id }); assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: s.order.id } })).status, 'CANCELLED');
    assert.equal(await taken(s.slot.startsAt), held - 1);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: s.order.id } })).slotHeld, false);
    // Any later write to the order does not release again.
    await L.db.order.update({ where: { id: s.order.id }, data: { status: 'CANCELLED' } });
    assert.equal(await taken(s.slot.startsAt), held - 1);
    // Real order: the customer cancels, every unpaid shop part is refused, the order closes.
    useLiveRoads();
    try {
      const r = await live(1, 'first'), slotHeld = await taken(r.slot);
      assert.equal((await L.api(r.customer, `/live/orders/${r.order.id}/cancel`, 'POST', { reason: 'Changed my mind' })).status, 201);
      assert.equal(await taken(r.slot), slotHeld - 1);
      assert.equal((await L.api(r.customer, `/live/orders/${r.order.id}/cancel`, 'POST', { reason: 'Again' })).status, 409);
      assert.equal(await taken(r.slot), slotHeld - 1);
    } finally { sandboxRoadsBack(); }
  });

  it('enforces who may list slots, reschedule and see the upcoming list', async () => {
    on();
    const s = await scheduled(15, 3), path = `/customer/orders/${s.order.id}/reschedule`, body = { scheduledFor: s.slot.endsAt, expectedVersion: s.order.version };
    const rider = await L.rider(), merchant = L.merchantOf(L.branches[3].id), finance = await L.user('FINANCE'), stranger = await L.user('CUSTOMER');
    for (const actor of [rider, merchant, L.admin, L.support]) assert.equal((await L.api(actor, '/customer/cart/slots')).status, 403, actor.role);
    assert.equal((await L.api(null, '/customer/cart/slots')).status, 401);
    assert.equal((await L.api(stranger, '/customer/cart/slots')).status, 409, 'an empty cart');
    for (const actor of [rider, merchant, L.admin]) assert.equal((await L.api(actor, path, 'POST', body)).status, 403, actor.role);
    assert.equal((await L.api(stranger, path, 'POST', body)).status, 404);
    assert.equal((await L.api(s.customer, `/customer/orders/nope/reschedule`, 'POST', body)).status, 404);
    const upcoming = `/admin/scheduled-orders?regionId=${L.region.id}&hours=72`;
    for (const actor of [s.customer, rider, merchant, finance]) assert.equal((await L.api(actor, upcoming)).status, 403, actor.role);
    const faraway = await L.user('ADMIN', 'far admin');
    await L.db.regionMembership.create({ data: { userId: faraway.id, regionId: (await L.db.region.create({ data: { slug: `far-${randomUUID()}`, name: 'Synthetic far region' } })).id } });
    assert.equal((await L.api(faraway, upcoming)).status, 404);
    assert.equal((await L.api(L.admin, `/admin/scheduled-orders?regionId=${L.region.id}&hours=500`)).status, 400);
    for (const actor of [L.admin, L.support]) {
      const rows = await L.ok(actor, upcoming), row = rows.find(r => r.id === s.order.id);
      assert.ok(row, actor.role); assert.equal(row.scheduledFor, s.slot.startsAt); assert.equal(row.dispatchStarted, false);
      assert.ok(!('customerId' in row) && !('destinationText' in row), 'no customer details');
      assert.ok(rows.every((r, i) => !i || rows[i - 1].scheduledFor <= r.scheduledFor));
    }
  });

  it('moves no stock when the shop replaces a product of an order that took nothing from the shelf yet', async () => {
    const product = L.products[2], spare = await L.db.product.create({ data: { branchId: product.branchId, name: 'Synthetic spare', pricePiasters: 700, stockQuantity: 9, isApproved: true, weightGrams: 100, volumeCm3: 100, cargoClass: 'GENERAL' } });
    const shelf = async () => (await Promise.all([product, spare].map(p => L.db.product.findUniqueOrThrow({ where: { id: p.id } })))).map(p => p.stockQuantity);
    on({ SCHEDULED_HOLD_STOCK: 'false' }); useLiveRoads();
    try {
      const { customer, order } = await live(2, 'first'), was = await shelf(), v = await L.db.vendorOrder.findFirstOrThrow({ where: { orderId: order.id }, include: { items: true } });
      await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/substitutions`, 'POST', { orderItemId: v.items[0].id, kind: 'REPLACE', replacementProductId: spare.id, replacementQty: 1, expectedVersion: v.version });
      const proposal = (await L.ok(customer, `/orders/${order.id}/substitutions`)).substitutions.find(p => p.needsCustomer);
      await L.ok(customer, `/substitutions/${proposal.id}/decision`, 'POST', { approve: true, expectedVersion: proposal.version });
      assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: order.id } })).productsTotalPiasters, 700);
      assert.deepEqual(await shelf(), was, 'nothing left the shelf, so nothing comes back; the replacement is taken when dispatch starts');
    } finally { sandboxRoadsBack(); }
  });

  it('holds stock from checkout, or takes it at dispatch start and escalates when it is gone', async () => {
    const product = L.products[2], stock = async () => (await L.db.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity;
    on({ SCHEDULED_HOLD_STOCK: 'true' });
    let start = await stock();
    await scheduled(16, 2);
    assert.equal(await stock(), start - 1, 'held now');
    on({ SCHEDULED_HOLD_STOCK: 'false' });
    start = await stock();
    const a = await scheduled(17, 2);
    assert.equal(await stock(), start, 'only checked at checkout');
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: a.order.id } })).stockReserved, false);
    await L.db.order.update({ where: { id: a.order.id }, data: { dispatchAt: new Date(Date.now() - 1000) } });
    await tick();
    assert.equal(await stock(), start - 1, 'taken when dispatch starts');
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: a.order.id } })).stockReserved, true);
    // The shelf empties before the next one starts: no Rider is sent, staff and the customer are told.
    const b = await scheduled(18, 2);
    const shelf = await stock();
    await L.db.product.update({ where: { id: product.id }, data: { stockQuantity: 0 } });
    await L.db.order.update({ where: { id: b.order.id }, data: { dispatchAt: new Date(Date.now() - 1000) } });
    await tick();
    const stuck = await L.db.order.findUniqueOrThrow({ where: { id: b.order.id }, include: { dispatchJob: { include: { events: true } } } });
    assert.equal(stuck.scheduleIssue, 'STOCK_UNAVAILABLE'); assert.equal(stuck.stockReserved, false);
    assert.equal(stuck.dispatchJob.state, 'FROZEN'); assert.ok(stuck.dispatchJob.events.some(e => e.action === 'SCHEDULED_STOCK_UNAVAILABLE'));
    assert.equal(await L.db.chatNotice.count({ where: { orderId: b.order.id, kind: 'SCHEDULED_STOCK_UNAVAILABLE', recipientId: b.customer.id } }), 1);
    assert.equal((await L.ok(L.support, `/admin/scheduled-orders?regionId=${L.region.id}&hours=72`)).find(r => r.id === b.order.id).scheduleIssue, 'STOCK_UNAVAILABLE');
    // Cancelling it puts back nothing that was never taken.
    await L.cancel({ id: b.order.id, customer: b.customer });
    assert.equal((await L.process({ id: b.order.id })).status, 201);
    assert.equal(await stock(), 0);
    await L.db.product.update({ where: { id: product.id }, data: { stockQuantity: shelf } });
  });

  it('takes from the shelf at dispatch start only what the order still holds', async () => {
    const product = L.products[2], stock = async () => (await L.db.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity, shelf = await stock();
    on({ SCHEDULED_HOLD_STOCK: 'false' }); useLiveRoads();
    try {
      const { customer, cart } = await basket(1, 2), two = await L.ok(customer, `/cart/items/${product.id}`, 'PUT', { qty: 2, expectedVersion: cart.version });
      const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: two.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
      const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: two.version, quoteId: quote.id, scheduledFor: (await slots(customer)).slots.find(s => s.available).startsAt });
      const v = await L.db.vendorOrder.findFirstOrThrow({ where: { orderId: o.id }, include: { items: true } });
      await L.ok(customer, `/live/orders/${o.id}/items/${v.items[0].id}/removal`, 'POST', { expectedVersion: v.version, qty: 1 });
      // One is left on the shelf, and one is left in the order.
      await L.db.product.update({ where: { id: product.id }, data: { stockQuantity: 1 } });
      await L.db.order.update({ where: { id: o.id }, data: { dispatchAt: new Date(Date.now() - 1000) } });
      await tick();
      const started = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
      assert.deepEqual([started.scheduleIssue, started.stockReserved, await stock()], [null, true, 0]);
    } finally { sandboxRoadsBack(); await L.db.product.update({ where: { id: product.id }, data: { stockQuantity: shelf } }); }
  });

  it('a product that was taken off the order whole does not hold it back when the shop no longer sells it', async () => {
    const gone = L.products[2], kept = await L.db.product.create({ data: { branchId: gone.branchId, name: 'Synthetic kept', pricePiasters: 900, stockQuantity: 5, isApproved: true, weightGrams: 100, volumeCm3: 100, cargoClass: 'GENERAL' } });
    const shelf = async () => (await Promise.all([gone, kept].map(p => L.db.product.findUniqueOrThrow({ where: { id: p.id } })))).map(p => p.stockQuantity);
    on({ SCHEDULED_HOLD_STOCK: 'false' }); useLiveRoads();
    try {
      const { customer, cart } = await basket(1, 2), two = await L.ok(customer, `/cart/items/${kept.id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
      const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: two.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
      const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: two.version, quoteId: quote.id, scheduledFor: (await slots(customer)).slots.find(s => s.available).startsAt });
      const v = await L.db.vendorOrder.findFirstOrThrow({ where: { orderId: o.id }, include: { items: true } });
      await L.ok(customer, `/live/orders/${o.id}/items/${v.items.find(i => i.productId === gone.id).id}/removal`, 'POST', { expectedVersion: v.version, qty: 1 });
      await L.db.product.update({ where: { id: gone.id }, data: { isAvailable: false } });
      const [first, second] = await shelf();
      await L.db.order.update({ where: { id: o.id }, data: { dispatchAt: new Date(Date.now() - 1000) } });
      await tick();
      const started = await L.db.order.findUniqueOrThrow({ where: { id: o.id }, include: { dispatchJob: true } });
      assert.deepEqual([started.scheduleIssue, started.stockReserved, await shelf()], [null, true, [first, second - 1]]);
      assert.notEqual(started.dispatchJob.state, 'FROZEN');
    } finally { sandboxRoadsBack(); await L.db.product.update({ where: { id: gone.id }, data: { isAvailable: true } }); await L.db.product.update({ where: { id: kept.id }, data: { isAvailable: false } }); }
  });
});
