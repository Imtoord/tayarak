import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProducts, parseWaiting } from '../src/app/management.mjs';
import { fitPicture } from '../src/app/picture.mjs';
import { RecoveryCommands } from '../src/app/recovery.mjs';
import { ApiError } from '../src/app/web-session.mjs';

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
