// V4 phase 5: a merchant's sales by branch, day and product. Synthetic orders only.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

let L, done, waiting;
const saved = {};
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const report = (actor, query) => L.api(actor, `/merchant/sales-report?${query}`);

describe('Merchant sales report', { concurrency: false }, () => {
  before(async () => {
    for (const name of ['SANDBOX_SETTLEMENTS_ENABLED', 'SANDBOX_SETTLEMENTS_WRITES_ENABLED']) { saved[name] = process.env[name]; process.env[name] = 'true'; }
    L = await openRecoveryLab({ vendors: 3 });
    // One delivered order over shops 0 and 1, two units each; one order at shop 0 that is not delivered.
    const r = await L.rider(); done = await L.order(2, { qty: 2 }); await L.advance(done); await L.assign(done, r); await L.fund(done, r); await L.collect(r, 2); await L.deliver(done, r);
    waiting = await L.order(1, { qty: 5 });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });

  it('counts delivered goods only, for the merchant\'s own branches, by day and product', async () => {
    const shop = L.merchants[0], day = today(), res = await report(shop, `from=${day}&to=${day}&mode=SANDBOX`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body, child = await L.db.vendorOrder.findFirstOrThrow({ where: { orderId: done.id, branchId: L.branches[0].id } });
    assert.deepEqual(body.branches.map(b => b.branchId), [L.branches[0].id], 'only the branch this merchant belongs to');
    assert.deepEqual(body.totals, { orders: 1, units: 2, goodsPiasters: child.itemTotalPiasters }, 'the undelivered order is not counted');
    assert.deepEqual(body.days, [{ day, orders: 1, units: 2, goodsPiasters: child.itemTotalPiasters }]);
    assert.deepEqual(body.products.map(p => [p.name, p.units, p.goodsPiasters]), [['Synthetic product 0', 2, 2 * L.products[0].pricePiasters]]);
    assert.equal(body.productsTruncated, false); assert.equal(body.basis, 'ORDER_DAY_DELIVERED_GOODS');
    const json = JSON.stringify(body);
    for (const leak of ['Synthetic product 1', L.branches[1].id, done.id, 'Synthetic destination', 'deliveryFee', 'commission']) assert.ok(!json.includes(leak), `leaks ${leak}`);
  });

  it('keeps real and test orders apart, and other periods empty', async () => {
    const shop = L.merchants[0], day = today();
    const live = (await report(shop, `from=${day}&to=${day}`)).body;
    assert.deepEqual([live.mode, live.totals.orders, live.days, live.products], ['LIVE', 0, [], []], 'test orders never appear as real sales');
    const old = (await report(shop, 'from=2026-01-01&to=2026-01-31&mode=SANDBOX')).body;
    assert.equal(old.totals.orders, 0);
  });

  it('refuses other roles, foreign branches and bad periods', async () => {
    const day = today();
    for (const actor of [done.customer, L.admin, L.support, await L.rider()]) assert.equal((await report(actor, `from=${day}&to=${day}`)).status, 403);
    assert.equal((await report(L.merchants[0], `from=${day}&to=${day}&branchId=${L.branches[1].id}`)).status, 404, 'a branch of another merchant');
    assert.equal((await report(L.merchants[1], `from=${day}&to=${day}&branchId=${L.branches[1].id}&mode=SANDBOX`)).body.totals.orders, 1);
    for (const bad of ['from=2026-02-30&to=2026-03-01', 'from=2026-03-02&to=2026-03-01', 'from=2026-01-01&to=2026-12-31', `from=${day}&to=${day}&mode=REAL`, `from=${day}`]) assert.equal((await report(L.merchants[0], bad)).status, 400, bad);
  });
  it('lists the products of the shop that are about to run out, lowest first', async () => {
    const [a, b] = L.branches, shop = L.merchantOf(a.id);
    const mine = L.products.find(p => p.branchId === a.id), theirs = L.products.find(p => p.branchId === b.id);
    await L.db.product.update({ where: { id: mine.id }, data: { stockQuantity: 2, isAvailable: true } });
    await L.db.product.update({ where: { id: theirs.id }, data: { stockQuantity: 1, isAvailable: true } });
    const low = await L.ok(shop, '/merchant/low-stock');
    assert.ok(low.some(p => p.id === mine.id && p.stockQuantity === 2));
    assert.ok(!low.some(p => p.id === theirs.id), 'never a product of another shop');
    assert.equal((await L.ok(shop, '/merchant/low-stock?threshold=1')).some(p => p.id === mine.id), false);
    assert.equal((await L.api(shop, '/merchant/low-stock?threshold=-1')).status, 400);
    assert.equal((await L.api(L.admin, '/merchant/low-stock')).status, 403);
  });
});
