import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availabilityChange, availabilityWord, inSection, keysAfterChange, matching, menuSections, offerPercent, offerState, optionsVersion } from '../src/app/menu.mjs';

const rows = [{ name: 'كشري كبير', section: 'كشري' }, { name: 'Pepsi', section: 'مشروبات' }, { name: 'كشري وسط', section: ' كشري ' }, { name: 'سلطة', section: null }];
test('sections keep the order they first appear in, with their counts; no section is its own group', () => {
  assert.deepEqual(menuSections(rows), [{ name: 'كشري', count: 2 }, { name: 'مشروبات', count: 1 }, { name: '', count: 1 }]);
  assert.deepEqual(menuSections(null), []);
  assert.equal(inSection(rows[2], 'كشري'), true); assert.equal(inSection(rows[3], ''), true); assert.equal(inSection(rows[1], 'كشري'), false); assert.equal(inSection(rows[1], null), true);
});
test('the search finds a part of the name, any case', () => {
  assert.deepEqual(matching(rows, ' كشري ').map(r => r.name), ['كشري كبير', 'كشري وسط']);
  assert.deepEqual(matching(rows, 'pep').map(r => r.name), ['Pepsi']);
  assert.equal(matching(rows, '').length, 4);
});
test('the switch sends only the availability, the version read and a reason', () => {
  assert.deepEqual(availabilityChange({ version: 7 }, false), { isAvailable: false, expectedVersion: 7, reason: 'قفل المنتج من المنيو' });
  assert.deepEqual(Object.keys(availabilityChange({ version: 0 }, true)).sort(), ['expectedVersion', 'isAvailable', 'reason']);
  assert.throws(() => availabilityChange({}, true)); assert.throws(() => availabilityChange({ version: 1 }, 'yes'));
  assert.equal(availabilityWord({ isAvailable: true, stockQuantity: 3 }), 'متاح');
  assert.equal(availabilityWord({ isAvailable: true, stockQuantity: 0 }), 'الكمية خلصت');
  assert.equal(availabilityWord({ isAvailable: false, stockQuantity: 3 }), 'متوقف');
});
test('the offer badge says how much is taken off, rounded', () => {
  assert.equal(offerPercent(8500, 7000), 18); assert.equal(offerPercent(7500, 6000), 20); assert.equal(offerPercent(2000, 1500), 25);
  for (const [was, now] of [[0, 0], [100, 100], [100, 120], [1.5, 1]]) assert.equal(offerPercent(was, now), 0);
});
test('an offer is shown as the customer sees it: running, ended, or none', () => {
  const now = new Date('2026-12-20T12:00:00Z'), row = { pricePiasters: 6000, wasPricePiasters: 7500, offerEndsAt: null };
  assert.equal(offerState(row, now), 'RUNNING'); assert.equal(offerState({ ...row, offerEndsAt: '2026-12-20T12:00:01Z' }, now), 'RUNNING');
  for (const offerEndsAt of ['2026-12-13T12:00:00Z', '2026-12-20T12:00:00Z']) assert.equal(offerState({ ...row, offerEndsAt }, now), 'ENDED');
  for (const other of [{ wasPricePiasters: null }, { wasPricePiasters: undefined }, { wasPricePiasters: 6000 }, { optionGroups: [{ kind: 'SIZE' }] }]) assert.equal(offerState({ ...row, ...other }, now), null, 'customers never see one here');
  assert.equal(offerState({ ...row, optionGroups: [{ kind: 'ADDONS' }] }, now), 'RUNNING');
});
test('quick add: after a saved product only its picture may use its keys; anything else typed is the next product', () => {
  const newKey = () => 'k9', saved = { product: 'k1', picture: 'k2', id: 'p1' }, sent = { product: 'k1', picture: 'k2' };
  for (const field of ['name', 'price', 'description', 'section', 'stock', 'size']) for (const keys of [saved, sent, null]) assert.equal(keysAfterChange(keys, field, newKey), null, field);
  assert.deepEqual(keysAfterChange(saved, 'picture', newKey), { product: 'k1', picture: 'k9', id: 'p1' }, 'another picture is another request for the same product');
  assert.deepEqual(keysAfterChange(sent, 'picture', newKey), { product: 'k1', picture: 'k9' }, 'the product may be saved without an answer: never a second one');
  assert.equal(keysAfterChange(null, 'picture', newKey), null);
});
test('sizes are saved with the version the form beside them made, and never over somebody else’s sizes', () => {
  const groups = [{ id: 'g1', kind: 'SIZE', name: 'الحجم', minChoices: 1, maxChoices: 1, position: 0, options: [{ id: 'o1', name: 'كبير', pricePiasters: 5000, isAvailable: true, position: 0 }] }];
  const read = { version: 3, groups: [{ id: 'g1', kind: 'SIZE', name: 'الحجم', minChoices: 1, maxChoices: 1, options: [{ id: 'o1', name: 'كبير', pricePiasters: 5000, isAvailable: true }] }] };
  assert.equal(optionsVersion(read, { version: 3, optionGroups: groups }), 3);
  assert.equal(optionsVersion(read, { version: 4, optionGroups: groups }), 4, 'only the price was saved');
  assert.equal(optionsVersion(read, { version: 4, optionGroups: [{ ...groups[0], options: [{ ...groups[0].options[0], pricePiasters: 6000 }] }] }), 3, 'the service refuses this one');
  assert.equal(optionsVersion(read, { version: 2, optionGroups: groups }), 3, 'an older row than the one read');
  assert.equal(optionsVersion({ version: 0, groups: [] }, { version: 1 }), 1, 'no sizes on either side');
});
