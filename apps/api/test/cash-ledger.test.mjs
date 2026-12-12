import '../dist/env.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

/**
 * Migration 20261206003000: the production cash-on-delivery ledger (docs/production/LEDGER.md). The rows are
 * append-only and cannot be deleted, so every test runs inside one transaction that is rolled back at the end, and
 * each refused statement runs inside a savepoint. Nothing is left in the test database.
 */
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl || !new URL(testUrl).pathname.endsWith('_test')) throw new Error('A _test database is required');
const db = new PrismaClient({ datasources: { db: { url: testUrl } } });
after(() => db.$disconnect());

const ROLLBACK = 'ROLLBACK_LEDGER_FIXTURE';
const phone = () => '+1996' + String(BigInt('0x' + randomBytes(5).toString('hex'))).padStart(10, '0').slice(-10);
const message = error => `${error?.meta?.message ?? ''} ${error?.message ?? ''} ${error?.meta?.code ?? ''}`;

/** Runs `body` with fresh fixtures in a transaction that never commits. */
async function inRolledBackTransaction(body) {
  await db.$transaction(async tx => {
    const name = `ledger-${randomUUID()}`;
    const user = role => tx.user.create({ data: { phone: phone(), displayName: name, passwordHash: 'NO_LOGIN_SYNTHETIC_FIXTURE', role } });
    const region = await tx.region.create({ data: { name, slug: name } });
    const [customer, otherCustomer, riderUser, merchantUser, staff] = await Promise.all([user('CUSTOMER'), user('CUSTOMER'), user('RIDER'), user('MERCHANT'), user('SUPPORT')]);
    const rider = await tx.rider.create({ data: { userId: riderUser.id, regionId: region.id, vehicleType: 'MOTORCYCLE' } });
    const vendor = await tx.vendor.create({ data: { name, category: 'GROCERY', branches: { create: ['A', 'B', 'C'].map((label, i) => ({ regionId: region.id, label: `Synthetic ${label}`, addressText: 'Synthetic', latitude: 27 + i / 1000, longitude: 31 })) } }, include: { branches: { orderBy: { label: 'asc' } } } });
    const place = { destinationText: 'Synthetic ledger fixture', destinationLat: 27, destinationLng: 31 };
    const order = async (data = {}, branches = vendor.branches) => {
      const o = await tx.order.create({ data: { regionId: region.id, customerId: customer.id, idempotencyKey: randomUUID(), ...place, ...data } });
      const shops = [];
      for (const b of branches) shops.push(await tx.vendorOrder.create({ data: { orderId: o.id, branchId: b.id, itemTotalPiasters: 0 } }));
      return { order: o, shops };
    };
    const entry = data => tx.cashLedgerEntry.create({ data: { riderId: rider.id, actorId: riderUser.id, actorRole: 'RIDER', occurredAt: new Date(), idempotencyKey: randomUUID(), ...data } });
    const refused = async (attempt, pattern, label) => {
      await tx.$executeRawUnsafe('SAVEPOINT attempt');
      try { await attempt(); } catch (error) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT attempt');
        assert.match(message(error), pattern, label); return;
      }
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT attempt');
      assert.fail(`${label}: accepted`);
    };
    const position = async () => {
      const [row] = await tx.$queryRawUnsafe('SELECT * FROM tayarak_cash_ledger_rider_position($1)', rider.id);
      return Object.fromEntries(Object.entries(row).map(([k, v]) => [k.replace(/_piasters$/, ''), Number(v)]));
    };
    await body({ tx, customer, otherCustomer, rider, riderUser, merchantUser, staff, branches: vendor.branches, order, entry, refused, position });
    throw new Error(ROLLBACK);
  }, { timeout: 60_000 }).catch(error => { if (error?.message !== ROLLBACK) throw error; });
}

