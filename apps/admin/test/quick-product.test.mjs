import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/app/web-session.mjs';
import { later, open, service } from './screen.mjs';

// The menu with the quick form on top of it: one shop with two branches. A photo is ready at once.
const nothing = { default: () => null }, one = 'منتج واحد بس', many = 'ضيف كذا منتج مرة واحدة';
const product = { id: 'p1', name: 'Synthetic bread', section: null, description: null, pricePiasters: 500, stockQuantity: 5, version: 0, weightGrams: 1, volumeCm3: 1, isAvailable: true, isApproved: true, optionGroups: [] };
const shop = { id: 'v1', name: 'Synthetic shop', category: 'BAKERY', isActive: true, cuisines: [], branches: ['b1', 'b2'].map(id => ({ id, regionId: 'r1', label: id, isActive: true, readyInSeconds: 900 })) };
const menu = async ({ role = 'MERCHANT', answer = () => ({ id: 'p9' }), category = shop.category, shown = true } = {}) => {
  const session = service((path, { method }) => method !== 'GET' ? answer(path) : path.startsWith('vendors') ? [{ ...shop, category }] : [{ ...product, isApproved: shown }], role);
  const page = await open('app/catalog/page.tsx', { session, stubs: { 'session-provider': { useSharedSession: () => ({ actor: { role } }) }, 'picture.mjs': { pictureSrc: () => null, preparePicture: async () => new Blob(['x']) }, review: nothing, 'import-panel': nothing, 'options-editor': nothing, 'cuisine-picker': nothing, 'shop-picture': nothing, 'product-picture': nothing } });
  const away = node => !!node && (!!node.props.hidden || away(node.parent)), named = label => page.all().find(node => node.props['aria-label'] === label && !away(node));
  return { page, session, named, forms: () => page.all().filter(node => node.type === 'form' && node.props.className?.startsWith('edit-form')),
    reads: () => session.calls.filter(call => call.path === 'branches/b1/products' && call.method === 'GET').length,
    type: async (label, value) => { named(label).props.onChange({ target: { value } }); await page.settle(); },
    pictures: async count => { named('صور المنتجات').props.onChange({ currentTarget: { files: Array.from({ length: count }, (_, i) => `photo ${i}`), value: '' } }); await page.settle(); } };
};
/** Three pictures with two names, as somebody leaves them in the middle of the work. */
const threeRows = async ({ page, type, pictures }) => { await page.press(many); await pictures(3); await type('اسم المنتج رقم 1', 'koshary'); await type('سعر المنتج رقم 1 بالجنيه', '30'); await type('اسم المنتج رقم 2', 'rice'); };
const rowsOf = named => [1, 2, 3].map(number => named(`اسم المنتج رقم ${number}`)?.props.value);
const question = /لسه مااتحفظش/, leave = 'سيبه من غير حفظ';

