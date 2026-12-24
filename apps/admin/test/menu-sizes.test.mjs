import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/app/web-session.mjs';
import { open, service } from './screen.mjs';

const nothing = { default: () => null };
const shop = { id: 'v1', name: 'Synthetic shop', category: 'BAKERY', isActive: true, cuisines: [], branches: ['b1', 'b2'].map(id => ({ id, regionId: 'r1', label: id, isActive: true, readyInSeconds: 900 })) };
const product = { id: 'p1', name: 'Synthetic bread', section: null, description: null, pricePiasters: 500, stockQuantity: 5, version: 0, weightGrams: 1, volumeCm3: 1, isAvailable: true, isApproved: true, optionGroups: [] };

/** The menu with the real editor of the sizes. `held` is what the service has; `fail` answers the next request for the sizes in its place. */
const sizes = async () => {
  const group = name => [{ id: 'g1', kind: 'ADDONS', name, minChoices: 0, maxChoices: 1, position: 0, options: [{ id: 'o1', name: 'cheese', pricePiasters: 500, isAvailable: true, position: 0 }] }];
  const held = { version: 1, groups: group('extras') }, next = { fail: null }, row = () => ({ ...product, version: held.version, optionGroups: held.groups });
  const session = service((path, { method, body }) => {
    if (path.startsWith('vendors')) return [shop];
    if (!path.endsWith('/options')) return [row()];
    const fail = next.fail; next.fail = null; if (fail) fail();
    if (method === 'GET') return { ...held };
    if (body.expectedVersion !== held.version) throw new ApiError(409, 'changed elsewhere');
    held.version++; held.groups = group(body.groups[0].name); return row();
  }, 'MERCHANT');
  const page = await open('app/catalog/page.tsx', { session, stubs: { 'session-provider': { useSharedSession: () => ({ actor: { role: 'MERCHANT' } }) }, review: nothing, 'import-panel': nothing, 'cuisine-picker': nothing, 'shop-picture': nothing, 'product-picture': nothing, 'edit-form': { ...nothing, Field: () => null } } });
  return { page, held, next, group, name: () => page.field('اسم المجموعة').props.value, versions: () => session.sent('/options', 'PUT').map(call => call.body.expectedVersion),
    save: async name => { await page.type('اسم المجموعة', name); await page.type('سبب التغيير', 'synthetic'); await page.press('احفظ الأحجام والإضافات'); } };
};
for (const button of ['تعديل Synthetic bread', 'أحجام وإضافات Synthetic bread']) {
  test(`«تحديث» reads the open sizes again: ${button}`, async () => {
    const { page, held, next, group, name, versions, save } = await sizes(); next.fail = () => { throw new ApiError(0, 'no signal'); };
    await page.press(button); assert.match(page.words(), /no signal/); assert.equal(page.button('احفظ الأحجام والإضافات'), undefined);
    await page.press('تحديث'); assert.equal(name(), 'extras', 'they come after a read that failed'); assert.doesNotMatch(page.words(), /no signal/);
    // Somebody else changes them: the next save is refused, and «تحديث» brings what the service holds now.
    Object.assign(held, { version: 2, groups: group('changed elsewhere, seen here') }); await save('mine'); assert.match(page.words(), /changed elsewhere/); assert.equal(name(), 'mine');
    await page.press('تحديث'); assert.equal(name(), 'changed elsewhere, seen here'); await save('mine again'); assert.deepEqual(versions(), [1, 2]); page.close();
  });
  test(`an answer that got lost after the sizes were saved: ${button}`, async () => {
    const { page, held, next, group, name, versions, save } = await sizes(); await page.press(button);
    next.fail = () => { Object.assign(held, { version: 2, groups: group('mine') }); throw new ApiError(0, 'no signal'); }; await save('mine'); assert.match(page.words(), /no signal/);
    await page.press('تحديث'); assert.equal(name(), 'mine'); await save('mine again'); assert.deepEqual(versions(), [1, 2]); page.close();
  });
  test(`typed sizes stay when only the product moved on: ${button}`, async () => {
    const { page, held, name, versions, save } = await sizes(); await page.press(button);
    held.version = 2; await save('typed'); assert.match(page.words(), /changed elsewhere/);
    await page.press('تحديث'); assert.equal(name(), 'typed'); assert.doesNotMatch(page.words(), /changed elsewhere/); await page.press('احفظ الأحجام والإضافات'); assert.deepEqual(versions(), [1, 2]); page.close();
  });
}
