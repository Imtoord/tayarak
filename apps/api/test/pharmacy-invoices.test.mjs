import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { RoadRouting } from '../dist/logistics/routing.js';
import { fakePushOutbox, sendPendingPushes } from '../dist/notifications/push.js';
import { hashPassword } from '../dist/identity/password.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// A pharmacy's numbered invoice, ordered from the normal cart beside another shop (owner, 31 December 2026;
// docs/production/PHARMACY_INVOICES.md). Closed by default; synthetic medicines only.
const set = { LIVE_CHAT_ENABLED: 'true', PUSH_PROVIDER: 'fake', LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '20', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = [...Object.keys(set), 'LIVE_COD_REGIONS', 'PHARMACY_INVOICES_ENABLED'], saved = {};
const medicine = 'دواء تجريبي أ', second = 'دواء تجريبي ب', missing = 'دواء تجريبي ج';
const lines = [{ name: medicine, qty: 2, unitPricePiasters: 4500 }, { name: second, qty: 1, unitPricePiasters: 9500, substitute: true }, { name: missing, unavailable: true }];
let L, superAdmin, pharmacy, pharmacist, otherPharmacist, grocer;

describe('Pharmacy invoices', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, set, { LIVE_COD_REGIONS: L.region.id });
    delete process.env.PHARMACY_INVOICES_ENABLED;
    superAdmin = await L.user('SUPER_ADMIN');
    const branch = async (name, i) => {
      const vendor = await L.db.vendor.create({ data: { name, category: 'PHARMACY' } });
      const b = await L.db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: L.region.id, label: `${name} branch`, addressText: 'Synthetic pharmacy address', latitude: 27.002 + i * .001, longitude: 31.002, readyInSeconds: 0 } });
      const m = await L.user('MERCHANT', `${name} pharmacist`);
      await L.db.branchMembership.create({ data: { userId: m.id, branchId: b.id } });
      return [b, m];
    };
    [pharmacy, pharmacist] = await branch('Synthetic pharmacy', 0);
    [, otherPharmacist] = await branch('Synthetic other pharmacy', 1);
    grocer = L.merchantOf(L.branches[0].id);
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const service = async name => (await L.ok(superAdmin, '/admin/rollout')).regions.find(r => r.id === L.region.id).services.find(s => s.service === name);
  const toggle = async (name, enabled) => L.ok(superAdmin, `/admin/regions/${L.region.id}/services/${name}`, 'PUT', { enabled, reason: 'Synthetic invoice rollout', expectedVersion: (await service(name)).switch.version });
  const talk = async (customer) => (customer ??= await L.user('CUSTOMER'), { customer, chat: (await L.ok(customer, '/pharmacy-chats', 'POST', { branchId: pharmacy.id })).id });
  const send = (chat, body = {}, actor = pharmacist, key) => L.api(actor, `/pharmacy-chats/${chat}/invoices`, 'POST', { lines, confirmed: true, ...body }, key);
  /** A customer with an invoice of 185.00. */
  async function invoiced(body) { const t = await talk(), r = await send(t.chat, body); assert.equal(r.status, 201, JSON.stringify(r.body)); return { ...t, invoice: r.body }; }
  const openCart = customer => L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
  const put = (customer, id, cart, inCart = true) => L.api(customer, `/cart/invoices/${id}`, 'PUT', { inCart, expectedVersion: cart.version });
  const place = { vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic home', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true };
  const quote = (customer, cart) => L.api(customer, '/quotes', 'POST', { cartVersion: cart.version, ...place });
  /** The invoice and one grocery product in one cart, ordered. */
  async function mixed() {
    const t = await invoiced();
    let cart = await openCart(t.customer);
    cart = await L.ok(t.customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    cart = (await put(t.customer, t.invoice.id, cart)).body;
    const q = await quote(t.customer, cart); assert.equal(q.status, 201, JSON.stringify(q.body));
    const order = await L.ok(t.customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: q.body.id });
    return { ...t, cart, quote: q.body, order };
  }
  const parts = async id => { const rows = await L.db.vendorOrder.findMany({ where: { orderId: id } }); return { rx: rows.find(v => v.branchId === pharmacy.id), shop: rows.find(v => v.branchId !== pharmacy.id) }; };
  const step = async (actor, id, status) => L.ok(actor, `/vendor-orders/${id}/status`, 'PATCH', { status, expectedVersion: (await L.db.vendorOrder.findUniqueOrThrow({ where: { id } })).version, reason: 'Synthetic preparation' });
  const get = (actor, id) => L.api(actor, `/pharmacy-invoices/${id}`);

  it('is closed by default: the server setting, then the region switch, then what it works inside', async () => {
    await toggle('PHARMACY_CHAT', true);
    const t = await talk();
    let s = await service('PHARMACY_INVOICES');
    assert.deepEqual([s.closedByDefault, s.open, s.closedBy], [true, false, 'NOT_IN_SERVER_SETTINGS']);
    assert.equal((await send(t.chat)).status, 503);
    await toggle('PHARMACY_INVOICES', true);
    assert.equal((await send(t.chat)).status, 503, 'the switch alone opens nothing');
    process.env.PHARMACY_INVOICES_ENABLED = 'true';
    await toggle('PHARMACY_INVOICES', false);
    s = await service('PHARMACY_INVOICES');
    assert.deepEqual([s.open, s.closedBy], [false, 'STAFF_SWITCH']);
    assert.equal((await send(t.chat)).status, 503);
    let history = await L.ok(t.customer, `/pharmacy-chats/${t.chat}/chat`);
    assert.equal(history.invoicesOpen, false); assert.match(history.note, /مش طلب دوا/);
    await toggle('PHARMACY_INVOICES', true);
    assert.equal((await service('PHARMACY_INVOICES')).open, true);
    for (const parent of ['PHARMACY_CHAT', 'SHOP_ORDERS', 'CHAT']) {
      await toggle(parent, false);
      assert.equal((await service('PHARMACY_INVOICES')).closedBy, 'PARENT_CLOSED', parent);
      assert.equal((await send(t.chat)).status, 503, parent);
      await toggle(parent, true);
    }
    history = await L.ok(t.customer, `/pharmacy-chats/${t.chat}/chat`);
    assert.equal(history.invoicesOpen, true); assert.match(history.note, /فاتورة/);
    assert.equal((await L.ok(t.customer, `/pharmacy-chats/pharmacies?regionId=${L.region.id}`)).invoicesOpen, true);
  });

  it('checks what the pharmacist writes', async () => {
    const { chat } = await talk();
    for (const [body, why] of [
      [{ confirmed: false }, 'the prescription must be confirmed'], [{ lines: [] }, 'empty'], [{ lines: [{ name: missing, unavailable: true }] }, 'nothing available'],
      [{ lines: [{ name: ' ', qty: 1, unitPricePiasters: 1 }] }, 'no name'], [{ lines: [{ name: medicine, qty: 1, unitPricePiasters: 0 }] }, 'no price'], [{ lines: [{ name: medicine, qty: 1 }] }, 'price missing'],
      [{ lines: [{ name: medicine, qty: 0, unitPricePiasters: 1 }] }, 'no quantity'], [{ lines: [{ name: medicine, qty: 101, unitPricePiasters: 1 }] }, 'too many'], [{ lines: [{ name: medicine, qty: 1, unitPricePiasters: 1.5 }] }, 'half a piaster'],
      [{ lines: [{ name: medicine, unavailable: true, unitPricePiasters: 5 }, ...lines] }, 'a price on a missing one'], [{ lines: Array.from({ length: 31 }, () => lines[0]) }, 'more than 30'],
      [{ lines: [{ name: 'ترامادول 50', qty: 1, unitPricePiasters: 100 }] }, 'a controlled drug'], [{ lines: [{ ...lines[0], total: 1 }] }, 'an unknown field'],
    ]) assert.equal((await send(chat, body)).status, 400, why);
    const dear = await send(chat, { lines: [{ name: medicine, qty: 1, unitPricePiasters: 1000001 }] });
    assert.equal(dear.status, 409); assert.match(dear.body.message, /cash-on-delivery limit/);
    assert.equal(await L.db.pharmacyInvoice.count({ where: { conversationId: chat } }), 0);
  });

  it('the pharmacist sends it once; only its customer and its pharmacy ever read it', async () => {
    const t = await talk(), key = randomUUID();
    const sent = await send(t.chat, { note: 'بعد الأكل' }, pharmacist, key);
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.match(sent.body.number, /^RX-\d{6}$/); assert.equal(sent.body.totalPiasters, 18500);
    assert.deepEqual((await send(t.chat, { note: 'بعد الأكل' }, pharmacist, key)).body, sent.body, 'a double tap is one invoice');
    const seen = (await get(t.customer, sent.body.id)).body;
    assert.deepEqual([seen.state, seen.totalPiasters, seen.inCart, seen.note, seen.lines.length], ['WAITING', 18500, false, 'بعد الأكل', 3]);
    assert.deepEqual(seen.lines[2], { name: missing, qty: 1, unitPricePiasters: 0, totalPiasters: 0, substitute: false, unavailable: true });
    const theirs = (await get(pharmacist, sent.body.id)).body;
    assert.equal(theirs.customerName, t.customer.displayName); assert.equal('inCart' in theirs, false, 'the pharmacy is not told what is in a cart');
    const history = await L.ok(t.customer, `/pharmacy-chats/${t.chat}/chat`), message = history.items.at(-1);
    assert.deepEqual([message.kind, message.body, message.invoice.number], ['INVOICE', `فاتورة رقم ${sent.body.number}`, sent.body.number]);
    // Typed by hand, in Arabic digits, with or without the letters.
    const digits = sent.body.number.slice(3), arabic = digits.replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
    for (const typed of [digits, arabic, `rx ${digits}`, sent.body.number]) assert.equal((await L.ok(t.customer, `/pharmacy-invoices/number/${encodeURIComponent(typed)}`)).id, sent.body.id, typed);
    const stranger = await L.user('CUSTOMER'), rider = await L.rider();
    assert.equal((await L.api(stranger, `/pharmacy-invoices/number/${digits}`)).status, 404, 'for anybody else there is no such number');
    for (const actor of [stranger, otherPharmacist, grocer, rider, L.admin, L.support, superAdmin]) assert.equal((await get(actor, sent.body.id)).status, 404, `${actor.role} cannot read it`);
    for (const actor of [otherPharmacist, grocer]) { assert.equal((await send(t.chat, {}, actor)).status, 404); assert.equal((await L.ok(actor, '/pharmacy-invoices')).items.length, 0); }
    assert.equal((await send(t.chat, {}, t.customer)).status, 403);
    const cart = await openCart(stranger);
    assert.equal((await put(stranger, sent.body.id, cart)).status, 404, 'nor put it in their cart');
    assert.equal((await L.ok(pharmacist, '/pharmacy-invoices?status=SENT')).items.some(i => i.id === sent.body.id), true);
    // Told without a medicine, a number of money or a name; and none of them in the audit log or the receipts.
    await L.db.deviceToken.create({ data: { userId: t.customer.id, token: 'synthetic-invoice-device-' + randomUUID(), platform: 'ANDROID' } });
    fakePushOutbox.length = 0; await sendPendingPushes(L.db);
    assert.ok(fakePushOutbox.some(m => m.data.pharmacyChatId === t.chat));
    const kept = JSON.stringify([fakePushOutbox, await L.db.auditLog.findMany({ where: { actorId: pharmacist.id } }), (await L.db.mutationReceipt.findMany({ where: { actorId: { in: [pharmacist.id, t.customer.id] } } })).map(r => r.result)]);
    assert.ok(!kept.includes('دواء تجريبي'), 'no medicine name outside the invoice');
  });

  it('one cart, one order, one Rider, one delivery fee: the pharmacy beside another shop, from cart to delivery', async () => {
    const o = await mixed(), goods = 18500 + L.products[0].pricePiasters;
    assert.deepEqual(o.cart.invoices.map(i => [i.number, i.totalPiasters, i.medicineCount, i.available]), [[o.invoice.number, 18500, 2, true]]);
    assert.equal(o.cart.productsTotalPiasters, goods);
    assert.ok(!JSON.stringify(o.cart).includes('دواء تجريبي'));
    assert.deepEqual([o.quote.vendorCount, o.quote.productsTotalPiasters], [2, goods]);
    assert.equal(o.order.grandTotalPiasters, goods + o.quote.deliveryFeePiasters);
    assert.equal(await L.db.order.count({ where: { customerId: o.customer.id } }), 1);
    const { rx, shop } = await parts(o.order.id);
    assert.deepEqual([rx.itemTotalPiasters, shop.itemTotalPiasters], [18500, L.products[0].pricePiasters]);
    const item = await L.db.orderItem.findFirstOrThrow({ where: { vendorOrderId: rx.id } });
    assert.deepEqual([item.productNameSnapshot, item.productId, item.qty, item.cargoClassSnapshot], [`طلب صيدلية ${o.invoice.number}`, null, 1, 'GENERAL']);
    let mine = (await get(o.customer, o.invoice.id)).body;
    assert.deepEqual([mine.state, mine.orderId, mine.inCart], ['PREPARING', o.order.id, false]);
    // Ordered once: not again, not cancelled, not in a new cart, and the database agrees.
    const empty = await L.ok(o.customer, '/cart');
    assert.equal(empty.invoices.length, 0);
    const again = await put(o.customer, o.invoice.id, empty);
    assert.equal(again.status, 409); assert.match(again.body.message, /already ordered/);
    const late = await L.api(pharmacist, `/pharmacy-invoices/${o.invoice.id}/cancel`, 'POST', { expectedVersion: mine.version });
    assert.equal(late.status, 409); assert.match(late.body.message, /already ordered/);
    await assert.rejects(L.db.pharmacyInvoice.update({ where: { id: o.invoice.id }, data: { status: 'CANCELLED', orderItemId: null } }), /never changes/);
    await assert.rejects(L.db.pharmacyInvoice.update({ where: { id: o.invoice.id }, data: { totalPiasters: 1 } }), /never changes/);
    await assert.rejects(L.db.pharmacyInvoice.delete({ where: { id: o.invoice.id } }), /are kept|Foreign key/);
    await assert.rejects(L.db.pharmacyInvoiceLine.updateMany({ where: { invoiceId: o.invoice.id }, data: { name: 'x' } }), /never change/);
    await assert.rejects(L.db.pharmacyInvoiceLine.create({ data: { invoiceId: o.invoice.id, position: 9, name: 'x', qty: 1, unitPricePiasters: 5 } }), /totals its available lines/);
    // The pharmacy works it like any shop's order; the other shop sees nothing of it.
    const board = (await L.ok(pharmacist, '/vendor-orders')).items.find(v => v.id === rx.id);
    assert.equal(board.items[0].pharmacyInvoice.id, o.invoice.id);
    assert.ok(!JSON.stringify(await L.ok(grocer, '/vendor-orders')).includes(o.invoice.number));
    const change = await L.api(pharmacist, `/vendor-orders/${rx.id}/substitutions`, 'POST', { orderItemId: item.id, kind: 'REMOVE', keptQty: 0, reason: 'x', expectedVersion: rx.version });
    assert.equal(change.status, 409, JSON.stringify(change.body)); assert.match(change.body.message, /invoice cannot be changed/);
    for (const [actor, id] of [[pharmacist, rx.id], [grocer, shop.id]]) for (const status of ['PREPARING', 'READY']) await step(actor, id, status);
    const rider = await L.rider();
    await L.assign(o.order, rider);
    const route = await L.ok(rider, '/live/rider/orders');
    assert.ok(JSON.stringify(route).includes('طلب صيدلية')); assert.ok(!JSON.stringify(route).includes('دواء تجريبي'), 'the Rider never reads a medicine');
    for (const actor of [L.admin, L.support]) for (const path of [`/orders/${o.order.id}`, `/support/orders/${o.order.id}`]) { const r = await L.api(actor, path); assert.ok(!JSON.stringify(r.body).includes('دواء تجريبي')); }
    for (const v of [rx, shop]) await L.ok(rider, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
    assert.equal((await get(o.customer, o.invoice.id)).body.state, 'ON_THE_WAY');
    await L.ok(rider, `/live/rider/orders/${o.order.id}/delivery`, 'POST', { goodsPiasters: goods, feePiasters: o.quote.deliveryFeePiasters });
    mine = (await get(o.customer, o.invoice.id)).body;
    assert.equal(mine.state, 'DELIVERED');
    assert.equal((await L.db.cashLedgerEntry.findFirstOrThrow({ where: { vendorOrderId: rx.id, kind: 'MERCHANT_GOODS_PAYMENT' } })).amountPiasters, 18500);
  });

  it('the pharmacy alone is an order too, and a whole invoice can leave the cart and come back', async () => {
    const t = await invoiced();
    let cart = await openCart(t.customer);
    const first = await put(t.customer, t.invoice.id, cart);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal((await put(t.customer, t.invoice.id, cart)).status, 409, 'an old cart version');
    assert.equal((await get(t.customer, t.invoice.id)).body.inCart, true);
    const other = await L.db.region.create({ data: { slug: 'rx-' + randomUUID(), name: 'Synthetic other region' } });
    assert.equal((await L.api(t.customer, '/cart', 'POST', { regionId: other.id })).status, 409, 'the cart is not empty');
    cart = (await put(t.customer, t.invoice.id, first.body, false)).body;
    assert.deepEqual([cart.invoices.length, cart.productsTotalPiasters], [0, 0]);
    assert.equal((await quote(t.customer, cart)).status, 409, 'an empty cart has no price');
    cart = (await put(t.customer, t.invoice.id, cart)).body;
    const q = await quote(t.customer, cart); assert.equal(q.status, 201, JSON.stringify(q.body));
    assert.deepEqual([q.body.vendorCount, q.body.productsTotalPiasters], [1, 18500]);
    assert.equal((await L.api(t.customer, '/customer/sandbox-journey/quotes', 'POST', { cartVersion: cart.version, ...place })).status, 409, 'never in a synthetic checkout');
    await L.ok(t.customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: q.body.id });
    assert.equal((await get(t.customer, t.invoice.id)).body.state, 'PREPARING');
  });

  it('a correction cancels the old number, empties it from the cart and ends the old price', async () => {
    const t = await invoiced();
    let cart = (await put(t.customer, t.invoice.id, await openCart(t.customer))).body;
    const q = (await quote(t.customer, cart)).body;
    const next = await send(t.chat, { replacesId: t.invoice.id, lines: [{ name: medicine, qty: 1, unitPricePiasters: 4500 }] });
    assert.equal(next.status, 201, JSON.stringify(next.body)); assert.notEqual(next.body.number, t.invoice.number);
    const old = (await get(t.customer, t.invoice.id)).body;
    assert.deepEqual([old.state, old.replacedByNumber, old.inCart], ['CANCELLED', next.body.number, false]);
    assert.equal((await L.api(t.customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: q.id })).status, 409, 'the old total cannot be ordered');
    cart = await L.ok(t.customer, '/cart');
    assert.equal(cart.invoices.length, 0);
    const back = await put(t.customer, t.invoice.id, cart);
    assert.equal(back.status, 409); assert.match(back.body.message, /cancelled/);
    assert.equal((await send(t.chat, { replacesId: t.invoice.id })).status, 409, 'corrected once');
    // Cancelled outright: the customer is told in the conversation.
    const version = (await get(pharmacist, next.body.id)).body.version;
    assert.equal((await L.api(otherPharmacist, `/pharmacy-invoices/${next.body.id}/cancel`, 'POST', { expectedVersion: version })).status, 404);
    await L.ok(pharmacist, `/pharmacy-invoices/${next.body.id}/cancel`, 'POST', { expectedVersion: version });
    assert.equal((await L.ok(t.customer, `/pharmacy-chats/${t.chat}/chat`)).items.at(-1).body, `الفاتورة رقم ${next.body.number} اتلغت.`);
  });

  it('an order and a cancellation at the same moment: exactly one of them happens', async () => {
    const t = await invoiced(), cart = (await put(t.customer, t.invoice.id, await openCart(t.customer))).body, q = (await quote(t.customer, cart)).body;
    const [order, cancel] = await Promise.all([L.api(t.customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: q.id }), L.api(pharmacist, `/pharmacy-invoices/${t.invoice.id}/cancel`, 'POST', { expectedVersion: 0 })]);
    assert.equal([order, cancel].filter(r => r.status === 201).length, 1, JSON.stringify([order.body, cancel.body]));
    const row = await L.db.pharmacyInvoice.findUniqueOrThrow({ where: { id: t.invoice.id } });
    assert.equal(row.status, order.status === 201 ? 'ORDERED' : 'CANCELLED');
    assert.equal(await L.db.order.count({ where: { customerId: t.customer.id } }), order.status === 201 ? 1 : 0);
  });

  it('the pharmacy refuses its part and the other shop goes on; the customer sees the invoice as cancelled', async () => {
    const o = await mixed(), { rx, shop } = await parts(o.order.id);
    await step(pharmacist, rx.id, 'CANCELLED');
    const after = await parts(o.order.id), order = await L.db.order.findUniqueOrThrow({ where: { id: o.order.id } });
    assert.equal(after.rx.status, 'CANCELLED'); assert.notEqual(after.shop.status, 'CANCELLED'); assert.notEqual(order.status, 'CANCELLED');
    const seen = (await get(o.customer, o.invoice.id)).body;
    assert.deepEqual([seen.state, seen.wasOrdered], ['CANCELLED', true]);
    assert.equal(shop.itemTotalPiasters, L.products[0].pricePiasters);
  });

  it('closing the switch stops the cart and the order, and the pharmacy still reads what it has to prepare', async () => {
    const ordered = await mixed(), t = await invoiced(), cart = (await put(t.customer, t.invoice.id, await openCart(t.customer))).body, q = (await quote(t.customer, cart)).body;
    await toggle('PHARMACY_INVOICES', false);
    assert.equal((await L.api(t.customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: q.id })).status, 503);
    assert.equal((await quote(t.customer, cart)).status, 503);
    assert.equal((await put(t.customer, t.invoice.id, cart, false)).status, 200, 'it can always be taken out');
    assert.equal((await get(pharmacist, ordered.invoice.id)).body.lines.length, 3);
    await toggle('PHARMACY_INVOICES', true);
  });

  it('a shut pharmacy cannot be ordered from, and a deleted account leaves no invoice waiting', async () => {
    const t = await invoiced(), cart = await openCart(t.customer);
    await L.db.vendorBranch.update({ where: { id: pharmacy.id }, data: { isActive: false } });
    assert.equal((await put(t.customer, t.invoice.id, cart)).status, 409);
    await L.db.vendorBranch.update({ where: { id: pharmacy.id }, data: { isActive: true } });
    const held = (await put(t.customer, t.invoice.id, cart)).body;
    assert.equal(held.invoices[0].available, true);
    const password = 'synthetic long password';
    await L.db.user.update({ where: { id: t.customer.id }, data: { passwordHash: await hashPassword(password) } });
    const gone = await fetch(`${await L.app.getUrl()}/api/auth/account/deletion`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(t.customer)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password, confirm: 'DELETE' }) });
    assert.equal(gone.status, 204, await gone.text());
    const row = await L.db.pharmacyInvoice.findUniqueOrThrow({ where: { id: t.invoice.id } });
    assert.deepEqual([row.status, row.cartId], ['CANCELLED', null]);
  });

  it('RETENTION_PHARMACY_INVOICE_DAYS deletes the medicines of closed invoices only, and nothing when unset', async () => {
    await L.db.attemptCounter.deleteMany({ where: { scope: 'pharmacy-invoice:create' } }); // the tests above used the minute's 20
    const closed = await mixed(), waiting = await invoiced({ note: 'ملاحظة' });
    const long = new Date(Date.now() - 100 * 86_400_000);
    // The guard lets no code move closedAt, so the test makes it old as the tables' owner.
    await L.db.$transaction([L.db.$executeRaw`ALTER TABLE "PharmacyInvoice" DISABLE TRIGGER pharmacy_invoice_guard`, L.db.$executeRaw`UPDATE "PharmacyInvoice" SET "closedAt" = ${long} WHERE id = ${closed.invoice.id}`, L.db.$executeRaw`UPDATE "PharmacyInvoice" SET "createdAt" = ${long} WHERE id = ${waiting.invoice.id}`, L.db.$executeRaw`ALTER TABLE "PharmacyInvoice" ENABLE TRIGGER pharmacy_invoice_guard`]);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RETENTION_')));
    const run = extra => promisify(execFile)(process.execPath, ['scripts/retention.mjs'], { env: { ...env, DATABASE_URL: L.lab.databaseUrl, ...extra }, windowsHide: true });
    assert.match((await run({})).stdout, /RETENTION_PHARMACY_INVOICE_DAYS: not set/);
    assert.equal(await L.db.pharmacyInvoiceLine.count({ where: { invoiceId: closed.invoice.id } }), 3);
    assert.match((await run({ RETENTION_PHARMACY_INVOICE_DAYS: '90' })).stdout, /RETENTION_PHARMACY_INVOICE_DAYS=90 days: 1 rows/);
    const seen = (await get(closed.customer, closed.invoice.id)).body;
    assert.deepEqual([seen.detailsDeleted, seen.lines.length, seen.totalPiasters, seen.state], [true, 0, 18500, 'PREPARING']);
    const open = (await get(waiting.customer, waiting.invoice.id)).body;
    assert.deepEqual([open.lines.length, open.note, open.state], [3, 'ملاحظة', 'WAITING'], 'no expiry: one not ordered yet stays whole');
  });
});