test('each kind records with its own parties, in whole positive Egyptian piasters', () => inRolledBackTransaction(async ({ customer, staff, branches, order, entry, refused }) => {
  const { order: o, shops: [a, b] } = await order();
  const goods = { orderId: o.id, vendorOrderId: a.id };
  await entry({ kind: 'MERCHANT_GOODS_PAYMENT', ...goods, branchId: branches[0].id, amountPiasters: 20000, evidenceReference: 'shop receipt 17' });
  await entry({ kind: 'MERCHANT_GOODS_REFUND', ...goods, branchId: branches[0].id, amountPiasters: 5000 });
  await entry({ kind: 'CUSTOMER_GOODS_COLLECTION', ...goods, customerId: customer.id, amountPiasters: 20000 });
  await entry({ kind: 'CUSTOMER_FEE_COLLECTION', orderId: o.id, customerId: customer.id, amountPiasters: 6000 });
  await entry({ kind: 'RIDER_COMMISSION_ACCRUAL', orderId: o.id, amountPiasters: 1200 });
  const paid = await entry({ kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 1200, actorId: staff.id, actorRole: 'SUPPORT', evidenceReference: 'cash desk 4' });
  assert.equal(paid.currency, 'EGP');

  const money = /CashLedgerEntry_money_valid|check constraint/i, parties = /CashLedgerEntry_parties_by_kind|check constraint/i;
  await refused(() => entry({ kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 0 }), money, 'zero amount');
  await refused(() => entry({ kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: -500 }), money, 'negative amount');
  await refused(() => entry({ kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 500, currency: 'USD' }), money, 'another currency');
  await refused(() => entry({ kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 500, actorRole: ' ' }), money, 'no actor role');
  await refused(() => entry({ kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 500, orderId: o.id }), parties, 'commission payment tied to an order');
  // Shop order b has no rows yet, so the shape check is what refuses these (a already has its live rows).
  const fresh = { orderId: o.id, vendorOrderId: b.id };
  await refused(() => entry({ kind: 'MERCHANT_GOODS_PAYMENT', ...fresh, amountPiasters: 500 }), parties, 'shop payment without the shop');
  await refused(() => entry({ kind: 'CUSTOMER_GOODS_COLLECTION', ...fresh, customerId: customer.id, branchId: branches[1].id, amountPiasters: 500 }), parties, 'customer goods naming a shop');
  await refused(() => entry({ kind: 'CUSTOMER_FEE_COLLECTION', ...fresh, customerId: customer.id, amountPiasters: 500 }), parties, 'fee tied to one shop order');
  const { order: blank } = await order({}, []);
  await refused(() => entry({ kind: 'RIDER_COMMISSION_ACCRUAL', orderId: blank.id, customerId: customer.id, amountPiasters: 500 }), parties, 'accrual naming the customer');
  await refused(() => entry({ kind: 'REVERSAL', amountPiasters: 500 }), parties, 'reversal of nothing');
}));

