import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Synthetic squares only. The real launch boundary is owner decision D3 and is never in code, migrations or seeds.
const square = (lng0, lat0, lng1, lat1) => ({ type: 'Polygon', coordinates: [[[lng0, lat0], [lng1, lat0], [lng1, lat1], [lng0, lat1], [lng0, lat0]]] });
const AREA = square(31, 27, 31.02, 27.02), INSIDE = { lat: 27.008, lng: 31.008 }, OUTSIDE = { lat: 28, lng: 32 };

describe('Region boundary', () => {
  let L, region, superAdmin, regionless, shop;
  const put = (actor, id, body, key) => L.api(actor, `/admin/regions/${id}/boundary`, 'PUT', body, key);
  const read = (actor, id) => L.api(actor, `/admin/regions/${id}/boundary`);
  const set = async (boundary, reason = 'Synthetic boundary') => put(L.admin, region.id, { expectedVersion: (await read(L.admin, region.id)).body.version, boundary, reason });
  const address = (actor, point, key) => L.api(actor, '/customer/addresses', 'POST', { label: 'البيت', details: 'عنوان تجريبي', latitude: point.lat, longitude: point.lng }, key);
  const quote = (customer, cart, point, path = '/customer/sandbox-journey/quotes') => L.api(customer, path, 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: point.lat, destinationLng: point.lng, locationConsent: true });
  const cartOf = async () => { const customer = await L.user('CUSTOMER'); let cart = await L.ok(customer, '/cart', 'POST', { regionId: region.id }); cart = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: cart.version }); return { customer, cart }; };
  before(async () => {
    L = await openRecoveryLab({ vendors: 1 }); region = L.region; shop = L.merchants[0];
    superAdmin = await L.user('SUPER_ADMIN'); regionless = await L.user('ADMIN', 'other region admin');
  });
  after(async () => { await L?.close(); });

  it('a region without a boundary behaves exactly as before', async () => {
    assert.equal((await read(L.admin, region.id)).body.boundary, null); assert.equal((await read(L.admin, region.id)).body.version, 0);
    const { customer, cart } = await cartOf();
    assert.equal((await address(customer, OUTSIDE)).status, 201);
    assert.equal((await quote(customer, cart, OUTSIDE)).status, 201);
    assert.deepEqual((await L.api(customer, `/catalog/regions/${region.id}/serviceable?lat=${OUTSIDE.lat}&lng=${OUTSIDE.lng}`)).body, { inside: true });
    const created = await L.api(L.admin, '/vendors', 'POST', { name: 'Synthetic far vendor', category: 'GROCERY', reason: 'Synthetic', branch: { regionId: region.id, label: 'far', addressText: 'far', latitude: 10, longitude: 10 } });
    assert.equal(created.status, 201);
  });

  it('only an admin of the region or a super admin reads or writes it', async () => {
    const body = { expectedVersion: 0, boundary: AREA, reason: 'Synthetic' }, customer = await L.user('CUSTOMER'), rider = await L.rider();
    assert.equal((await read(null, region.id)).status, 401); assert.equal((await put(null, region.id, body)).status, 401);
    for (const actor of [customer, shop, L.support, await L.user('FINANCE'), rider]) { assert.equal((await read(actor, region.id)).status, 403, actor.role); assert.equal((await put(actor, region.id, body)).status, 403, actor.role); }
    assert.equal((await read(regionless, region.id)).status, 404); assert.equal((await put(regionless, region.id, body)).status, 404);
    assert.equal((await read(L.admin, 'nosuchregion')).status, 404); assert.equal((await read(superAdmin, 'nosuchregion')).status, 404);
    assert.equal((await L.db.region.findUniqueOrThrow({ where: { id: region.id } })).boundaryVersion, 0, 'nothing changed');
    assert.equal((await put(L.admin, region.id, { ...body, extra: 1 })).status, 400);
    assert.equal((await put(L.admin, region.id, body, 'short')).status, 400, 'Idempotency-Key required');
  });

  it('refuses invalid GeoJSON with 400 and stores nothing', async () => {
    const closed = AREA.coordinates[0], base = { expectedVersion: 0, reason: 'Synthetic' };
    const bad = [
      { type: 'Point', coordinates: [31, 27] }, 'text', [], { type: 'Polygon', coordinates: [closed.slice(0, 3)] }, { type: 'Polygon', coordinates: [closed.slice(0, 4)] },
      square(31, 27, 31.02, 91), square(181, 27, 182, 28), { type: 'Polygon', coordinates: [[[0, 0], [10, 10], [10, 0], [0, 10], [0, 0]]] },
      { type: 'Polygon', coordinates: [[[170, 0], [-170, 0], [-170, 10], [170, 10], [170, 0]]] }, { type: 'Polygon', coordinates: [closed, [[40, 40], [41, 40], [41, 41], [40, 40]]] },
      { type: 'Polygon', coordinates: [Array.from({ length: 2001 }, (_, i) => [31 + Math.cos(i / 2000 * 6.2831853) / 100, 27 + Math.sin(i / 2000 * 6.2831853) / 100]).concat([[31.01, 27]])] },
    ];
    for (const boundary of bad) assert.equal((await put(L.admin, region.id, { ...base, boundary })).status, 400, JSON.stringify(boundary).slice(0, 80));
    assert.equal((await put(L.admin, region.id, { ...base, boundary: AREA, reason: ' ' })).status, 400);
    assert.equal((await put(L.admin, region.id, { ...base, boundary: AREA, expectedVersion: -1 })).status, 400);
    assert.equal((await put(L.admin, region.id, base)).status, 400, 'boundary is required; null removes');
    assert.equal(await L.db.regionBoundaryVersion.count({ where: { regionId: region.id } }), 0);
  });

  it('versions the boundary, refuses a stale version, replays idempotently and keeps history and audit', async () => {
    const key = randomUUID(), body = { expectedVersion: 0, boundary: AREA, reason: 'Synthetic first boundary' };
    const first = await put(L.admin, region.id, body, key);
    assert.equal(first.status, 200); assert.equal(first.body.version, 1); assert.equal(first.body.branchesOutside, 1, 'the far branch made in the first test lies outside');
    assert.deepEqual(await put(L.admin, region.id, body, key), first, 'same key, same answer');
    assert.equal((await put(L.admin, region.id, { ...body, reason: 'Different' }, key)).status, 409, 'same key, different input');
    assert.equal(await L.db.regionBoundaryVersion.count({ where: { regionId: region.id } }), 1);
    const stale = await put(L.admin, region.id, { ...body, boundary: square(31, 27, 31.05, 27.05) });
    assert.equal(stale.status, 409); assert.equal((await read(L.admin, region.id)).body.version, 1);
    const feature = { type: 'Feature', properties: {}, geometry: square(31, 27, 31.03, 27.03) };
    const second = await put(superAdmin, region.id, { expectedVersion: 1, boundary: feature, reason: 'Synthetic widen' });
    assert.equal(second.body.version, 2);
    const view = (await read(L.admin, region.id)).body;
    assert.equal(view.version, 2); assert.deepEqual(view.box, { minLng: 31, minLat: 27, maxLng: 31.03, maxLat: 27.03 }); assert.equal(view.boundary.type, 'Polygon');
    assert.deepEqual(view.history.map(h => [h.version, h.removed, h.vertices, h.reason]), [[2, false, 5, 'Synthetic widen'], [1, false, 5, 'Synthetic first boundary']]);
    const rows = await L.db.regionBoundaryVersion.findMany({ where: { regionId: region.id }, orderBy: { version: 'asc' } });
    assert.deepEqual(rows.map(r => [r.version, r.actorId]), [[1, L.admin.id], [2, superAdmin.id]]); assert.equal(rows[1].boundary.type, 'Polygon');
    const audits = await L.db.auditLog.findMany({ where: { entityKind: 'Region', entityId: region.id, action: 'REGION_BOUNDARY_SET' }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(audits.map(a => [a.actorId, a.detailJson.version]), [[L.admin.id, 1], [superAdmin.id, 2]]);
    await assert.rejects(L.db.regionBoundaryVersion.update({ where: { id: rows[0].id }, data: { reason: 'tamper' } })); await assert.rejects(L.db.regionBoundaryVersion.delete({ where: { id: rows[0].id } }));
    // Two writers with the same version: exactly one wins.
    const race = await Promise.all([1, 2].map(n => put(L.admin, region.id, { expectedVersion: 2, boundary: square(31, 27, 31.02 + n / 1000, 27.03), reason: `race ${n}` })));
    assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
    await L.ok(L.admin, `/admin/regions/${region.id}/boundary`, 'PUT', { expectedVersion: 3, boundary: AREA, reason: 'Synthetic back to the small area' });
  });

  it('refuses addresses outside the area and shows customers only inside or outside', async () => {
    const customer = await L.user('CUSTOMER');
    const ok = await address(customer, INSIDE); assert.equal(ok.status, 201);
    const listed = (await L.api(customer, '/regions')).body.find(r => r.id === region.id);
    assert.deepEqual(listed.center, { lat: 27.01, lng: 31.01 }, 'customers get the middle of the boundary box for the address map');
    assert.equal(Object.keys(listed).sort().join(), 'center,id,name,slug', 'and nothing else of the boundary');
    const refused = await address(customer, OUTSIDE); assert.equal(refused.status, 409); assert.match(refused.body.message, /outside the delivery area/);
    assert.equal((await address(customer, { lat: 27, lng: 31.01 })).status, 201, 'on the edge is inside');
    assert.equal(await L.db.customerAddress.count({ where: { customerId: customer.id } }), 2, 'the refused one was not saved');
    const list = (await L.ok(customer, '/customer/addresses')).items, mine = list.find(a => a.latitude === INSIDE.lat);
    const move = (point, v = mine.version) => L.api(customer, `/customer/addresses/${mine.id}`, 'PATCH', { label: 'البيت', details: 'تجريبي', latitude: point.lat, longitude: point.lng, expectedVersion: v });
    assert.equal((await move(OUTSIDE)).status, 409); assert.equal((await move({ lat: 27.01, lng: 31.01 })).status, 200);
    const check = (actor, id, q) => L.api(actor, `/catalog/regions/${id}/serviceable?${q}`);
    assert.deepEqual((await check(customer, region.id, 'lat=27.01&lng=31.01')).body, { inside: true }); assert.deepEqual((await check(customer, region.id, 'lat=28&lng=32')).body, { inside: false });
    for (const q of ['', 'lat=x&lng=1', 'lat=91&lng=1', 'lat=1', 'lat=1&lng=181', 'lat=1&lng=2&extra=3']) assert.equal((await check(customer, region.id, q)).status, 400, q);
    assert.equal((await check(customer, 'nosuchregion', 'lat=1&lng=1')).status, 404);
    for (const actor of [shop, L.admin, L.support]) assert.equal((await check(actor, region.id, 'lat=1&lng=1')).status, 403);
    assert.equal((await check(null, region.id, 'lat=1&lng=1')).status, 401);
    assert.doesNotMatch(JSON.stringify((await check(customer, region.id, 'lat=27.01&lng=31.01')).body), /coordinates|Polygon/);
    const spammer = await L.user('CUSTOMER'); let limited = 0;
    for (let i = 0; i < 70; i++) if ((await check(spammer, region.id, 'lat=27.01&lng=31.01')).status === 429) limited++;
    assert.ok(limited >= 9, `rate limited after 60 checks (${limited})`);
  });

  it('a saved address may be in any active region; outside all of them is refused', async () => {
    const other = (await L.api(superAdmin, '/regions', 'POST', { name: 'Synthetic second region', slug: `second-${randomUUID().slice(0, 8)}`, reason: 'Synthetic' })).body;
    await L.ok(superAdmin, `/admin/regions/${other.id}/boundary`, 'PUT', { expectedVersion: 0, boundary: square(40, 20, 40.5, 20.5), reason: 'Synthetic far away area' });
    const customer = await L.user('CUSTOMER');
    assert.equal((await address(customer, { lat: 20.1, lng: 40.1 })).status, 201); assert.equal((await address(customer, INSIDE)).status, 201); assert.equal((await address(customer, OUTSIDE)).status, 409);
    assert.deepEqual((await L.api(customer, `/catalog/regions/${other.id}/serviceable?lat=27.01&lng=31.01`)).body, { inside: false }, 'inside region A is not inside region B');
    await L.db.region.update({ where: { id: other.id }, data: { isActive: false } });
    assert.equal((await address(customer, { lat: 20.1, lng: 40.1 })).status, 409, 'an inactive region does not count');
    assert.equal((await L.api(customer, `/catalog/regions/${other.id}/serviceable?lat=20.1&lng=40.1`)).status, 404);
  });

  it('refuses a quote and an order whose destination is outside the area of the cart\'s region', async () => {
    const { customer, cart } = await cartOf();
    const out = await quote(customer, cart, OUTSIDE); assert.equal(out.status, 409); assert.match(out.body.message, /outside the delivery area/);
    assert.equal((await quote(customer, cart, OUTSIDE, '/quotes')).status, 409, 'live quote path');
    assert.equal(await L.db.deliveryQuote.count({ where: { customerId: customer.id } }), 0);
    const good = await quote(customer, cart, INSIDE); assert.equal(good.status, 201);
    const version = (await read(L.admin, region.id)).body.version;
    await L.ok(L.admin, `/admin/regions/${region.id}/boundary`, 'PUT', { expectedVersion: version, boundary: square(31.1, 27.1, 31.2, 27.2), reason: 'Synthetic area moved' });
    const review = await L.ok(customer, `/customer/sandbox-journey/checkout-review?quoteId=${good.body.id}`);
    const checkout = await L.api(customer, '/customer/sandbox-journey/checkout', 'POST', { cartVersion: cart.version, quoteId: good.body.id, reviewVersion: review.reviewVersion, termsVersion: review.termsVersion, consent: true, branches: review.branches.map(b => ({ branchId: b.branchId, mode: 'CUSTOMER_DIRECT', rail: 'SANDBOX_MANUAL', expectedGoodsPiasters: b.goodsPiasters })) });
    assert.equal(checkout.status, 409); assert.match(checkout.body.message, /outside the delivery area/);
    assert.equal(await L.db.order.count({ where: { customerId: customer.id } }), 0);
    await L.ok(L.admin, `/admin/regions/${region.id}/boundary`, 'PUT', { expectedVersion: version + 1, boundary: AREA, reason: 'Synthetic restore' });
    const again = await L.api(customer, '/customer/sandbox-journey/checkout', 'POST', { cartVersion: cart.version, quoteId: good.body.id, reviewVersion: review.reviewVersion, termsVersion: review.termsVersion, consent: true, branches: review.branches.map(b => ({ branchId: b.branchId, mode: 'CUSTOMER_DIRECT', rail: 'SANDBOX_MANUAL', expectedGoodsPiasters: b.goodsPiasters })) });
    assert.equal(again.status, 201, JSON.stringify(again.body));
  });

  it('places branches only inside the boundary and counts the ones left outside', async () => {
    const branch = (latitude, longitude) => ({ regionId: region.id, label: 'فرع', addressText: 'Synthetic branch address', latitude, longitude });
    const refused = await L.api(L.admin, '/vendors', 'POST', { name: 'Synthetic V', category: 'GROCERY', reason: 'Synthetic', branch: branch(OUTSIDE.lat, OUTSIDE.lng) });
    assert.equal(refused.status, 409); assert.match(refused.body.message, /outside the region boundary/);
    const vendor = await L.ok(L.admin, '/vendors', 'POST', { name: 'Synthetic V', category: 'GROCERY', reason: 'Synthetic', branch: branch(INSIDE.lat, INSIDE.lng) });
    const add = (point, actor = L.admin) => L.api(actor, `/vendors/${vendor.id}/branches`, 'POST', { reason: 'Synthetic', branch: branch(point.lat, point.lng) });
    assert.equal((await add(OUTSIDE)).status, 409); assert.equal((await add(INSIDE)).status, 201);
    assert.equal(await L.db.vendorBranch.count({ where: { regionId: region.id, latitude: OUTSIDE.lat } }), 0);
    // The earlier branches (27.001, 31.001) lie outside a moved area; they stay, and the answer says how many.
    const version = (await read(L.admin, region.id)).body.version;
    const moved = await L.ok(L.admin, `/admin/regions/${region.id}/boundary`, 'PUT', { expectedVersion: version, boundary: square(31.005, 27.005, 31.02, 27.02), reason: 'Synthetic tighter' });
    assert.ok(moved.branchesOutside >= 1); assert.equal(await L.db.vendorBranch.count({ where: { regionId: region.id, isActive: false } }), 0);
    const removed = await L.ok(L.admin, `/admin/regions/${region.id}/boundary`, 'PUT', { expectedVersion: moved.version, boundary: null, reason: 'Synthetic removed' });
    assert.equal(removed.branchesOutside, 0); const view = (await read(L.admin, region.id)).body; assert.equal(view.boundary, null); assert.equal(view.history[0].removed, true);
    assert.equal((await add(OUTSIDE)).status, 201, 'no boundary: as before');
    assert.equal(await L.db.auditLog.count({ where: { entityId: region.id, action: 'REGION_BOUNDARY_REMOVED' } }), 1);
  });
});
