import assert from 'node:assert/strict';
import test from 'node:test';
import { newKeys, refused, saveMany, saveQuick, starterSections } from '../src/app/quick-save.mjs';
import { ApiError } from '../src/app/web-session.mjs';

let made = 0; const key = () => `k${++made}`;
const row = (id, extra = {}) => ({ id, name: id, price: '5', picture: { size: 1 }, keys: newKeys(key), state: 'READY', problem: '', ...extra });

test('a product goes once with its key, then its picture; a retry after a lost picture sends only the picture', async () => {
  const sent = []; let lost = true;
  const session = { request: async (path, options) => { sent.push([path, options.key]); if (path.endsWith('/image') && lost) throw new ApiError(0, 'no connection'); return { id: 'p 1' }; } };
  const keys = { product: 'a', picture: 'b' };
  await assert.rejects(saveQuick(session, 'b/1', keys, { name: 'x' }, { size: 1 })); assert.equal(keys.id, 'p 1');
  lost = false; await saveQuick(session, 'b/1', keys, { name: 'x' }, { size: 1 });
  assert.deepEqual(sent, [['branches/b%2F1/products', 'a'], ['products/p%201/image', 'b'], ['products/p%201/image', 'b']]);
  sent.length = 0; await saveQuick(session, 'b1', { product: 'c', picture: 'd' }, { name: 'y' }, null); assert.deepEqual(sent.map(row => row[0]), ['branches/b1/products']);
});
test('several products: a refusal stays with its row, the others go on, and only what is missing is sent again', async () => {
  const rows = [row('one'), row('two'), row('three', { state: 'SAVED' }), row('four')], said = {}, first = rows[1].keys, tried = [];
  const show = (id, change) => { (said[id] ??= []).push(change.state); Object.assign(rows.find(r => r.id === id), change); };
  const send = async r => { tried.push(r.id); if (r.id === 'two') throw new ApiError(400, 'اكتب اسم المنتج.'); r.keys.id = r.id; if (r.id === 'four' && tried.length < 4) throw new ApiError(413, 'big'); };
  assert.equal(await saveMany(rows, send, show, key), null);
  assert.deepEqual(tried, ['one', 'two', 'four']); assert.deepEqual(rows.map(r => r.state), ['SAVED', 'FAILED', 'SAVED', 'NO_PICTURE']);
  assert.notEqual(rows[1].keys, first, 'a refused product is a new request next time'); assert.equal(rows[1].problem, 'اكتب اسم المنتج.'); assert.equal(rows[3].keys.id, 'four', 'a saved one keeps its keys');
  assert.deepEqual(said.one, ['SAVING', 'SAVED']); tried.length = 0; await saveMany(rows, send, show, key); assert.deepEqual(tried, ['two', 'four']);
});
test('no connection, an ended session or a busy service stops the rest, and the keys stay for the retry', async () => {
  for (const status of [0, 401, 429, 503]) {
    const rows = [row('a'), row('b')], keys = rows[0].keys, tried = [], show = (id, change) => Object.assign(rows.find(r => r.id === id), change);
    const stopped = await saveMany(rows, async r => { tried.push(r.id); throw new ApiError(status, 'x'); }, show, key);
    assert.equal(stopped.status, status); assert.deepEqual(tried, ['a']); assert.equal(rows[0].keys, keys); assert.deepEqual(rows.map(r => r.state), ['FAILED', 'READY']);
  }
  assert.equal(refused(new Error('x')), false);
});
test('a new shop starts from a few sections of its kind; a pharmacy and other shops write their own', () => {
  for (const kind of ['RESTAURANT', 'GROCERY', 'BAKERY']) assert.ok(starterSections(kind).length >= 4, kind);
  for (const kind of ['PHARMACY', 'OTHER', undefined]) assert.deepEqual(starterSections(kind), []);
});
