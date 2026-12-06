import '../dist/env.js';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

/**
 * Migration 20261206001000: sandbox rows only in a _test database, the synthetic completion rule only on synthetic
 * orders, and the money rules on orders. Database-level, so each check talks to PostgreSQL directly.
 */
const development = process.env.DATABASE_URL, testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl || !new URL(testUrl).pathname.endsWith('_test') || !development || new URL(development).pathname.endsWith('_test')) throw new Error('A _test database and a separate development database are required');
const db = new PrismaClient({ datasources: { db: { url: testUrl } } });
const dev = new PrismaClient({ datasources: { db: { url: development } } });
const name = `integrity-${randomUUID()}`, orders = [];
let region, customer, branch, second, vendor;

const phone = () => '+1997' + String(BigInt('0x' + randomBytes(5).toString('hex'))).padStart(10, '0').slice(-10);
const place = { destinationText: 'Synthetic integrity fixture', destinationLat: 27, destinationLng: 31 };
async function order(data = {}, client = db) {
  const row = await client.order.create({ data: { regionId: region.id, customerId: customer.id, idempotencyKey: randomUUID(), ...place, ...data } });
  orders.push(row.id); return row;
}
/** An order and its shop orders, written together as the checkout does. */
async function orderWithShop(total, data = {}, shop = {}) {
  const row = await db.$transaction(async tx => {
    const o = await tx.order.create({ data: { regionId: region.id, customerId: customer.id, idempotencyKey: randomUUID(), productsTotalPiasters: total, ...place, ...data } });
    const v = await tx.vendorOrder.create({ data: { orderId: o.id, branchId: branch.id, itemTotalPiasters: total, ...shop } });
    return { order: o, shop: v };
  });
  orders.push(row.order.id); return row;
}
const refused = async (promise, pattern, label) => {
  await assert.rejects(promise, error => pattern.test(`${error?.meta?.message ?? ''} ${error?.message ?? ''} ${error?.meta?.code ?? ''}`), label);
};

before(async () => {
  region = await db.region.create({ data: { name, slug: name } });
  customer = await db.user.create({ data: { phone: phone(), displayName: name, passwordHash: 'NO_LOGIN_SYNTHETIC_FIXTURE', role: 'CUSTOMER' } });
  vendor = await db.vendor.create({ data: { name, category: 'GROCERY', branches: { create: [{ regionId: region.id, label: 'Synthetic branch', addressText: 'Synthetic', latitude: 27, longitude: 31 }, { regionId: region.id, label: 'Synthetic second branch', addressText: 'Synthetic', latitude: 27.001, longitude: 31.001 }] } }, include: { branches: { orderBy: { label: 'asc' } } } });
  [branch, second] = vendor.branches;
});
after(async () => {
  await db.$transaction([db.vendorOrder.deleteMany({ where: { orderId: { in: orders } } }), db.order.deleteMany({ where: { id: { in: orders } } })]);
  await db.vendorBranch.deleteMany({ where: { vendorId: vendor?.id } }); await db.vendor.deleteMany({ where: { id: vendor?.id } });
  await db.user.deleteMany({ where: { id: customer?.id } }); await db.region.deleteMany({ where: { id: region?.id } });
  await db.$disconnect(); await dev.$disconnect();
});

test('sandbox rows exist only in a _test database; every Sandbox table is guarded', async () => {
  // The development database is not a test database: a synthetic order cannot be created there, even by its owner.
  const devRegion = await dev.region.findFirst();
  await dev.$transaction(async tx => {
    const r = devRegion ?? await tx.region.create({ data: { name, slug: name } });
    const u = await tx.user.create({ data: { phone: phone(), displayName: name, passwordHash: 'NO_LOGIN_SYNTHETIC_FIXTURE', role: 'CUSTOMER' } });
    await refused(tx.order.create({ data: { regionId: r.id, customerId: u.id, idempotencyKey: randomUUID(), isSandbox: true, ...place } }), /Sandbox rows are allowed only in a _test database/, 'sandbox order in development');
    throw new Error('ROLLBACK_FIXTURE'); // leave nothing behind in the development database
  }).catch(error => { if (error?.message !== 'ROLLBACK_FIXTURE') throw error; });
  assert.equal(await dev.order.count({ where: { isSandbox: true } }), 0);
  for (const client of [db, dev]) {
    const missing = await client.$queryRawUnsafe(`SELECT t.tablename FROM pg_tables t WHERE t.schemaname = current_schema() AND t.tablename LIKE 'Sandbox%'
      AND NOT EXISTS (SELECT 1 FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = t.schemaname AND c.relname = t.tablename AND g.tgname = 'sandbox_row_database_guard')`);
    assert.deepEqual(missing, [], 'every Sandbox table has the database guard');
  }
  // A real insert into a Sandbox table: in development the guard refuses it; in the test database the guard lets it
  // through (it fails later, on the empty row, for an unrelated reason). Pick a table where the guard runs first.
  const [first] = await db.$queryRawUnsafe(`SELECT c.relname AS t FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relname LIKE 'Sandbox%' AND NOT g.tgisinternal AND (g.tgtype & 2) = 2 AND (g.tgtype & 4) = 4
    GROUP BY c.relname HAVING min(g.tgname) = 'sandbox_row_database_guard' ORDER BY 1 LIMIT 1`);
  assert.ok(first, 'a Sandbox table whose first BEFORE INSERT trigger is the guard');
  await refused(dev.$executeRawUnsafe(`INSERT INTO "${first.t}" DEFAULT VALUES`), /Sandbox rows are allowed only in a _test database/, `development insert into ${first.t}`);
  await assert.rejects(db.$executeRawUnsafe(`INSERT INTO "${first.t}" DEFAULT VALUES`), error => !/Sandbox rows are allowed only|has no field/.test(`${error?.meta?.message ?? ''} ${error?.message}`), `test insert into ${first.t} passes the guard`);

  // In the test database synthetic orders still work, and a real order cannot be turned into one elsewhere.
  const synthetic = await order({ isSandbox: true });
  assert.equal(synthetic.isSandbox, true);
});

