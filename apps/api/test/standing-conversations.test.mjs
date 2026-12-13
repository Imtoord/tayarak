import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// One standing thread per customer and shop, kept across orders, with no contact details travelling through it.
let L;
describe('A standing conversation with a shop', { concurrency: false }, () => {
  before(async () => { L = await openRecoveryLab({ vendors: 1 }); }, { timeout: 240_000 });
  after(async () => { await L?.close(); });

  it('opens once per shop and carries masked messages both ways', async () => {
    const customer = await L.user('CUSTOMER', 'standing');
    await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    const first = await L.ok(customer, '/conversations', 'POST', { vendorId: L.branches[0].vendorId });
    const again = await L.ok(customer, '/conversations', 'POST', { vendorId: L.branches[0].vendorId });
    assert.equal(first.id, again.id, 'one thread per customer and shop');

    const sent = await L.ok(customer, `/conversations/${first.id}/messages`, 'POST', { text: 'كلمني على 01012345678' });
    assert.ok(!sent.body.includes('01012345678'), 'the number does not travel');
    assert.ok(sent.body.includes('•••'));
    assert.deepEqual(sent.hidden, ['phone']);

    const mine = await L.ok(customer, '/conversations');
    assert.equal(mine.conversations.length, 1);
    assert.equal(mine.conversations[0].id, first.id);

    const shop = await L.ok(L.merchantOf(L.branches[0].id), '/merchant/conversations');
    assert.ok(shop.conversations.some(c => c.id === first.id), 'the shop sees the same thread');

    await L.ok(L.merchantOf(L.branches[0].id), `/conversations/${first.id}/messages`, 'POST', { text: 'الطلب جاهز' });
    const page = await L.ok(customer, `/conversations/${first.id}/messages`);
    assert.deepEqual(page.items.map(i => i.mine), [true, false]);
    assert.equal(page.items[1].body, 'الطلب جاهز');
  });

  it('keeps another customer out of the thread', async () => {
    const stranger = await L.user('CUSTOMER', 'stranger');
    const page = await L.api(stranger, `/conversations/${(await L.ok((await L.user('CUSTOMER', 'owner')), '/conversations', 'POST', { vendorId: L.branches[0].vendorId }).catch(() => null))?.id ?? 'missing'}/messages`);
    assert.ok([400, 404].includes(page.status), 'no thread, no access');
  });
});
