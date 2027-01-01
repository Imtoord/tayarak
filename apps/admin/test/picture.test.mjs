import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProducts, parseWaiting } from '../src/app/management.mjs';
import { fitPicture } from '../src/app/picture.mjs';
import { fundingLabels } from '../src/app/promotions.mjs';
import { RecoveryCommands } from '../src/app/recovery.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { later, open, service } from './screen.mjs';

const product = { id: 'p1', name: 'عيش', pricePiasters: 1, stockQuantity: 1, version: 0, weightGrams: null, volumeCm3: null, isAvailable: true, isApproved: false };
test('makes large photos smaller, keeps small ones and refuses unusable shapes', () => {
  assert.deepEqual(fitPicture(4000, 3000), { width: 1200, height: 900 }); assert.deepEqual(fitPicture(3000, 4000), { width: 900, height: 1200 }); assert.deepEqual(fitPicture(600, 600), { width: 600, height: 600 });
  assert.throws(() => fitPicture(199, 900), ApiError); assert.throws(() => fitPicture(6000, 900), ApiError);
});
test('repeats the same picture with the same key when the answer was lost', async () => {
  const sent = [], picture = new Blob(['x']), session = { revision: 1, request: async (path, options) => { sent.push(options); if (sent.length === 1) throw new ApiError(0, 'lost'); if (sent.length === 3) throw new ApiError(413, 'large'); return { id: 'i1' }; } }, commands = new RecoveryCommands(session, () => 'key-1', row => row);
  await assert.rejects(commands.send('products/p1/image', {}, 'POST', picture)); assert.ok(commands.pending); await commands.retry(); assert.deepEqual(sent.map(options => [options.key, options.picture === picture, options.body]), [['key-1', true, undefined], ['key-1', true, undefined]]);
  await assert.rejects(commands.send('products/p1/image', {}, 'POST', picture)); assert.equal(commands.pending, null, 'a refused picture can be replaced');
});
test('reads the review list strictly', () => {
  assert.equal(parseProducts([{ ...product, imageId: 'a', pendingImageId: null }])[0].imageId, 'a'); assert.throws(() => parseProducts([{ ...product, imageId: '../secret' }]), ApiError);
  assert.equal(parseWaiting({ items: [{ ...product, vendorName: 'مخبز', branchLabel: 'فرع' }] }).items.length, 1); assert.throws(() => parseWaiting({ items: [product] }), ApiError); assert.throws(() => parseWaiting(null), ApiError);
});

test('shows pictures from the bucket or through the portal proxy, and nothing else', async () => {
  const { pictureSrc } = await import('../src/app/picture.mjs');
  assert.equal(pictureSrc('product-images/cm1abc?size=small'), '/api/product-images/cm1abc?size=small');
  assert.equal(pictureSrc('product-images/cm1abc'), '/api/product-images/cm1abc');
  assert.equal(pictureSrc('https://pub-1.r2.dev/products/cm1abc/small.jpg'), 'https://pub-1.r2.dev/products/cm1abc/small.jpg');
  for (const bad of [null, undefined, 42, '', 'javascript:alert(1)', 'http://pub-1.r2.dev/x.jpg', 'product-images/../admin', 'data:image/svg+xml,<svg>', '/api/accounts', 'https://u:p@evil.example/x.jpg']) assert.equal(pictureSrc(bad), null, String(bad));
});

test('crops a shop logo square and a cover wide, from the middle', async () => {
  const { cropFor } = await import('../src/app/picture.mjs');
  assert.deepEqual(cropFor(4000, 3000, 'square'), { sx: 500, sy: 0, sw: 3000, sh: 3000 });
  assert.deepEqual(cropFor(3000, 4000, 'square'), { sx: 0, sy: 500, sw: 3000, sh: 3000 });
  assert.deepEqual(cropFor(4000, 3000, 'wide'), { sx: 0, sy: 167, sw: 4000, sh: 2667 }, 'a 4:3 photo becomes 1.5:1');
  assert.deepEqual(cropFor(5000, 1000, 'wide'), { sx: 500, sy: 0, sw: 4000, sh: 1000 }, 'a panorama is cut to 4:1');
  assert.deepEqual(cropFor(1200, 400, 'wide'), { sx: 0, sy: 0, sw: 1200, sh: 400 }, 'a fitting banner stays whole');
  assert.deepEqual(cropFor(800, 600), { sx: 0, sy: 0, sw: 800, sh: 600 });
});

