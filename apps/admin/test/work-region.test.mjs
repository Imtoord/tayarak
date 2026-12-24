import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepWorkRegion, openingRegion, workRegion } from '../src/app/work-region.mjs';

const regions = [{ id: 'r1', name: 'First' }, { id: 'r2', name: 'Second' }], session = (id = 'a') => ({ actor: { id } });

test('the region is chosen once and the next screen opens on it', () => {
  const s = session(); assert.equal(openingRegion(s, regions), '', 'nothing is guessed for who covers more than one');
  keepWorkRegion(s, { regions }); keepWorkRegion(s, { region: 'r2' });
  assert.equal(openingRegion(s, regions), 'r2'); assert.equal(workRegion(s).regions, regions, 'the list is there at once');
});
test('another account on the same tab starts again', () => {
  const s = session(); keepWorkRegion(s, { region: 'r2', regions }); s.actor = { id: 'b' };
  assert.equal(openingRegion(s, regions), ''); assert.equal(workRegion(s).regions, null);
  keepWorkRegion(s, { region: 'r1' }); assert.equal(workRegion(s).regions, null, 'and nothing of the first one is carried over');
  assert.equal(openingRegion(session(), regions), '', 'nor into another session');
});
test('a region taken away from the account is not opened; a single one always is', () => {
  const s = session(); keepWorkRegion(s, { region: 'r2' });
  assert.equal(openingRegion(s, [regions[0], { id: 'r3', name: 'Third' }]), ''); assert.equal(openingRegion(s, [regions[0]]), 'r1'); assert.equal(openingRegion(s, []), '');
});
