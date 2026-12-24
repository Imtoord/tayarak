import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fundingLabels } from '../src/app/promotions.mjs';
import { open, service } from './screen.mjs';

const nothing = { default: () => null }, shared = { 'session-provider': { useSharedSession: () => ({ actor: { role: 'ADMIN' } }) } };
const promotions = { items: [], realOrdersEnabled: false, totals: Object.fromEntries(Object.keys(fundingLabels).map(name => [name, { redemptions: 0, goodsDiscountPiasters: 0, deliveryDiscountPiasters: 0 }])) };
// The bar with the button stays on screen while the page is scrolled down, and the form opens on top of the page.
for (const [file, button, heading, field, answers, stubs = {}] of [
  ['banners/page.tsx', 'بانر جديد', /^بانر جديد/, 'title', { 'admin/regions/': [], vendors: [], 'admin/promotions': promotions }],
  ['promotions/page.tsx', 'عرض جديد', /^عرض جديد/, 'code', { 'admin/promotions': promotions, vendors: [] }, shared],
  ['referrals/page.tsx', 'حملة جديدة', /^حملة جديدة/, 'referrerReward', { 'admin/referral-campaigns': { items: [], rewardsEnabled: true, realOrdersEnabled: true, attachOpen: true, addressRadiusMeters: 50 }, 'admin/referral-alerts': { items: [] } }, shared],
  ['regions/regions-services.tsx', 'منطقة جديدة', /^منطقة جديدة/, 'name', { regions: [{ id: 'r1', name: 'Synthetic', slug: 'synthetic', isActive: true }], 'admin/rollout': { canSwitch: true, cacheSeconds: 5, regions: [] } }, { 'region-boundary-editor': nothing, 'live-pause': nothing }],
]) test(`${file}: the form that the bar opens comes into view with the focus in its first field`, async () => {
  const page = await open(`app/${file}`, { session: service(path => answers[Object.keys(answers).find(start => path.startsWith(start))]), stubs });
  assert.deepEqual(page.shown(), []); await page.press(button);
  assert.equal(page.shown().length, 1); assert.match(page.shown()[0], heading); assert.equal(page.focused()?.props.name, field); page.close();
});
