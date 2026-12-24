import assert from 'node:assert/strict';
import { test } from 'node:test';
import { branchName, placeLine, placeName } from '../src/app/names.mjs';
import { open, service } from './screen.mjs';

test('a branch that carries the shop\'s name says it once', () => {
  assert.equal(placeName('سوبر ماركت الهدى', 'سوبر ماركت الهدى - الفرع الرئيسي'), 'سوبر ماركت الهدى - الفرع الرئيسي');
  assert.equal(placeName('مخبز النور', 'مخبز النور'), 'مخبز النور');
  assert.equal(placeName('مخبز النور', 'فرع المحطة'), 'مخبز النور • فرع المحطة');
  assert.equal(placeName('مخبز النور', ''), 'مخبز النور'); assert.equal(placeName(undefined, 'فرع المحطة'), 'فرع المحطة');
});
test('a line the service already joined is said once too', () => {
  assert.equal(placeLine('سوبر ماركت الهدى • سوبر ماركت الهدى - الفرع الرئيسي'), 'سوبر ماركت الهدى - الفرع الرئيسي');
  assert.equal(placeLine('مخبز النور • فرع المحطة'), 'مخبز النور • فرع المحطة'); assert.equal(placeLine('مخبز النور'), 'مخبز النور');
});
test('beside the shop the branch keeps only what it adds', () => {
  assert.equal(branchName('سوبر ماركت الهدى', 'سوبر ماركت الهدى - الفرع الرئيسي'), 'الفرع الرئيسي');
  assert.equal(branchName('مخبز النور', 'مخبز النور'), ''); assert.equal(branchName('مخبز النور', 'فرع المحطة'), 'فرع المحطة');
});

test('a late answer names the shop once, and since when it waits', async () => {
  const session = service(() => [{ id: 'l1', orderId: 'cxyzabc123456', order: { createdAt: '2026-12-20T10:00:00.000Z' }, branch: { label: 'Synthetic shop - main', vendor: { name: 'Synthetic shop' } } }]);
  const screen = await open('app/operations/live-overdue.tsx', { session, props: { regionId: 'r1' } });
  assert.match(screen.words(), /Synthetic shop - main طلب 123456 من 12:00/); assert.doesNotMatch(screen.words(), /Synthetic shop • Synthetic shop/);
  screen.close();
});