test('parties must match the order: its customer, its shop orders, their branches', () => inRolledBackTransaction(async ({ otherCustomer, branches, order, entry, refused }) => {
  const { order: o, shops: [a] } = await order();
  const { order: other, shops: [foreign] } = await order();
  await refused(() => entry({ kind: 'CUSTOMER_FEE_COLLECTION', orderId: o.id, customerId: otherCustomer.id, amountPiasters: 6000 }), /order's customer/, 'another customer');
  await refused(() => entry({ kind: 'MERCHANT_GOODS_PAYMENT', orderId: o.id, vendorOrderId: foreign.id, branchId: branches[0].id, amountPiasters: 100 }), /belong to the order/, 'shop order of another order');
  await refused(() => entry({ kind: 'MERCHANT_GOODS_PAYMENT', orderId: o.id, vendorOrderId: a.id, branchId: branches[1].id, amountPiasters: 100 }), /shop order's branch/, 'another branch');
  assert.ok(other.id);
}));

test('only real orders carry ledger rows, and a recorded order keeps its facts', () => inRolledBackTransaction(async ({ tx, customer, otherCustomer, branches, order, entry, refused }) => {
  const { order: synthetic } = await order({ isSandbox: true }, []);
  await refused(() => entry({ kind: 'RIDER_COMMISSION_ACCRUAL', orderId: synthetic.id, amountPiasters: 100 }), /real orders only/, 'sandbox order');

  const { order: o, shops: [a] } = await order();
  await entry({ kind: 'MERCHANT_GOODS_PAYMENT', orderId: o.id, vendorOrderId: a.id, branchId: branches[0].id, amountPiasters: 100 });
  await refused(() => tx.order.update({ where: { id: o.id }, data: { isSandbox: true } }), /sandbox flag and customer cannot change/, 'turn into a sandbox order');
  await refused(() => tx.order.update({ where: { id: o.id }, data: { customerId: otherCustomer.id } }), /sandbox flag and customer cannot change/, 'change customer');
  await refused(() => tx.vendorOrder.update({ where: { id: a.id }, data: { branchId: branches[2].id } }), /order and branch cannot change/, 'move the shop order');
  // Other changes to the order still work.
  await tx.order.update({ where: { id: o.id }, data: { destinationText: 'Updated landmark' } });
  assert.equal(customer.role, 'CUSTOMER');
}));

test('ledger rows cannot be changed, deleted or truncated, even by the table owner', () => inRolledBackTransaction(async ({ tx, merchantUser, branches, order, entry, refused }) => {
  const { order: o, shops: [a] } = await order();
  const row = await entry({ kind: 'MERCHANT_GOODS_PAYMENT', orderId: o.id, vendorOrderId: a.id, branchId: branches[0].id, amountPiasters: 100 });
  const answer = await tx.cashLedgerAcknowledgement.create({ data: { entryId: row.id, answer: 'CONFIRMED', actorId: merchantUser.id, actorRole: 'MERCHANT', idempotencyKey: randomUUID() } });
  const appendOnly = /append-only/;
  await refused(() => tx.cashLedgerEntry.update({ where: { id: row.id }, data: { amountPiasters: 1 } }), appendOnly, 'update entry');
  await refused(() => tx.cashLedgerEntry.delete({ where: { id: row.id } }), appendOnly, 'delete entry');
  await refused(() => tx.$executeRawUnsafe('TRUNCATE "CashLedgerEntry" CASCADE'), appendOnly, 'truncate entries');
  await refused(() => tx.cashLedgerAcknowledgement.update({ where: { id: answer.id }, data: { answer: 'DISPUTED' } }), appendOnly, 'update answer');
  await refused(() => tx.cashLedgerAcknowledgement.delete({ where: { id: answer.id } }), appendOnly, 'delete answer');
  await refused(() => tx.$executeRawUnsafe('TRUNCATE "CashLedgerAcknowledgement"'), appendOnly, 'truncate answers');
  await refused(() => tx.vendorOrder.delete({ where: { id: a.id } }), /foreign key|Foreign key|P2003|violates/i, 'delete the shop order under a ledger row');
}));

test('one live row per subject; a reversal cancels exactly one row, then the corrected row follows', () => inRolledBackTransaction(async ({ customer, staff, order, entry, refused }) => {
  const { order: o } = await order();
  const first = await entry({ kind: 'RIDER_COMMISSION_ACCRUAL', orderId: o.id, amountPiasters: 1200 });
  const oneLive = /Only one live RIDER_COMMISSION_ACCRUAL per subject/;
  await refused(() => entry({ kind: 'RIDER_COMMISSION_ACCRUAL', orderId: o.id, amountPiasters: 1200 }), oneLive, 'duplicate accrual');
  await refused(() => entry({ kind: 'RIDER_COMMISSION_ACCRUAL', orderId: o.id, amountPiasters: 1000, revision: 2 }), oneLive, 'revision 2 before reversing revision 1');

  const sameAs = /same parties and amount/;
  await refused(() => entry({ kind: 'REVERSAL', reversalOfId: first.id, orderId: o.id, amountPiasters: 1000, actorId: staff.id, actorRole: 'SUPPORT' }), sameAs, 'partial reversal');
  await refused(() => entry({ kind: 'REVERSAL', reversalOfId: first.id, amountPiasters: 1200, actorId: staff.id, actorRole: 'SUPPORT' }), sameAs, 'reversal without the order');
  const reversal = await entry({ kind: 'REVERSAL', reversalOfId: first.id, orderId: o.id, amountPiasters: 1200, actorId: staff.id, actorRole: 'SUPPORT', note: 'wrong tariff' });
  await refused(() => entry({ kind: 'REVERSAL', reversalOfId: first.id, orderId: o.id, amountPiasters: 1200 }), /reversalOfId|Unique constraint|P2002/, 'second reversal of the same row');
  await refused(() => entry({ kind: 'REVERSAL', reversalOfId: reversal.id, orderId: o.id, amountPiasters: 1200 }), /cannot be reversed/, 'reversal of a reversal');

  await refused(() => entry({ kind: 'RIDER_COMMISSION_ACCRUAL', orderId: o.id, amountPiasters: 1000, revision: 3 }), oneLive, 'skipped revision');
  const corrected = await entry({ kind: 'RIDER_COMMISSION_ACCRUAL', orderId: o.id, amountPiasters: 1000, revision: 2 });
  assert.equal(corrected.revision, 2);
  // Subjects are separate: the fee collection on the same order is its own row; commission payments repeat freely.
  await entry({ kind: 'CUSTOMER_FEE_COLLECTION', orderId: o.id, customerId: customer.id, amountPiasters: 6000 });
  await entry({ kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 500 });
  await entry({ kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 500 });
}));

test('answers come from the other party, once, for shop money and commission payments only', () => inRolledBackTransaction(async ({ tx, customer, riderUser, merchantUser, staff, branches, order, entry, refused }) => {
  const { order: o, shops: [a] } = await order();
  const payment = await entry({ kind: 'MERCHANT_GOODS_PAYMENT', orderId: o.id, vendorOrderId: a.id, branchId: branches[0].id, amountPiasters: 20000 });
  const answer = (row, actor, data = {}) => tx.cashLedgerAcknowledgement.create({ data: { entryId: row.id, answer: 'CONFIRMED', actorId: actor.id, actorRole: actor.role, idempotencyKey: randomUUID(), ...data } });
  await refused(() => answer(payment, riderUser), /answered by the other party/, 'the Rider confirms their own payment');
  await answer(payment, merchantUser, { answer: 'DISPUTED', note: 'received 150 EGP, not 200' });
  await refused(() => answer(payment, merchantUser), /entryId|Unique constraint|P2002/, 'a second answer');
  const fee = await entry({ kind: 'CUSTOMER_FEE_COLLECTION', orderId: o.id, customerId: customer.id, amountPiasters: 6000 });
  await refused(() => answer(fee, staff), /Only shop payments, shop refunds, refunds to customers, reimbursements and payments to the platform are answered/, 'answer to a customer collection');
  const remittance = await entry({ kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 1200 });
  await answer(remittance, staff);
}));

test('a Rider position follows the documented example (Scenario A) and its corrections', () => inRolledBackTransaction(async ({ customer, staff, branches, order, entry, position }) => {
  // docs/SETTLEMENTS_AND_RETURNS.md, Scenario A, illustrative figures only: three shops, a 60 EGP fee, 20% commission.
  const { order: o, shops } = await order();
  const goods = [20000, 15000, 10000];
  for (const [i, shop] of shops.entries()) await entry({ kind: 'MERCHANT_GOODS_PAYMENT', orderId: o.id, vendorOrderId: shop.id, branchId: branches[i].id, amountPiasters: goods[i] });
  for (const [i, shop] of shops.entries()) await entry({ kind: 'CUSTOMER_GOODS_COLLECTION', orderId: o.id, vendorOrderId: shop.id, customerId: customer.id, amountPiasters: goods[i] });
  const fee = await entry({ kind: 'CUSTOMER_FEE_COLLECTION', orderId: o.id, customerId: customer.id, amountPiasters: 6000 });
  await entry({ kind: 'RIDER_COMMISSION_ACCRUAL', orderId: o.id, amountPiasters: 1200 });
  assert.deepEqual(await position(), { goods_paid_to_shops: 45000, goods_refunded_by_shops: 0, goods_collected: 45000, fees_collected: 6000, commission_accrued: 1200, commission_paid: 0, net_cash: 6000, commission_outstanding: 1200,
    refusals_reimbursed: 0, fault_charges: 0, charges_paid: 0, charges_outstanding: 0 });

  await entry({ kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 1200, actorId: staff.id, actorRole: 'SUPPORT' });
  const settled = await position();
  assert.equal(settled.net_cash, 4800, 'the Rider keeps 48 EGP of delivery earnings');
  assert.equal(settled.commission_outstanding, 0);

  // A fee recorded by mistake is reversed: the collection leaves the totals, the commission stays until it is reversed too.
  await entry({ kind: 'REVERSAL', reversalOfId: fee.id, orderId: o.id, customerId: customer.id, amountPiasters: 6000, actorId: staff.id, actorRole: 'SUPPORT' });
  const corrected = await position();
  assert.equal(corrected.fees_collected, 0);
  assert.equal(corrected.net_cash, -1200);
}));