test('reads the shop pictures that come with each vendor, and refuses odd ones', async () => {
  const { parseVendors } = await import('../src/app/management.mjs');
  const state = { shown: { imageId: 'i1', imageUrl: 'shop-images/i1', thumbUrl: 'shop-images/i1?size=small' }, pendingImageId: 'i2', refusedBecause: null };
  const vendor = { id: 'v1', name: 'فرن', category: 'BAKERY', isActive: true, branches: [], pictures: { logo: state, cover: { shown: null, pendingImageId: null, refusedBecause: 'مش واضحة' } } };
  assert.equal(parseVendors([vendor])[0].pictures.logo.shown.imageId, 'i1');
  assert.equal(parseVendors([{ ...vendor, pictures: undefined }]).length, 1, 'an older service sends none');
  for (const bad of [{ logo: null, cover: state }, { logo: { ...state, pendingImageId: '../x' }, cover: state }, { logo: { ...state, shown: { imageId: 'i1', imageUrl: 5 } }, cover: state }]) assert.throws(() => parseVendors([{ ...vendor, pictures: bad }]));
});

/** The shop's settings with a logo and a cover, and a photo that takes as long to be made ready as the test wants. */
const settings = async answer => {
  const photo = later(), shown = { imageId: 'i1', imageUrl: 'shop-images/i1', thumbUrl: 'shop-images/i1?size=small' }, nothing = { default: () => null };
  const shop = { id: 'v1', name: 'Synthetic shop', category: 'GROCERY', isActive: true, branches: [], pictures: Object.fromEntries(['logo', 'cover'].map(kind => [kind, { shown, pendingImageId: null, refusedBecause: null }])) };
  const session = service((path, { method }) => method === 'GET' ? [shop] : answer(path, method), 'MERCHANT');
  const page = await open('app/merchant/settings/page.tsx', { session, stubs: { 'picture.mjs': { pictureSrc: () => null, preparePicture: () => photo.promise }, 'cuisine-picker': nothing, notifications: nothing, summary: nothing, today: nothing } });
  const files = () => page.all().filter(n => n.type === 'input' && n.props.type === 'file');
  return { page, session, photo, files, choose: async index => { files().at(index).props.onChange({ target: { files: ['a photo'], value: 'photo.jpg' } }); await page.settle(); } };
};
const received = /الصورة ظهرت للعملاء|الصورة اتحفظت\. المنتج مش ظاهر للعملاء/;
test('while a chosen picture is made ready the page says so and its buttons wait, and then it is sent', async () => {
  const upload = later(), { page, session, photo, files, choose } = await settings(() => upload.promise), ready = new Blob(['x']);
  assert.doesNotMatch(page.words(), /بنجهّز الصورة/); await choose(0);
  assert.match(page.words(), /بنجهّز الصورة/); assert.equal(page.words().split('بنجهّز الصورة').length, 2, 'only the picture that was chosen says it');
  assert.deepEqual(files().map(input => input.props.disabled), [true, true]); for (const label of ['شيل لوجو المحل لـ Synthetic shop', 'شيل صورة الغلاف لـ Synthetic shop']) assert.equal(page.button(label).props.disabled, true, label);
  assert.equal(session.sent('images').length, 0); photo.done(ready); await page.settle();
  assert.deepEqual(session.sent('images').map(call => [call.path, call.picture === ready]), [['vendors/v1/images/logo', true]]);
  assert.doesNotMatch(page.words(), /بنجهّز الصورة/); assert.doesNotMatch(page.words(), received, 'not before the service has it');
  upload.done({}); await page.settle(); assert.match(page.words(), received); assert.deepEqual(files().map(input => input.props.disabled), [false, false]); page.close();
});
test('a picture that cannot be used says why beside it and gives the buttons back', async () => {
  const { page, session, photo, files, choose } = await settings(() => ({})); await choose(-1);
  photo.fail(new ApiError(400, 'synthetic: too small')); await page.settle();
  assert.match(page.words(), /synthetic: too small/); assert.equal(session.sent('images').length, 0); assert.deepEqual(files().map(input => input.props.disabled), [false, false]); assert.deepEqual(page.shown(), [], 'the words stand where the person looks'); page.close();
});
test('a picture that cannot be used does not lead the page back to an older refusal', async () => {
  const { page, photo, choose } = await settings(() => { throw new ApiError(400, 'the older refusal'); });
  await page.press('شيل لوجو المحل لـ Synthetic shop'); await page.type('سبب شيل الصورة', 'synthetic'); await page.press('تأكيد'); assert.equal(page.shown().length, 1); await page.press('رجوع');
  await choose(-1); photo.fail(new ApiError(400, 'synthetic: too small')); await page.settle();
  assert.match(page.words(), /the older refusal/); assert.match(page.words(), /synthetic: too small/); assert.equal(page.shown().length, 1); page.close();
});
test('a new banner is not given up while its picture is made ready', async () => {
  const photo = later(), promotions = { items: [], realOrdersEnabled: false, totals: Object.fromEntries(Object.keys(fundingLabels).map(name => [name, { redemptions: 0, goodsDiscountPiasters: 0, deliveryDiscountPiasters: 0 }])) };
  const session = service((path, { method }) => method !== 'GET' ? { id: 'x1' } : path.startsWith('admin/promotions') ? promotions : [], 'ADMIN'), before = globalThis.FormData;
  const page = await open('app/banners/page.tsx', { session, stubs: { 'picture.mjs': { pictureSrc: () => null, preparePicture: () => photo.promise } } });
  try {
    globalThis.FormData = class { *[Symbol.iterator]() { yield* Object.entries({ title: 'Synthetic', caption: '', badge: '', branchId: '', sortOrder: '0', startsAt: '', endsAt: '' }); } };
    await page.press('بانر جديد'); page.all().find(node => node.type === 'form').elements = { namedItem: () => ({ files: ['photo'] }) };
    await page.press('حفظ البانر'); assert.match(page.words(), /بنجهّز الصورة/); assert.equal(page.button('رجوع').props.disabled, true);
    photo.done(new Blob(['x'])); await page.settle(); assert.equal(session.sent('/banners').length, 1); assert.match(page.words(), /البانر ظهر في الصفحة الرئيسية للعملاء/); assert.equal(page.button('حفظ البانر'), undefined, 'the form closes once the banner is there');
  } finally { globalThis.FormData = before; page.close(); }
});
test('a picture chosen while another step is on its way waits for its turn, and is never reported before it was sent', async () => {
  const removal = later(), upload = later(), { page, session, photo, choose } = await settings((_path, method) => method === 'DELETE' ? removal.promise : upload.promise);
  await page.press('شيل لوجو المحل لـ Synthetic shop'); await page.type('سبب شيل الصورة', 'synthetic'); await page.press('تأكيد');
  await choose(-1); photo.done(new Blob(['x'])); await page.settle(); assert.equal(session.sent('images').length, 0, 'one step at a time');
  removal.done({}); await page.settle(); assert.deepEqual(session.sent('images').map(call => call.path), ['vendors/v1/images/cover']); assert.doesNotMatch(page.words(), received);
  upload.done({}); await page.settle(); assert.match(page.words(), received); page.close();
});
test('the form of a product waits while its picture is made ready, and the picture is sent', async () => {
  const photo = later(), upload = later(), ready = new Blob(['x']), nothing = { default: () => null }, shop = { id: 'v1', name: 'Synthetic shop', category: 'BAKERY', isActive: true, cuisines: [], branches: [{ id: 'b1', regionId: 'r1', label: 'main', isActive: true, readyInSeconds: null }] };
  const session = service((path, { method }) => method !== 'GET' ? upload.promise : path.startsWith('vendors') ? [shop] : [product], 'MERCHANT');
  const page = await open('app/catalog/page.tsx', { session, stubs: { 'session-provider': { useSharedSession: () => ({ actor: { role: 'MERCHANT' } }) }, 'picture.mjs': { pictureSrc: () => null, preparePicture: () => photo.promise }, review: nothing, 'import-panel': nothing, 'options-editor': nothing, 'cuisine-picker': nothing, 'shop-picture': nothing } });
  await page.press('تعديل عيش'); assert.equal(page.button('حفظ التغيير').props.disabled, false);
  page.all().find(n => n.type === 'input' && n.props.type === 'file').props.onChange({ target: { files: ['a photo'], value: 'photo.jpg' } }); await page.settle();
  assert.match(page.words(), /بنجهّز الصورة/); assert.equal(page.button('حفظ التغيير').props.disabled, true);
  photo.done(ready); await page.settle(); assert.deepEqual(session.sent('image').map(call => [call.path, call.picture === ready]), [['products/p1/image', true]]); assert.doesNotMatch(page.words(), received);
  upload.done({ id: 'p1' }); await page.settle(); assert.match(page.words(), received); assert.equal(page.button('حفظ التغيير').props.disabled, false); page.close();
});
