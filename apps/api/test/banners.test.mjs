import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import jpeg from 'jpeg-js';
import { openRecoveryLab } from './recovery-fixture.mjs';

let L, base;
function wide(width = 1200, height = 450, tint = 120) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) { data[i * 4] = (i % width) / 5; data[i * 4 + 1] = tint; data[i * 4 + 2] = Math.floor(i / width) / 2; data[i * 4 + 3] = 255; }
  return Buffer.from(jpeg.encode({ data, width, height }, 85).data);
}
const square = () => readFileSync(new URL('../scripts/demo-pictures/milk.jpg', import.meta.url));
const tokens = new Map();
async function session(actor) {
  if (!tokens.has(actor.id)) { const { hashToken } = await import('../dist/identity/password.js'), token = randomBytes(32).toString('base64url'); await L.db.authSession.create({ data: { userId: actor.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } }); tokens.set(actor.id, token); }
  return tokens.get(actor.id);
}
async function create(actor, query, body = wide(), { region = L.region.id, key = randomUUID() } = {}) {
  const r = await fetch(`${base}/api/admin/regions/${region}/banners?${new URLSearchParams(query)}`, { method: 'POST', headers: { Authorization: `Bearer ${await session(actor)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': key }, body }), raw = await r.text();
  return { status: r.status, body: raw ? JSON.parse(raw) : null };
}
const get = async path => { const r = await fetch(`${base}/api/${path}`, { redirect: 'manual' }); return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) }; };
const home = customer => L.ok(customer, `/catalog/banners?regionId=${L.region.id}`);

describe('Home banners', { concurrency: false }, () => {
  before(async () => { L = await openRecoveryLab({ vendors: 2 }); base = await L.app.getUrl(); }, { timeout: 180_000 });
  after(() => L?.close());

  it('only the region staff make them, with a wide picture and a real title', async () => {
    const o = await L.order(1);
    for (const [actor, status] of [[L.merchants[0], 403], [o.customer, 403], [L.support, 403], [await L.user('RIDER'), 403], [await L.user('ADMIN'), 404]]) assert.equal((await create(actor, { title: 'عروض الأسبوع' })).status, status);
    assert.equal((await create(L.admin, { title: 'عروض الأسبوع' }, square())).status, 400, 'a square is not a banner');
    assert.equal((await create(L.admin, { title: 'ع' })).status, 400);
    assert.equal((await create(L.admin, { title: 'x'.repeat(61) })).status, 400);
    assert.equal((await create(L.admin, { title: 'عروض', sortOrder: '100' })).status, 400);
    assert.equal((await create(L.admin, { title: 'عروض', endsAt: '2020-01-01T00:00:00Z' })).status, 400);
    assert.equal((await create(L.admin, { title: 'عروض', startsAt: '2030-02-01T00:00:00Z', endsAt: '2030-01-01T00:00:00Z' })).status, 400);
    assert.equal((await create(L.admin, { title: 'عروض', branchId: 'missing' })).status, 404);
    assert.equal((await create(L.admin, { title: 'عروض', extra: '1' })).status, 400);
    assert.equal(await L.db.homeBanner.count(), 0);
  });

  it('shows banners in order to customers, opening the shop they name, from the moment they start', async () => {
    const o = await L.order(1), key = randomUUID();
    const first = await create(L.admin, { title: 'خصم على العيش', branchId: L.branches[0].id, sortOrder: '1' }, wide(), { key });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.deepEqual((await create(L.admin, { title: 'خصم على العيش', branchId: L.branches[0].id, sortOrder: '1' }, wide(), { key })).body, first.body, 'the same key repeats the answer');
    const general = (await create(L.admin, { title: 'طيارك وصل منطقتك', sortOrder: '0' }, wide(1000, 400, 40))).body;
    const later = (await create(L.admin, { title: 'قريبًا', startsAt: new Date(Date.now() + 86400000).toISOString() }, wide(900, 300))).body;
    assert.equal(later.live, false);
    const shown = await home(o.customer);
    assert.deepEqual(shown.map(b => b.id), [general.id, first.body.id], 'by order; not before it starts');
    assert.deepEqual([shown[1].shop.id, shown[1].shop.vendor.name, shown[0].shop], [L.branches[0].id, 'Synthetic vendor 0', null]);
    assert.deepEqual([shown[0].imageUrl, shown[0].thumbUrl], [`banner-images/${general.id}`, `banner-images/${general.id}?size=small`]);
    const small = await get(`banner-images/${general.id}?size=small`), full = await get(`banner-images/${general.id}`);
    assert.equal(small.status, 200); assert.ok(small.bytes.length < full.bytes.length); assert.equal(full.headers.get('content-type'), 'image/jpeg');
    for (const actor of [L.merchants[0], L.admin]) assert.equal((await L.api(actor, `/catalog/banners?regionId=${L.region.id}`)).status, 403);
    const staff = await L.ok(L.admin, `/admin/regions/${L.region.id}/banners`); assert.deepEqual(staff.map(b => b.id), [general.id, later.id, first.body.id], 'by order, then age; staff also see banners not started yet');
    assert.equal(staff[2].shopName, `Synthetic vendor 0 – ${L.branches[0].label}`); assert.equal(staff[1].shopName, null);
  });

  it('hides a banner whose shop cannot take orders, and takes banners down for good', async () => {
    const o = await L.order(1), [general, shop] = await home(o.customer);
    const staff = async () => (await L.ok(L.admin, `/admin/regions/${L.region.id}/banners`)).find(b => b.id === shop.id), seen = await staff(); assert.deepEqual([seen.live, seen.shopClosed], [true, false]);
    await L.db.vendorBranch.update({ where: { id: L.branches[0].id }, data: { isActive: false } });
    try { assert.deepEqual((await home(o.customer)).map(b => b.id), [general.id]); const hidden = await staff(); assert.deepEqual([hidden.live, hidden.shopClosed], [false, true], 'staff see that customers do not'); } finally { await L.db.vendorBranch.update({ where: { id: L.branches[0].id }, data: { isActive: true } }); }
    assert.equal((await L.api(L.merchants[0], `/banners/${shop.id}`, 'DELETE', { reason: 'x' }, randomUUID())).status, 403);
    assert.equal((await L.api(L.admin, `/banners/${shop.id}`, 'DELETE', { reason: 'Offer ended' }, randomUUID())).status, 200);
    assert.equal((await L.api(L.admin, `/banners/${shop.id}`, 'DELETE', { reason: 'again' }, randomUUID())).status, 409);
    assert.deepEqual((await home(o.customer)).map(b => b.id), [general.id]); assert.equal((await get(`banner-images/${shop.id}`)).status, 404);
    const row = await L.db.homeBanner.findUniqueOrThrow({ where: { id: shop.id } }); assert.deepEqual([row.bytes, row.smallBytes, row.removeReason, row.removedById], [null, null, 'Offer ended', L.admin.id]);
    const log = (await L.ok(L.admin, `/admin/regions/${L.region.id}/activity`)).items.map(item => item.action); for (const action of ['BANNER_CREATED', 'BANNER_REMOVED']) assert.ok(log.includes(action), action);
  });

  it('shows words on the picture and lets staff edit a banner (owner, 17 December 2026)', async () => {
    const o = await L.order(1);
    assert.equal((await create(L.admin, { title: 'عروض', caption: 'ع' })).status, 400, 'a caption of one letter');
    assert.equal((await create(L.admin, { title: 'عروض', badge: 'x'.repeat(25) })).status, 400);
    const made = (await create(L.admin, { title: 'عروض الشتا', caption: 'كل احتياجاتك في مكان واحد', badge: 'وتوصيل سريع', sortOrder: '5' })).body;
    assert.deepEqual([made.caption, made.badge], ['كل احتياجاتك في مكان واحد', 'وتوصيل سريع']);
    let shown = (await home(o.customer)).find(b => b.id === made.id);
    assert.deepEqual([shown.caption, shown.badge], ['كل احتياجاتك في مكان واحد', 'وتوصيل سريع']);
    const edit = (actor, body) => L.api(actor, `/banners/${made.id}`, 'PATCH', body, randomUUID());
    assert.equal((await edit(L.merchants[0], { caption: 'خصم' })).status, 403);
    assert.equal((await edit(L.admin, {})).status, 400, 'nothing to change');
    assert.equal((await edit(L.admin, { title: 'x' })).status, 400);
    assert.equal((await edit(L.admin, { branchId: 'missing' })).status, 404);
    assert.equal((await edit(L.admin, { endsAt: '2020-01-01T00:00:00Z' })).status, 400);
    assert.equal((await edit(L.admin, { extra: 1 })).status, 400);
    const changed = await edit(L.admin, { title: 'خصم العيش', caption: 'العيش بنص التمن', badge: '', branchId: L.branches[0].id, sortOrder: 0 });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.deepEqual([changed.body.title, changed.body.caption, changed.body.badge, changed.body.branchId, changed.body.sortOrder], ['خصم العيش', 'العيش بنص التمن', null, L.branches[0].id, 0], 'an empty label removes it');
    shown = (await home(o.customer)).find(b => b.id === made.id);
    assert.deepEqual([shown.title, shown.caption, shown.badge, shown.shop.id], ['خصم العيش', 'العيش بنص التمن', null, L.branches[0].id]);
    assert.equal((await edit(L.admin, { startsAt: new Date(Date.now() + 86400000).toISOString() })).status, 200);
    assert.equal((await home(o.customer)).some(b => b.id === made.id), false, 'moved to a later start');
    assert.equal((await edit(L.admin, { startsAt: null, branchId: null })).status, 200);
    assert.ok((await home(o.customer)).some(b => b.id === made.id && b.shop === null));
    const log = (await L.ok(L.admin, `/admin/regions/${L.region.id}/activity`)).items.map(item => item.action); assert.ok(log.includes('BANNER_EDITED'));
    assert.equal((await L.api(L.admin, `/banners/${made.id}`, 'DELETE', { reason: 'test' }, randomUUID())).status, 200);
    assert.equal((await edit(L.admin, { caption: 'بعد الشيل' })).status, 404, 'a banner taken down cannot be edited');
  });

  it('keeps at most ten up in a region, and the database rules', async () => {
    const up = await L.db.homeBanner.count({ where: { regionId: L.region.id, status: 'APPROVED' } });
    for (let i = up; i < 10; i++) assert.equal((await create(L.admin, { title: `بانر ${i}` })).status, 201);
    assert.equal((await create(L.admin, { title: 'الحادي عشر' })).status, 409);
    const any = await L.db.homeBanner.findFirstOrThrow({ where: { status: 'APPROVED' } });
    await assert.rejects(L.db.homeBanner.update({ where: { id: any.id }, data: { status: 'REMOVED', bytes: null, smallBytes: null } }), 'taking down needs who, when and why');
    await assert.rejects(L.db.homeBanner.update({ where: { id: any.id }, data: { status: 'PENDING' } }));
  });
});
