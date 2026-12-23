import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Phase 6: the administrator search box. One region at a time, audited, never a stranger's region.
describe('Administrator search', { concurrency: false }, () => {
  let L;
  before(async () => { L = await openRecoveryLab({ vendors: 2 }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });

  it('finds an order by its short number or the customer phone, accounts by name, shops by name', async () => {
    const o = await L.order(1), find = (q, actor = L.admin, region = L.region.id) => L.api(actor, `/admin/search?regionId=${region}&q=${encodeURIComponent(q)}`);
    const byCode = (await find(o.id.slice(-6).toLowerCase())).body;
    assert.deepEqual(byCode.orders.map(x => x.id), [o.id]); assert.equal(byCode.orders[0].code, o.id.slice(-6).toUpperCase());
    // The fixture numbers are longer than any real one (E.164 allows 15 digits): give this customer a realistic one.
    const phone = '+2010' + String(Date.now()).slice(-8);
    await L.db.user.update({ where: { id: o.customer.id }, data: { phone } });
    const byPhone = (await find(phone)).body;
    assert.ok(byPhone.orders.some(x => x.id === o.id)); assert.ok(byPhone.accounts.some(a => a.id === o.customer.id));
    // However the caller's number is written down: the extra 0 after +20, 00 for +, Arabic digits.
    const local = '0' + phone.slice(3), arabic = [...local].map(d => String.fromCharCode(0x660 + Number(d))).join('');
    for (const typed of [local, `+20 ${local}`, `0020 ${phone.slice(3)}`, arabic]) {
      const row = (await find(typed)).body; assert.ok(row.orders.some(x => x.id === o.id), typed); assert.ok(row.accounts.some(a => a.id === o.customer.id), typed);
      const listed = await L.api(L.admin, `/admin/users?regionId=${L.region.id}&search=${encodeURIComponent(typed)}`); assert.deepEqual(listed.body.items.map(a => a.id), [o.customer.id], typed);
    }
    // An Arabic or Persian keyboard finds the same, and a parcel says it is one (its page is /parcels, not /orders).
    const parcel = await L.db.order.create({ data: { kind: 'PARCEL', customerId: o.customer.id, regionId: L.region.id, status: 'CONFIRMED', isSandbox: false, idempotencyKey: randomUUID(), destinationText: 'Synthetic', destinationLat: 27, destinationLng: 31 } });
    for (const zero of [0x660, 0x6f0]) assert.deepEqual((await find(phone.slice(2).replace(/\d/g, d => String.fromCharCode(zero + Number(d))))).body.orders.map(x => [x.id, x.kind]), [[parcel.id, 'PARCEL'], [o.id, 'STORE']]);
    assert.ok((await find('synthetic vendor')).body.shops.length >= 2);
    assert.ok((await find('Synthetic ADMIN')).body.accounts.some(a => a.id === L.admin.id));
    // As the portal sends it (web-session.mjs): the characters that encodeURIComponent leaves alone are encoded too.
    const [shop] = (await find('synthetic vendor')).body.shops;
    await L.db.vendor.update({ where: { id: shop.vendorId }, data: { name: "Papa John's (1)" } });
    assert.deepEqual((await L.api(L.admin, `/admin/search?regionId=${L.region.id}&q=Papa%20John%27s%20%281%29`)).body.shops.map(s => s.id), [shop.id]);
    const other = await L.db.region.create({ data: { slug: 'search-other-' + Date.now(), name: 'Synthetic other' } });
    assert.equal((await find(o.id.slice(-6), L.admin, other.id)).status, 404, 'a region the admin is not in');
    for (const actor of [L.support, L.merchants[0], o.customer]) assert.equal((await find('xx', actor)).status, 403);
    assert.equal((await find('x')).status, 400);
    assert.ok(await L.db.auditLog.count({ where: { actorId: L.admin.id, action: 'ADMIN_GLOBAL_SEARCH' } }) >= 4, 'every search is audited');
  });
});