test('one product and many keep what was typed when the form is changed over', async () => {
  const m = await menu(), { page, named, forms } = m;
  await page.press('منتج جديد'); await page.type('اسم المنتج', 'falafel'); await page.type('السعر بالجنيه', '12');
  await threeRows(m); await page.press(one);
  assert.equal(page.field('اسم المنتج').props.value, 'falafel'); assert.equal(page.field('السعر بالجنيه').props.value, '12');
  await page.press(many); assert.deepEqual(rowsOf(named), ['koshary', 'rice', '']); assert.equal(named('سعر المنتج رقم 1 بالجنيه').props.value, '30');
  // Only one of them is there for the eye and the keyboard, and each sends its own fields alone.
  assert.deepEqual(forms().map(form => !!form.props.hidden), [true, false]); await page.press(one); assert.deepEqual(forms().map(form => !!form.props.hidden), [false, true]); page.close();
});
test('what a shop adds shows to customers at once, and only a pharmacy reads that it waits for staff', async () => {
  for (const [category, done] of [['BAKERY', 'falafel ظهر للعملاء.'], ['PHARMACY', 'falafel اتحفظ، وهيظهر للعملاء بعد مراجعة الإدارة.']]) {
    const { page } = await menu({ category }); await page.press('منتج جديد'); await page.type('اسم المنتج', 'falafel'); await page.type('السعر بالجنيه', '12'); await page.press('احفظ المنتج');
    assert.ok(page.words().includes(done), category); page.close();
  }
  // A product that customers do not see says so, and only a pharmacy's says that it waits.
  for (const [category, word] of [['BAKERY', 'مش ظاهر للعملاء'], ['PHARMACY', 'مستني مراجعة الإدارة']]) { const { page } = await menu({ category, shown: false }); assert.ok(page.words().includes(word), category); page.close(); }
});
test('«تحديث» reads the menu again and leaves the form as it is', async () => {
  const m = await menu(), { page, named, reads } = m; await page.press('منتج جديد'); await threeRows(m);
  const before = reads(); await page.press('تحديث'); assert.equal(reads(), before + 1); assert.deepEqual(rowsOf(named), ['koshary', 'rice', '']);
  await page.press('تعديل Synthetic bread'); assert.deepEqual(rowsOf(named), ['koshary', 'rice', ''], 'another product is opened below it'); page.close();
});
test('while the quick form saves nothing takes it away, and the menu is read again afterwards', async () => {
  const saved = later(), m = await menu({ answer: path => path.endsWith('/image') ? {} : saved.promise }), { page, named, reads } = m;
  await page.press('منتج جديد'); await threeRows(m); await page.press('شيل المنتج رقم 3'); await m.type('سعر المنتج رقم 2 بالجنيه', '25'); await page.press('احفظ المنتجات (2)');
  const holds = () => [one, 'منتج جديد', 'قفل', 'تحديث'].map(label => page.button(label).props.disabled).concat(page.field('الفرع').props.disabled);
  assert.deepEqual(holds(), Array(5).fill(true)); const before = reads();
  saved.done({ id: 'p9' }); await page.settle(); assert.deepEqual(holds(), Array(5).fill(false)); assert.equal(reads(), before + 1); assert.match(page.words(), /اتحفظ 2 منتج/); assert.equal(named('اسم المنتج رقم 1'), undefined); page.close();
});
test('closing the form asks first when something in it is not saved', async () => {
  const m = await menu(), { page, named } = m; await page.press('منتج جديد'); await threeRows(m);
  for (const button of ['قفل', 'منتج جديد']) {
    await page.press(button); assert.match(page.words(), question, button); assert.deepEqual(rowsOf(named), ['koshary', 'rice', ''], button);
    await page.press('رجوع'); assert.doesNotMatch(page.words(), question); assert.deepEqual(rowsOf(named), ['koshary', 'rice', ''], button);
  }
  // The question also goes when nothing is left to lose.
  await page.press('قفل'); for (const number of [3, 2, 1]) await page.press(`شيل المنتج رقم ${number}`); assert.doesNotMatch(page.words(), question);
  await page.press('قفل'); assert.equal(page.button(one), undefined, 'nothing typed, nothing asked');
  await page.press('منتج جديد'); await page.type('اسم المنتج', 'falafel'); await page.press('منتج جديد'); await page.press(leave); assert.equal(page.button(many), undefined);
  await page.press('منتج جديد'); assert.equal(page.field('اسم المنتج').props.value, ''); page.close();
});
test('a product that is saved and only lacks its picture is not called unsaved', async () => {
  const lost = new ApiError(0, 'no signal'), m = await menu({ answer: path => { if (path.endsWith('/image')) throw lost; return { id: 'p9' }; } }), { page, named, pictures, type } = m;
  const saved = /اتحفظ من غير صورة\. تقدر تضيف الصورة بعدين من كارت المنتج/;
  await page.press('منتج جديد'); await page.type('اسم المنتج', 'falafel'); await page.type('السعر بالجنيه', '12');
  named('صورة المنتج').props.onChange({ currentTarget: { files: ['photo'], value: '' } }); await page.settle(); await page.press('احفظ المنتج'); assert.match(page.words(), /بس الصورة ماوصلتش/);
  await page.press('قفل'); assert.match(page.words(), saved); assert.doesNotMatch(page.words(), question);
  await page.press('رجوع'); await page.type('اسم المنتج', 'rice'); await page.press('قفل'); assert.match(page.words(), question, 'the next product is not saved'); await page.press(leave); assert.equal(page.button(many), undefined);
  // The same for many: one row that is not saved yet is enough for the other words.
  await page.press('منتج جديد'); await page.press(many); await pictures(1); await type('اسم المنتج رقم 1', 'koshary'); await type('سعر المنتج رقم 1 بالجنيه', '30'); await page.press('احفظ المنتجات (1)');
  await page.press('قفل'); assert.match(page.words(), saved); await pictures(1); assert.doesNotMatch(page.words(), saved, 'the question goes when the form changes'); await page.press('قفل'); assert.match(page.words(), question);
  await page.press('رجوع'); await page.press('شيل المنتج رقم 2'); await page.press('قفل'); await page.press('اقفل'); assert.equal(page.button(one), undefined); page.close();
});
test('the form closes also while a step of the list is not confirmed, and only what needs the list waits', async () => {
  const m = await menu({ answer: () => { throw new ApiError(0, 'no signal'); } }), { page } = m; await page.press('منتج جديد'); await page.type('اسم المنتج', 'falafel');
  page.all().find(node => node.props.role === 'switch').props.onClick(); await page.settle(); assert.match(page.words(), /مش متأكدين/); assert.equal(page.field('الفرع').props.disabled, true);
  await page.press('قفل'); assert.equal(page.button(leave).props.disabled, false); await page.press(leave); assert.equal(page.button(many), undefined); assert.match(page.words(), /مش متأكدين/, 'the step still waits'); page.close();
});
test('another branch, or another view of the page, asks first too', async () => {
  const { page, session } = await menu({ role: 'ADMIN' }), other = () => session.calls.filter(call => call.path.startsWith('branches/b2/')).length;
  await page.press('منتجات كل فرع'); await page.press('منتج جديد'); await page.type('الفرع', 'b2'); assert.equal(other(), 1, 'nothing typed, nothing asked'); assert.equal(page.button(many), undefined);
  await page.type('الفرع', 'b1'); await page.press('منتج جديد'); await page.type('السعر بالجنيه', '12');
  await page.type('الفرع', 'b2'); assert.match(page.words(), question); assert.equal(page.field('الفرع').props.value, 'b1'); assert.equal(other(), 1);
  await page.press('رجوع'); await page.press('محتاج مراجعة'); assert.match(page.words(), question); assert.equal(page.field('السعر بالجنيه').props.value, '12'); await page.press('رجوع');
  await page.type('الفرع', 'b2'); await page.press(leave); assert.equal(page.field('الفرع').props.value, 'b2'); assert.equal(other(), 2); assert.equal(page.button(many), undefined); page.close();
});
test('a section chosen in one form is another request for what the other has not saved, and leaves a missing picture alone', async () => {
  const lost = new ApiError(0, 'no signal'); let answer = () => { throw lost; };
  const m = await menu({ answer: path => answer(path) }), { page, session, named } = m, sent = path => session.sent(path).at(-1), section = async name => { await page.press('قسم جديد'); named('اسم القسم الجديد').props.onChange({ target: { value: name } }); await page.settle(); };
  await page.press('منتج جديد'); await threeRows(m); for (const number of [3, 2]) await page.press(`شيل المنتج رقم ${number}`);
  await page.press('احفظ المنتجات (1)'); const first = sent('/products').key; await page.press('احفظ المنتجات (1)'); assert.equal(sent('/products').key, first, 'the same product again');
  await page.press(one); await section('drinks'); await page.press(many); await page.press('احفظ المنتجات (1)');
  assert.equal(sent('/products').body.section, 'drinks'); assert.notEqual(sent('/products').key, first);
  // One product is saved and its picture does not arrive: the section of the next ones changes nothing in that.
  answer = path => { if (path.endsWith('/image')) throw lost; return { id: 'p9' }; };
  await page.press(one); await page.type('اسم المنتج', 'falafel'); await page.type('السعر بالجنيه', '12'); named('صورة المنتج').props.onChange({ currentTarget: { files: ['photo'], value: '' } }); await page.settle();
  await page.press('احفظ المنتج'); assert.match(page.words(), /بس الصورة ماوصلتش/); const products = session.sent('/products').length, picture = sent('p9/image').key;
  await page.press(many); await section('bread'); await page.press(one); answer = () => ({ id: 'p9' }); await page.press('احفظ المنتج');
  assert.equal(session.sent('/products').length, products, 'the product is there already'); assert.equal(sent('p9/image').key, picture); assert.match(page.words(), /اتحفظ — ضيف منتج تاني/); page.close();
});
