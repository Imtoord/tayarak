import assert from 'node:assert/strict';
import test from 'node:test';
import { branchNote, shopPlace } from '../dist/commerce/shop-place.js';

const shop = 'مطعم أبو علي', place = label => shopPlace({ label, vendor: { name: shop } });

test('a shop and its branch never say the shop name twice', () => {
  assert.equal(place(`${shop} - الفرع الرئيسي`), `${shop} • الفرع الرئيسي`);
  assert.equal(place(`${shop} فرع المحطة`), `${shop} • فرع المحطة`);
  assert.equal(place('فرع المحطة'), `${shop} • فرع المحطة`);
  assert.equal(place(shop), shop);
  assert.equal(place(`${shop} - `), shop);
  assert.equal(shopPlace({ label: 'فرع المحطة', vendor: { name: shop } }, ' – '), `${shop} – فرع المحطة`);
});

test('a longer name that starts the same way is another name', () => {
  assert.equal(branchNote('أبو علي', 'أبو عليوة'), 'أبو عليوة');
  assert.equal(branchNote('', 'فرع المحطة'), 'فرع المحطة');
  assert.equal(branchNote(shop, ''), null);
});
