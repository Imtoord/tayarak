import assert from 'node:assert/strict';
import test from 'node:test';
import { open, service } from './screen.mjs';

const shop = (id, name) => ({ id, name, category: 'RESTAURANT', isActive: true, cuisines: [], branches: [] });

test('the shops page finds a shop of any page of the region, in any letter case', async () => {
  const shops = [...Array.from({ length: 50 }, (_, i) => shop(`v${String(i).padStart(3, '0')}`, `Synthetic ${i}`)), shop('v050', 'Koshary Corner'), shop('v051', 'محل تجريبي')], asked = [];
  const session = service(path => { asked.push(path); const cursor = new URL(path, 'https://portal.test').searchParams.get('cursor') ?? ''; return shops.filter(v => v.id > cursor).slice(0, 50); }, 'ADMIN');
  const nothing = { default: () => null };
  const screen = await open('app/vendors/page.tsx', { session, stubs: { 'cuisine-picker': nothing, 'shop-picture': nothing } });
  const names = () => screen.all().filter(n => n.type === 'strong').map(n => n.props.children).filter(name => shops.some(v => v.name === name));
  assert.equal(names().length, 52); assert.equal(asked.filter(path => path.startsWith('vendors')).length, 2);
  await screen.type('اسم المحل', 'KOSHARY '); assert.deepEqual(names(), ['Koshary Corner']);
  screen.close();
});

test('a branch that its hours keep shut is not shown as open, by staff or by its shop', async () => {
  const branch = (id, change) => ({ id, regionId: 'r1', label: id, addressText: 'street', latitude: '30', longitude: '31', isActive: true, closedByStaff: false, readyInSeconds: 900, ...change }), nothing = { default: () => null };
  const shops = [{ ...shop('v1', 'Night shop'), branches: [branch('b1', { openNow: false })] }, { ...shop('v2', 'Day shop'), branches: [branch('b2', { openNow: true }), branch('b3', { isActive: false, openNow: false })] }, { ...shop('v3', 'Older answer'), branches: [branch('b4')] }];
  const staff = await open('app/vendors/page.tsx', { session: service(() => shops, 'ADMIN'), stubs: { 'cuisine-picker': nothing, 'shop-picture': nothing } });
  assert.match(staff.words(), /فروع فاتحة 2 من 4/); assert.match(staff.words(), /Night shop.*?مقفول دلوقتي.*?Day shop.*?فاتح.*?Older answer.*?فاتح/);
  await staff.press('تفاصيل Night shop'); assert.equal(staff.words().match(/مقفول دلوقتي/g).length, 2); staff.close();
  const own = await open('app/merchant/settings/page.tsx', { session: service(() => [shops[0]], 'MERCHANT'), stubs: { 'cuisine-picker': nothing, 'shop-picture': nothing, 'shop-place': nothing, notifications: nothing, summary: nothing, today: nothing } });
  assert.match(own.words(), /مقفول دلوقتي/); assert.doesNotMatch(own.words(), /فاتح/); own.close();
});
test('the form for a new shop comes into view with the focus in its first field', async () => {
  const nothing = { default: () => null }, screen = await open('app/vendors/page.tsx', { session: service(path => path.startsWith('admin/') ? { regionId: 'r1', version: 0, boundary: null, history: [] } : [shop('v1', 'Synthetic')], 'ADMIN'), stubs: { 'cuisine-picker': nothing, 'shop-picture': nothing } });
  assert.deepEqual(screen.shown(), []); await screen.press('إضافة محل');
  assert.equal(screen.shown().length, 1); assert.match(screen.shown()[0], /^محل جديد بأول فرع/); assert.equal(screen.focused()?.props.name, 'name'); screen.close();
});
