import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initialState, transition, position } from '../src/app/simulation.mjs';
const fixture = JSON.parse(readFileSync(new URL('../public/demo/dispatch.json', import.meta.url)));
test('mobile and admin fixtures are byte-identical, synthetic and complete', () => {
  const bytes = readFileSync(new URL('../public/demo/dispatch.json', import.meta.url), 'utf8');
  for (const app of ['customer', 'rider']) assert.equal(readFileSync(new URL(`../../${app}/assets/dispatch.json`, import.meta.url), 'utf8'), bytes);
  assert.equal(fixture.mode, 'DEMO');
  for (const stop of fixture.stops) assert.ok(fixture.route.some(point => JSON.stringify(point) === JSON.stringify(stop.point)));
});
test('offer acceptance is explicit, single-use and cannot bypass exceptional states', () => {
  const initial = initialState(); assert.equal(initial.accepted, false);
  const accepted = transition(initial, 'accept', 9); assert.equal(accepted.accepted, true);
  assert.deepEqual(transition(accepted, 'accept', 12), accepted);
  for (const action of ['offline', 'stale', 'freeze']) {
    const blocked = transition(initial, action, 9); assert.equal(transition(blocked, 'accept', 9).accepted, false);
  }
});
test('expiry, offline and cancellation retain route commitments without moving', () => {
  let state = initialState(); for (let n = 0; n < 45; n++) state = transition(state, 'tick', 9);
  assert.equal(transition(state, 'accept', 9).accepted, false);
  state = transition(transition(initialState(), 'play', 9), 'tick', 9); assert.equal(state.tick, 1);
  state = transition(state, 'accept', 9); state = transition(state, 'freeze', 12); state = transition(state, 'tick', 12);
  assert.equal(state.tick, 1); assert.equal(state.accepted, true); assert.equal(state.running, false);
  state = transition(initialState(), 'offline', 9); state = transition(state, 'tick', 9); assert.equal(state.age, 1);
  assert.deepEqual(transition(state, 'reset', 9), initialState());
});
test('movement clamps to the final coordinate', () => {
  assert.deepEqual(position(fixture.route, 0), fixture.route[0]);
  assert.deepEqual(position(fixture.route, 1000), fixture.route.at(-1));
  assert.notDeepEqual(position(fixture.route, 10), fixture.route[0]);
});
