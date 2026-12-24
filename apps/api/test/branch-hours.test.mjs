import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Roadmap F11: weekly hours, holidays and temporary closures, enforced where customers order.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
const days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const today = () => days[new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short' }).format(new Date())];
const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, openMinute: 0, closeMinute: 1440 }));
const notToday = [{ weekday: (today() + 3) % 7, openMinute: 480, closeMinute: 1200 }];
const hour = ms => new Date(Date.now() + ms).toISOString();
let L, saved = {}, sandboxRoads;

describe('Branch opening hours', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 4 });
    sandboxRoads = L.app.get(RoadRouting).provider;
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const hours = id => `/branches/${id}/hours`;
  const put = (actor, id, body, key) => L.api(actor, hours(id), 'PUT', body, key);
  const close = (actor, id, extra = {}) => L.api(actor, `/branches/${id}/closures`, 'POST', { startsAt: hour(-60_000), endsAt: hour(3_600_000), reason: 'جرد', ...extra });
  const closed = r => { assert.equal(r.status, 409, JSON.stringify(r.body)); assert.match(JSON.stringify(r.body), /closed now/); };
  async function basket(n = 1, from = 0) {
    const customer = await L.user('CUSTOMER');
    let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const p of L.products.slice(from, from + n)) cart = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    return { customer, cart };
  }
  const quote = (customer, cart, path = '/quotes') => L.api(customer, path, 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
  const reset = async id => { await L.db.branchHours.deleteMany({ where: { branchId: id } }); await L.db.branchClosure.updateMany({ where: { branchId: id, removedAt: null }, data: { removedAt: new Date(), removedById: L.admin.id } }); };

  it('keeps today\'s behaviour for a branch without weekly rows', async () => {
    const [b] = L.branches, view = await L.ok(L.merchantOf(b.id), hours(b.id));
    assert.deepEqual([view.intervals.length, view.openNow, view.version, view.timeZone], [0, true, 0, 'Africa/Cairo']);
    const list = await L.ok(await L.user('CUSTOMER'), `/catalog/branches?regionId=${L.region.id}`);
    assert.ok(list.length >= 4 && list.every(row => row.openNow === true && row.nextOpensAt === null));
    const o = await L.order(1); assert.equal(o.created.status, 'PENDING_CONFIRMATION');
  });

  it('lets only the branch\'s own members and its region\'s admins read and change the schedule', async () => {
    const [a, b] = L.branches, shop = L.merchantOf(a.id), other = L.merchantOf(b.id), faraway = await L.user('ADMIN', 'far admin');
    await L.db.regionMembership.create({ data: { userId: faraway.id, regionId: (await L.db.region.create({ data: { slug: `far-${randomUUID()}`, name: 'Synthetic far region' } })).id } });
    const finance = await L.user('FINANCE'), rider = await L.rider(), customer = await L.user('CUSTOMER');
    for (const actor of [shop, L.admin]) assert.equal((await L.api(actor, hours(a.id))).status, 200);
    for (const actor of [other, faraway]) { assert.equal((await L.api(actor, hours(a.id))).status, 404, actor.role); assert.equal((await put(actor, a.id, { expectedVersion: 0, intervals: [] })).status, 404); assert.equal((await close(actor, a.id)).status, 404); }
    for (const actor of [customer, rider, L.support, finance]) { assert.equal((await L.api(actor, hours(a.id))).status, 403, actor.role); assert.equal((await put(actor, a.id, { expectedVersion: 0, intervals: [] })).status, 403); assert.equal((await close(actor, a.id)).status, 403); }
    assert.equal((await L.api(null, hours(a.id))).status, 401);
    assert.equal((await L.api(shop, hours('nope'))).status, 404);
    assert.equal((await put(L.admin, a.id, { expectedVersion: 0, intervals: allDay })).status, 200, 'a region admin may');
    assert.equal((await put(shop, a.id, { expectedVersion: 1, intervals: [] })).status, 200);
    assert.equal((await L.api(shop, hours(a.id))).body.version, 2);
  });

  it('refuses a broken schedule, a stale version and unknown fields', async () => {
    const [a] = L.branches, shop = L.merchantOf(a.id), v = (await L.ok(shop, hours(a.id))).version, row = (weekday, openMinute, closeMinute) => ({ weekday, openMinute, closeMinute });
    const bad = [{ intervals: [row(1, 600, 500)] }, { intervals: [row(1, 600, 600)] }, { intervals: [row(1, 0, 1441)] }, { intervals: [row(7, 0, 100)] }, { intervals: [row(1, -1, 100)] }, { intervals: [row(1, 1440, 1440)] },
      { intervals: [row(1, 0, 300), row(1, 200, 400)] }, { intervals: [row(1, 0, 100), row(1, 200, 300), row(1, 400, 500), row(1, 600, 700)] }, { intervals: 'x' }, { intervals: [{ weekday: 1 }] }, { intervals: [{ ...row(1, 0, 100), x: 1 }] }, { intervals: [row(1.5, 0, 100)] }, { intervals: [] , extra: 1 }, {}];
    for (const body of bad) assert.equal((await put(shop, a.id, { expectedVersion: v, ...body })).status, 400, JSON.stringify(body));
    assert.equal((await put(shop, a.id, { intervals: [] })).status, 400, 'a version is required');
    assert.equal((await put(shop, a.id, { expectedVersion: v + 5, intervals: [] })).status, 409);
    const key = randomUUID(), good = { expectedVersion: v, intervals: [row(1, 0, 100), row(1, 100, 200), row(1, 600, 700), row(2, 0, 1440)] };
    const first = await put(shop, a.id, good, key); assert.equal(first.status, 200); assert.equal(first.body.version, v + 1); assert.equal(first.body.intervals.length, 4);
    assert.deepEqual((await put(shop, a.id, good, key)).body, first.body, 'a retry replays');
    assert.equal((await put(shop, a.id, good)).status, 409, 'the same body with a new key is stale now');
    assert.equal(await L.db.branchHours.count({ where: { branchId: a.id } }), 4);
    assert.ok(await L.db.auditLog.count({ where: { entityId: a.id, action: 'BRANCH_HOURS_REPLACED', actorId: shop.id } }) >= 1);
    // The database holds the same line.
    await assert.rejects(L.db.branchHours.create({ data: { branchId: a.id, weekday: 1, openMinute: 650, closeMinute: 680 } }), /overlap/);
    await assert.rejects(L.db.branchHours.create({ data: { branchId: a.id, weekday: 3, openMinute: 100, closeMinute: 100 } }));
    await assert.rejects(L.db.branchHours.create({ data: { branchId: a.id, weekday: 3, openMinute: 100, closeMinute: 1441 } }));
    await reset(a.id);
  });

  it('adds and removes closures, with validation and an audit trail', async () => {
    const [a, b] = L.branches, shop = L.merchantOf(a.id);
    const same = hour(10_000);
    for (const body of [{ startsAt: same, endsAt: same }, { startsAt: hour(10_000), endsAt: hour(5000) }, { startsAt: 'tomorrow' }, { reason: ' ' }, { reason: 'x'.repeat(201) }, { extra: 1 }]) assert.equal((await close(shop, a.id, body)).status, 400, JSON.stringify(body));
    assert.equal((await close(shop, a.id, { startsAt: hour(-5000), endsAt: hour(-1000) })).status, 409, 'it must end in the future');
    const made = await close(shop, a.id); assert.equal(made.status, 201); const id = made.body.id;
    assert.equal((await L.ok(shop, hours(a.id))).closures.length, 1);
    assert.equal((await L.api(L.merchantOf(b.id), `/branches/${a.id}/closures/${id}`, 'DELETE')).status, 404);
    assert.equal((await L.api(L.merchantOf(b.id), `/branches/${b.id}/closures/${id}`, 'DELETE')).status, 404, 'a closure of another branch');
    assert.equal((await L.api(shop, `/branches/${a.id}/closures/${id}`, 'DELETE')).status, 200);
    assert.equal((await L.api(shop, `/branches/${a.id}/closures/${id}`, 'DELETE')).status, 404);
    const row = await L.db.branchClosure.findUniqueOrThrow({ where: { id } }); assert.ok(row.removedAt); assert.equal(row.removedById, shop.id); assert.equal(row.createdById, shop.id);
    assert.equal((await L.ok(shop, hours(a.id))).closures.length, 0);
    for (const action of ['BRANCH_CLOSURE_ADDED', 'BRANCH_CLOSURE_REMOVED']) assert.equal(await L.db.auditLog.count({ where: { entityId: a.id, action } }), 1);
    await assert.rejects(L.db.$executeRaw`INSERT INTO "BranchClosure"(id,"branchId","startsAt","endsAt",reason,"createdById") VALUES ('x',${a.id},now(),now(),'r','u')`);
  });

  it('tells the shop and staff in the list of shops whether each branch is open now and when it opens, next to its own switch', async () => {
    const [a, b] = L.branches, seen = async (actor, id) => { const row = (await L.ok(actor, `/vendors?regionId=${L.region.id}`)).flatMap(v => v.branches).find(x => x.id === id); assert.ok(!('hours' in row) && !('closures' in row)); return [row.isActive, row.openNow, row.nextOpensAt && new Date(row.nextOpensAt) > new Date()]; };
    try {
      for (const actor of [L.merchantOf(a.id), L.admin]) assert.deepEqual(await seen(actor, a.id), [true, true, null]);
      await L.db.branchHours.createMany({ data: notToday.map(row => ({ branchId: a.id, ...row })) });
      for (const actor of [L.merchantOf(a.id), L.admin]) assert.deepEqual(await seen(actor, a.id), [true, false, true], 'shut by its hours, although its switch is on');
      assert.equal((await close(L.merchantOf(b.id), b.id)).status, 201);
      assert.deepEqual(await seen(L.merchantOf(b.id), b.id), [true, false, true], 'and by a holiday');
    } finally { await reset(a.id); await reset(b.id); }
  });

  it('refuses a closed branch at cart, quote and order, and works again when it opens', async () => {
    const [a] = L.branches, shop = L.merchantOf(a.id);
    assert.equal((await put(shop, a.id, { expectedVersion: (await L.ok(shop, hours(a.id))).version, intervals: notToday })).status, 200);
    const view = await L.ok(shop, hours(a.id)); assert.deepEqual([view.openNow, view.closedBecause], [false, 'HOURS']); assert.ok(view.nextOpensAt);
    const customer = await L.user('CUSTOMER'), cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    closed(await L.api(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: cart.version }));
    assert.equal((await L.api(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 0, expectedVersion: cart.version })).status, 200, 'a line can always be removed');
    // It shows as shut in the lists, with the time it opens.
    const list = await L.ok(customer, `/catalog/branches?regionId=${L.region.id}`), mine = list.find(row => row.id === a.id);
    assert.deepEqual([mine.openNow, typeof mine.nextOpensAt], [false, 'string']); assert.equal(list.find(row => row.id === L.branches[1].id).openNow, true);
    const found = await L.ok(customer, `/catalog/search?regionId=${L.region.id}&q=${encodeURIComponent('Synthetic')}`);
    assert.ok(found.shops.some(s => s.id === a.id && s.openNow === false)); assert.ok(found.products.some(p => p.branch.id === a.id && p.branch.openNow === false)); assert.ok(found.shops.some(s => s.openNow === true));
    // A basket made while it was open cannot be priced or ordered after it closed.
    await reset(a.id);
    const b = await basket(2, 0); let c = b.cart;
    const priced = await quote(b.customer, c); assert.equal(priced.status, 201, JSON.stringify(priced.body));
    const sandbox = await quote(b.customer, c, '/customer/sandbox-journey/quotes'); assert.equal(sandbox.status, 201);
    const review = await L.ok(b.customer, `/customer/sandbox-journey/checkout-review?quoteId=${sandbox.body.id}`);
    assert.equal((await close(shop, a.id)).status, 201);
    closed(await quote(b.customer, c)); closed(await quote(b.customer, c, '/customer/sandbox-journey/quotes'));
    closed(await L.api(b.customer, `/customer/sandbox-journey/checkout-review?quoteId=${sandbox.body.id}`));
    closed(await L.api(b.customer, '/customer/sandbox-journey/checkout', 'POST', { cartVersion: c.version, quoteId: sandbox.body.id, reviewVersion: review.reviewVersion, termsVersion: review.termsVersion, consent: true, branches: review.branches.map(x => ({ branchId: x.branchId, mode: 'CUSTOMER_DIRECT', rail: 'SANDBOX_MANUAL', expectedGoodsPiasters: x.goodsPiasters })) }));
    assert.equal(await L.db.order.count({ where: { customerId: b.customer.id } }), 0);
    const cartRead = await L.ok(b.customer, '/cart'); assert.ok(cartRead.items.some(i => i.branchId === a.id && i.available === false && i.branchOpenNow === false));
    // The closure ends: the same basket orders.
    await reset(a.id);
    const again = await L.order(2, { from: 0 }); assert.equal(again.created.status, 'PENDING_CONFIRMATION');
  });

  it('refuses the real cash-on-delivery order of a closed branch', async () => {
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
    // Real roads are not available in tests: a provider that is not marked mock stands in for them, as OSRM would.
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    const [a] = L.branches, shop = L.merchantOf(a.id), b = await basket(2, 0);
    const priced = await quote(b.customer, b.cart); assert.equal(priced.status, 201);
    assert.equal((await close(shop, a.id)).status, 201);
    closed(await L.api(b.customer, '/live/orders', 'POST', { cartVersion: b.cart.version, quoteId: priced.body.id }));
    assert.equal(await L.db.order.count({ where: { customerId: b.customer.id } }), 0);
    await reset(a.id);
    const placed = await L.api(b.customer, '/live/orders', 'POST', { cartVersion: b.cart.version, quoteId: priced.body.id }); assert.equal(placed.status, 201, JSON.stringify(placed.body));
    assert.equal(placed.body.isSandbox, false);
    L.app.get(RoadRouting).provider = sandboxRoads;
  });

  it('lets an order that was taken before the closure carry on', async () => {
    const [a] = L.branches, shop = L.merchantOf(a.id), o = await L.order(2, { from: 0 }), part = o.created.vendorOrders.find(v => v.branchId === a.id);
    assert.equal((await close(shop, a.id)).status, 201); assert.equal((await L.ok(shop, hours(a.id))).openNow, false);
    let version = part.version;
    for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(shop, `/vendor-orders/${part.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic preparation' })).version;
    assert.equal((await L.db.vendorOrder.findUniqueOrThrow({ where: { id: part.id } })).status, 'READY');
    await reset(a.id);
  });

  it('applies a closure over weekly hours that are open', async () => {
    const [a] = L.branches, shop = L.merchantOf(a.id);
    assert.equal((await put(shop, a.id, { expectedVersion: (await L.ok(shop, hours(a.id))).version, intervals: allDay })).status, 200);
    assert.equal((await L.ok(shop, hours(a.id))).openNow, true);
    const made = await close(shop, a.id, { endsAt: hour(7_200_000) }); assert.equal(made.status, 201);
    const view = await L.ok(shop, hours(a.id)); assert.deepEqual([view.openNow, view.closedBecause, view.nextOpensAt], [false, 'CLOSURE', made.body.endsAt]);
    closed(await L.api(await L.user('CUSTOMER').then(async c => { await L.ok(c, '/cart', 'POST', { regionId: L.region.id }); return c; }), `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: 0 }));
    await reset(a.id);
  });
});
