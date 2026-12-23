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
  assert.equal(names().length, 52); assert.equal(asked.length, 2);
  await screen.type('اسم المحل', 'KOSHARY '); assert.deepEqual(names(), ['Koshary Corner']);
  screen.close();
});
