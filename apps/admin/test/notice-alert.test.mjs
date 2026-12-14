import test from 'node:test';
import assert from 'node:assert/strict';
import { newNotices, readySound, ring } from '../src/app/notice-alert.mjs';

test('opening the page does not ring for waiting notices; a later one rings once', () => {
  const old = { id: 'a', read: false }, first = newNotices(null, [old]);
  assert.deepEqual(first.fresh, []);
  const message = { id: 'b', read: false }, second = newNotices(first.seen, [message, old]);
  assert.deepEqual(second.fresh, [message]);
  assert.deepEqual(newNotices(second.seen, [message, old]).fresh, []);
  assert.deepEqual(newNotices(second.seen, [{ id: 'c', read: true }]).fresh, [], 'read on another screen');
  // An older notice that left the first page and came back does not ring again.
  assert.deepEqual(newNotices(newNotices(second.seen, [message]).seen, [old]).fresh, []);
});

test('without sound support nothing throws', () => { readySound(); assert.equal(ring(), false); });
