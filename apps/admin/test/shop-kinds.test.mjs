import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choiceOf, kindBody, kindChoice, kindPictures, parseKinds, sectionName, shopKind, toggleLine } from '../src/app/shop-kinds.mjs';
import { parseVendors } from '../src/app/management.mjs';

const arabic = error => error.status === 400 && /[؀-ۿ]/.test(error.message);
const look = { id: 'k1', nameAr: 'خضار', nameEn: 'Vegetables', emoji: '🥬' };

test('checks a kind the way the service does, in Egyptian Arabic', () => {
  assert.deepEqual(kindBody({ nameAr: ' خضار ', nameEn: ' Vegetables ', emoji: '🥬', sortOrder: '2' }), { nameAr: 'خضار', nameEn: 'Vegetables', emoji: '🥬', sortOrder: 2 });
  for (const bad of [{ nameAr: 'خ' }, { nameEn: '' }, { emoji: '' }, { sortOrder: '100' }, { sortOrder: '1.5' }]) assert.throws(() => kindBody({ nameAr: 'خضار', nameEn: 'Vegetables', emoji: '🥬', ...bad }), arabic);
  assert.equal(new Set(kindPictures).size, kindPictures.length);
  for (const one of kindPictures) assert.match(one, /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f]*$/u, one);
});
test('an added kind is sent as «محل تاني» with its id, a fixed one as it is', () => {
  assert.deepEqual(kindChoice('kind:k1'), { category: 'OTHER', kindId: 'k1' });
  assert.deepEqual(kindChoice('BAKERY'), { category: 'BAKERY' });
  assert.throws(() => kindChoice('kind:../x'));
  assert.equal(choiceOf({ category: 'OTHER', kind: look }), 'kind:k1'); assert.equal(choiceOf({ category: 'OTHER', kind: null }), 'OTHER');
  const t = text => text;
  assert.equal(shopKind({ category: 'OTHER', kind: look }, t, 'ar'), 'خضار'); assert.equal(shopKind({ category: 'OTHER', kind: look }, t, 'en'), 'Vegetables');
  assert.equal(shopKind({ category: 'BAKERY' }, t, 'ar'), 'مخبز', 'an older service sends no kind');
});
test('reads the lists and refuses broken answers', () => {
  const row = { ...look, sortOrder: 1, version: 0, shops: 2 };
  assert.deepEqual(parseKinds([row]), [row]);
  for (const bad of [null, {}, [null], [{ ...row, id: '../x' }], [{ ...row, shops: -1 }], [{ ...row, emoji: '' }]]) assert.throws(() => parseKinds(bad), error => error.status === 502);
  const vendor = { id: 'v1', name: 'x', category: 'OTHER', isActive: true, branches: [] };
  assert.equal(parseVendors([{ ...vendor, kind: look }])[0].kind, look); assert.equal(parseVendors([{ ...vendor, kind: null }]).length, 1); assert.equal(parseVendors([vendor]).length, 1);
  assert.throws(() => parseVendors([{ ...vendor, kind: { id: 'k1' } }]), error => error.status === 502);
});
test('a section has a name of up to 60 letters, and a press adds or takes its line', () => {
  assert.equal(sectionName(' مشروبات '), 'مشروبات');
  for (const bad of ['', '  ', null, 'x'.repeat(61)]) assert.throws(() => sectionName(bad), arabic);
  assert.equal(toggleLine('', 'أ'), 'أ'); assert.equal(toggleLine('أ\n\n ب ', 'ج'), 'أ\nب\nج'); assert.equal(toggleLine('أ\nب', 'أ'), 'ب');
});
