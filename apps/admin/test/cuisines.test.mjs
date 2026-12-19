import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canAdd, chosenText, cuisineLine, cuisines, cuisinesBody, MAX_CUISINES, parseCuisines, sameCuisines, toggleCuisine } from '../src/app/cuisines.mjs';

test('the portal offers exactly the food types the service and the apps know, in their order', () => {
  const api = readFileSync(new URL('../../api/src/commerce/cuisines.ts', import.meta.url), 'utf8');
  const listed = JSON.parse(api.match(/CUISINES = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
  assert.deepEqual(cuisines.map(row => row.id), listed);
  assert.equal(MAX_CUISINES, Number(api.match(/MAX_CUISINES = (\d+)/)[1]));
  const dart = readFileSync(new URL('../../../packages/tayarak_api/lib/cuisines.dart', import.meta.url), 'utf8');
  for (const row of cuisines) {
    assert.match(dart, new RegExp(`'${row.id}' => tr\\('${row.label}'\\)`), `${row.id} has the same Arabic name in the apps`);
    assert.ok(dart.includes(`Cuisine._('${row.id}', '${row.emoji}'`), `${row.id} has the same picture in the apps`);
  }
});
test('a list from the service keeps known ids once, in order', () => {
  assert.deepEqual(parseCuisines(['KOSHARY', 'PASTA']), ['KOSHARY', 'PASTA']);
  assert.deepEqual(parseCuisines(['PASTA', 'NOODLES', 'PASTA', 7, null, 'GRILL']), ['PASTA', 'GRILL']);
  for (const bad of [undefined, null, 'KOSHARY', {}]) assert.deepEqual(parseCuisines(bad), []);
});
test('a chip turns on at the end while there is room, and off wherever it is', () => {
  assert.deepEqual(toggleCuisine([], 'KOSHARY'), ['KOSHARY']);
  assert.deepEqual(toggleCuisine(['KOSHARY'], 'PASTA'), ['KOSHARY', 'PASTA']);
  assert.deepEqual(toggleCuisine(['KOSHARY', 'PASTA', 'GRILL'], 'PASTA'), ['KOSHARY', 'GRILL']);
  const full = ['KOSHARY', 'PASTA', 'GRILL'];
  assert.equal(toggleCuisine(full, 'PIZZA'), full, 'a fourth one is not added');
  assert.equal(canAdd(full, 'PIZZA'), false); assert.equal(canAdd(full, 'GRILL'), true); assert.equal(canAdd(['GRILL'], 'PIZZA'), true);
  assert.deepEqual(toggleCuisine(['KOSHARY'], 'NOODLES'), ['KOSHARY'], 'an unknown id changes nothing');
});
test('the saved body carries the new list and exactly the list that was read', () => {
  assert.deepEqual(cuisinesBody(['PASTA', 'KOSHARY'], ['KOSHARY']), { cuisines: ['PASTA', 'KOSHARY'], expectedCuisines: ['KOSHARY'] });
  assert.deepEqual(cuisinesBody([], ['KOSHARY', 'PASTA']), { cuisines: [], expectedCuisines: ['KOSHARY', 'PASTA'] });
  for (const bad of [['A'], ['PASTA', 'PASTA'], ['GRILL', 'PIZZA', 'PASTA', 'SWEETS'], 'PASTA']) assert.throws(() => cuisinesBody(bad, []));
});
test('order matters when comparing, as it does for the service', () => {
  assert.equal(sameCuisines(['KOSHARY', 'PASTA'], ['KOSHARY', 'PASTA']), true);
  assert.equal(sameCuisines(['PASTA', 'KOSHARY'], ['KOSHARY', 'PASTA']), false);
  assert.equal(sameCuisines([], []), true); assert.equal(sameCuisines(['PASTA'], []), false);
});
test('the counter and the one-line list read naturally', () => {
  assert.equal(chosenText(['KOSHARY', 'PASTA']), 'مختار 2 من 3');
  assert.equal(chosenText([]), 'مختار 0 من 3');
  assert.equal(cuisineLine(['KOSHARY', 'PASTA']), 'كشري • مكرونة');
  assert.equal(cuisineLine(['KOSHARY'], text => text === 'كشري' ? 'Koshary' : text), 'Koshary');
  assert.equal(cuisineLine(null), '');
});
