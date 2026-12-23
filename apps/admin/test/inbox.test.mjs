import test from 'node:test';
import assert from 'node:assert/strict';
import { arrivedSince, countsByHref, inboxLabels, parseInbox, shownCount } from '../src/app/inbox.mjs';

const row = (key, count, latest = '2026-12-15T08:00:00.000Z', href = '/join-requests') => ({ key, count, href, latest });

test('the bell reads only known kinds, whole counts and the portal’s own pages', () => {
  const inbox = parseInbox({ items: [row('joinRequests', 2), row('supportOpen', 3, null, '/support')], total: 5 });
  assert.equal(inbox.total, 5);
  assert.deepEqual(inbox.items.map(i => i.key), ['joinRequests', 'supportOpen']);
  for (const bad of [null, {}, { items: [row('somethingElse', 1)] }, { items: [row('joinRequests', 0)] }, { items: [row('joinRequests', 1.5)] }, { items: [row('joinRequests', 1, null, 'https://evil.example')] }, { items: [row('joinRequests', 1, null, '//evil.example')] }])
    assert.throws(() => parseInbox(bad), undefined, JSON.stringify(bad));
  assert.equal(Object.keys(inboxLabels).length, 10);
});

test('opening the portal does not ring; more of a kind or a newer one does', () => {
  const first = parseInbox({ items: [row('joinRequests', 1)] });
  assert.deepEqual(arrivedSince(null, first), []);
  assert.deepEqual(arrivedSince(first, first), []);
  assert.deepEqual(arrivedSince(first, parseInbox({ items: [row('joinRequests', 2)] })), ['joinRequests']);
  assert.deepEqual(arrivedSince(first, parseInbox({ items: [row('joinRequests', 1, '2026-12-15T08:05:00.000Z')] })), ['joinRequests'], 'one decided, another arrived');
  assert.deepEqual(arrivedSince(first, parseInbox({ items: [] })), [], 'decided');
  assert.deepEqual(arrivedSince(first, parseInbox({ items: [row('joinRequests', 1), row('needsDispatch', 1, null, '/operations')] })), ['needsDispatch']);
});

test('the menu shows what waits, added up per screen', () => {
  const inbox = parseInbox({ items: [{ key: 'cancellations', count: 2, href: '/recovery' }, { key: 'liveReturns', count: 1, href: '/recovery' }, { key: 'supportOpen', count: 4, href: '/support' }] });
  assert.deepEqual(countsByHref(inbox), { '/recovery': 3, '/support': 4 });
  assert.deepEqual(countsByHref(parseInbox({ items: [] })), {});
});

test('past 99 the bell and the menu draw 99+, and never a wrong smaller number', () => {
  assert.deepEqual([1, 99, 100, 1200].map(shownCount), ['1', '99', '99+', '99+']);
});
