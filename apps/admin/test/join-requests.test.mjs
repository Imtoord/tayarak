// The join requests screen: what staff see after they answer one (docs/production, Phase 6).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { open, service } from './screen.mjs';

const request = (id, change = {}) => ({ id, kind: 'SHOP', name: `Synthetic ${id}`, phone: '+201000000000', detail: null, note: null, status: 'NEW', staffNote: null, createdAt: '2026-12-20T10:00:00.000Z', ...change });

test('a handled join request leaves the screen: the list is read again after the answer', async () => {
  let rows = [request('first'), request('second')];
  const session = service((path, { method }) => { if (method === 'PATCH') { rows = rows.filter(r => !path.endsWith(r.id)); return {}; } return rows; }, 'ADMIN');
  const screen = await open('app/join-requests/page.tsx', { session });
  assert.match(screen.words(), /Synthetic first/);
  await screen.press('اتقبل'); await screen.type('ملاحظة (اختياري)', 'called back');
  screen.all().find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }); await screen.settle();
  assert.deepEqual(session.sent('', 'PATCH').map(c => [c.path, c.body]), [['admin/join-requests/first', { status: 'ACCEPTED', staffNote: 'called back' }]]);
  assert.equal(session.sent('', 'GET').length, 2, 'read once on opening and once after the answer');
  assert.doesNotMatch(screen.words(), /Synthetic first/); assert.match(screen.words(), /Synthetic second/);
  screen.close();
});
