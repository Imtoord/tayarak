import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appliesAtOnce, linesTotal, orderLines, proposalBody, proposalSummary, proposedDifference } from '../src/app/substitutions.mjs';
import { ApiError } from '../src/app/web-session.mjs';

const items = [
  { id: 'a', productId: 'pa', productNameSnapshot: 'لبن', qty: 3, removedQty: 3, unitPricePiasters: 1000, totalPiasters: 3000, replacesItemId: null },
  { id: 'b', productId: 'pb', productNameSnapshot: 'لبن خالي الدسم', qty: 2, removedQty: 0, unitPricePiasters: 900, totalPiasters: 1800, replacesItemId: 'a' },
  { id: 'c', productId: 'pc', productNameSnapshot: 'عيش', qty: 4, removedQty: 1, unitPricePiasters: 250, totalPiasters: 1000, replacesItemId: null },
];

test('lines show what is left, what was removed and what each replacement stands for, and add up to the shop total', () => {
  const lines = orderLines(items);
  assert.deepEqual(lines.map(l => [l.remaining, l.gone, l.replaces, l.lineTotalPiasters]), [[0, true, null, 0], [2, false, 'لبن', 1800], [3, false, null, 750]]);
  assert.equal(linesTotal(lines), 2550);
  assert.equal(orderLines([{ id: 'x', productNameSnapshot: 'قديم', qty: 1, unitPricePiasters: 5 }])[0].remaining, 1, 'older answers without removedQty still read');
  for (const broken of [[{ ...items[0], removedQty: 4 }], [{ ...items[0], qty: 0 }], [{ ...items[0], unitPricePiasters: -1 }], null]) assert.throws(() => orderLines(broken), ApiError);
});

test('an increase never applies at once; the preference decides the rest', () => {
  assert.equal(appliesAtOnce('ACCEPT_ALTERNATIVES', 'REPLACE', 0), true);
  assert.equal(appliesAtOnce('ACCEPT_ALTERNATIVES', 'REPLACE', 1), false);
  assert.equal(appliesAtOnce('REMOVE_MISSING', 'REPLACE', -100), false);
  assert.equal(appliesAtOnce('CONTACT_ME', 'REPLACE', -100), false);
  assert.equal(appliesAtOnce('REMOVE_MISSING', 'REMOVE', -100), true);
  assert.equal(appliesAtOnce('ACCEPT_ALTERNATIVES', 'REMOVE', -100), true);
  assert.equal(appliesAtOnce('CONTACT_ME', 'REMOVE', -100), false);
});

test('builds a checked proposal body', () => {
  const [, , line] = orderLines(items), product = { id: 'p9', name: 'عيش بلدي', pricePiasters: 300, stockQuantity: 5 };
  assert.deepEqual(proposalBody({ line, kind: 'REMOVE', keptQty: '1', version: 4, reason: '  خلص  ' }), { orderItemId: 'c', kind: 'REMOVE', keptQty: 1, expectedVersion: 4, reason: 'خلص' });
  assert.deepEqual(proposalBody({ line, kind: 'REPLACE', keptQty: 0, product, replacementQty: '3', version: 4 }), { orderItemId: 'c', kind: 'REPLACE', keptQty: 0, expectedVersion: 4, replacementProductId: 'p9', replacementQty: 3 });
  for (const bad of [{ kind: 'REMOVE', keptQty: 3 }, { kind: 'REMOVE', keptQty: -1 }, { kind: 'REMOVE', keptQty: 'x' }, { kind: 'REPLACE', keptQty: 0 }, { kind: 'REPLACE', keptQty: 0, product, replacementQty: 0 }, { kind: 'REPLACE', keptQty: 0, product, replacementQty: 6 }, { kind: 'SWAP', keptQty: 0 }])
    assert.throws(() => proposalBody({ line, version: 4, ...bad }), ApiError, JSON.stringify(bad));
  assert.throws(() => proposalBody({ line: orderLines(items)[0], kind: 'REMOVE', keptQty: 0, version: 1 }), ApiError, 'nothing left on the line');
  assert.equal(proposedDifference(line, 0, product, 3), 900 - 750);
  assert.equal(proposedDifference(line, 2, null, 0), 500 - 750);
});

test('summarizes a proposal in one line', () => {
  assert.equal(proposalSummary({ kind: 'REMOVE', oldNameSnapshot: 'عيش', oldQty: 3, keptQty: 1, newNameSnapshot: null, replacementQty: null, differencePiasters: -500 }), '«عيش»: 2 مش موجود، هيفضل 1 • يقلل 5.00 ج.م');
  assert.equal(proposalSummary({ kind: 'REPLACE', oldNameSnapshot: 'لبن', oldQty: 1, keptQty: 0, newNameSnapshot: 'لبن تاني', replacementQty: 1, differencePiasters: 250 }), '«لبن» × 1 ← «لبن تاني» × 1 • يزود 2.50 ج.م');
});