test('a real shop order can be delivered; a synthetic one still needs its audited completion; nothing leaves DELIVERED', async () => {
  const { shop } = await orderWithShop(500, {}, { status: 'PICKED_UP', version: 3 });
  const delivered = await db.vendorOrder.update({ where: { id: shop.id }, data: { status: 'DELIVERED', version: 4 } });
  assert.equal(delivered.status, 'DELIVERED');
  await refused(db.vendorOrder.update({ where: { id: shop.id }, data: { status: 'PICKED_UP', version: 5 } }), /Completed vendor history requires audited resolution/, 'leave DELIVERED');

  const { shop: sandboxShop } = await orderWithShop(700, { isSandbox: true }, { status: 'PICKED_UP', version: 3 });
  await refused(db.vendorOrder.update({ where: { id: sandboxShop.id }, data: { status: 'DELIVERED', version: 4 } }), /requires current audited synthetic completion/, 'synthetic without completion');
});

test('order money is never negative and commission is part of the delivery fee', async () => {
  for (const [data, label] of [[{ productsTotalPiasters: -1 }, 'negative goods'], [{ deliveryFeePiasters: -1 }, 'negative fee'], [{ deliveryFeePiasters: 100, commissionPiasters: 101 }, 'commission above fee'],
    [{ commissionPiasters: -1 }, 'negative commission'], [{ commissionBpsSnapshot: 10001 }, 'rate above 100%'], [{ routeMeters: -5 }, 'negative distance']])
    await refused(order(data), /Order_money_valid|23514|check constraint/i, label);
  const ok = await order({ deliveryFeePiasters: 1500, commissionPiasters: 300, commissionBpsSnapshot: 2000, routeMeters: 4200 });
  assert.equal(ok.commissionPiasters, 300);
  const real = await order();
  await refused(db.vendorOrder.create({ data: { orderId: real.id, branchId: branch.id, itemTotalPiasters: -10 } }), /VendorOrder_money_valid|check constraint/i, 'negative shop total');
  const [valid] = await db.$queryRawUnsafe(`SELECT bool_and(convalidated) AS v FROM pg_constraint WHERE conname IN ('Order_money_valid', 'VendorOrder_money_valid')`);
  assert.equal(valid.v, true, 'both checks were validated against existing rows');
});

test('an order goods total equals the sum of its shop orders when the transaction commits', async () => {
  // Written in either order inside one transaction: checked at commit.
  const together = await db.$transaction(async tx => {
    const o = await tx.order.create({ data: { regionId: region.id, customerId: customer.id, idempotencyKey: randomUUID(), productsTotalPiasters: 900, ...place } });
    await tx.vendorOrder.create({ data: { orderId: o.id, branchId: branch.id, itemTotalPiasters: 400 } });
    await tx.vendorOrder.create({ data: { orderId: o.id, branchId: second.id, itemTotalPiasters: 500 } });
    return o;
  });
  orders.push(together.id);
  await refused(db.$transaction(async tx => {
    const o = await tx.order.create({ data: { regionId: region.id, customerId: customer.id, idempotencyKey: randomUUID(), productsTotalPiasters: 900, ...place } });
    await tx.vendorOrder.create({ data: { orderId: o.id, branchId: branch.id, itemTotalPiasters: 400 } });
  }), /Order goods total must equal the sum of its shop orders/, 'short by one shop');
  await refused(db.order.update({ where: { id: together.id }, data: { productsTotalPiasters: 901 } }), /Order goods total must equal/, 'total changed alone');
  const [shop] = await db.vendorOrder.findMany({ where: { orderId: together.id }, orderBy: { itemTotalPiasters: 'asc' } });
  await refused(db.vendorOrder.update({ where: { id: shop.id }, data: { itemTotalPiasters: 401 } }), /Order goods total must equal/, 'shop total changed alone');
  await db.$transaction(async tx => {
    await tx.vendorOrder.update({ where: { id: shop.id }, data: { itemTotalPiasters: 401 } });
    await tx.order.update({ where: { id: together.id }, data: { productsTotalPiasters: 901 } });
  });
  assert.equal((await db.order.findUniqueOrThrow({ where: { id: together.id } })).productsTotalPiasters, 901);
  const empty = await order(); assert.equal(empty.productsTotalPiasters, 0);
  await refused(order({ productsTotalPiasters: 50 }), /Order goods total must equal/, 'total without shops');
});
