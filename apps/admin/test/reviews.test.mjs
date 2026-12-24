import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moderationChoices, monthText, noteOf, parseQueue, parseShopReviews, queueNext, queueStates, ratingText, reasonOf, reviewSources, starsLabel, starsText } from '../src/app/reviews.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { open, service } from './screen.mjs';

const at = '2026-12-03T10:00:00.000Z';
const mine = (change = {}) => ({ id: 'r1', rating: 4, comment: 'كويس', month: '2026-11', synthetic: false, appeal: null, ...change });
const queued = (change = {}) => ({ id: 'r1', kind: 'SHOP', rating: 1, comment: 'وحش', status: 'PUBLISHED', version: 0, synthetic: false, createdAt: at, reports: [{ reasonCode: 'ABUSIVE', note: null }], appeal: null, ...change });

test('reads a shop\'s ratings strictly and never needs a writer', () => {
  assert.equal(parseShopReviews({ average: 4.5, count: 2, items: [mine(), mine({ id: 'r2', comment: null, appeal: { status: 'OPEN', outcome: null } })] }).items.length, 2);
  assert.equal(parseShopReviews({ average: null, count: 0, items: [] }).count, 0);
  for (const bad of [null, { average: 6, count: 1, items: [] }, { average: 4, count: -1, items: [] }, { average: 4, count: 1, items: [mine({ rating: 0 })] }, { average: 4, count: 1, items: [mine({ rating: 4.5 })] }, { average: 4, count: 1, items: [mine({ month: '2026-13' })] },
    { average: 4, count: 1, items: [mine({ id: '../x' })] }, { average: 4, count: 1, items: [mine({ synthetic: 'no' })] }, { average: 4, count: 1, items: [mine({ appeal: { status: 'GONE' } })] }, { average: 4, count: 1, items: [mine({ comment: 5 })] }]) assert.throws(() => parseShopReviews(bad), ApiError);
});
test('reads the moderation queue strictly', () => {
  assert.equal(parseQueue({ items: [queued(), queued({ id: 'r2', kind: 'RIDER', status: 'HIDDEN', appeal: { status: 'DECIDED', outcome: 'KEEP' } })] }).length, 2);
  for (const bad of [null, { items: [queued({ kind: 'toString' })] }, { items: [queued({ status: 'GONE' })] }, { items: [queued({ reports: [{ reasonCode: 'NOPE' }] })] }, { items: [queued({ createdAt: 'x' })] }, { items: [queued({ version: -1 })] }]) assert.throws(() => parseQueue(bad), ApiError);
});
test('the queue has two lists and says where its next page starts', () => {
  assert.deepEqual(queueStates.map(s => s.value), ['WAITING', 'HANDLED']);
  assert.equal(queueNext({ items: [], nextAfter: '1-cm0review' }), '1-cm0review');
  for (const last of [{ items: [] }, { items: [], nextAfter: null }]) assert.equal(queueNext(last), null);
  for (const bad of ['../x', 5, '']) assert.throws(() => queueNext({ items: [], nextAfter: bad }), ApiError);
});
test('names where a rating came from, and only Riders for order-anything requests', () => {
  const [plain, anything] = parseQueue({ items: [queued(), queued({ id: 'r2', kind: 'RIDER', source: 'ANYTHING' })] });
  assert.deepEqual([plain.source, anything.source, reviewSources.ANYTHING], ['ORDER', 'ANYTHING', 'اطلب أي حاجة'], 'an older answer without a source is an order');
  for (const bad of [queued({ source: 'RIDE' }), queued({ source: 'ANYTHING' }), queued({ kind: 'RIDER', source: 'toString' })]) assert.throws(() => parseQueue({ items: [bad] }), ApiError);
});
test('says the stars and the average in Arabic', () => {
  assert.equal(starsText(3), '★★★☆☆'); assert.equal(starsLabel(3), '3 من 5');
  assert.equal(ratingText({ average: null, count: 0 }), 'لسه مفيش تقييمات'); assert.match(ratingText({ average: 4.5, count: 12 }), /4.5 من 5 • 12 تقييم/);
  assert.match(monthText('2026-11'), /2026/); assert.throws(() => monthText('nope'), ApiError);
});
test('requires a plain reason for every step', () => {
  assert.equal(reasonOf('  ألفاظ مسيئة  '), 'ألفاظ مسيئة'); assert.equal(reasonOf('⁦سبب⁩'), 'سبب');
  for (const empty of ['', '   ', null, undefined, '⁦⁩']) assert.throws(() => reasonOf(empty), ApiError);
  assert.throws(() => reasonOf('ا'.repeat(301)), ApiError); assert.equal(reasonOf('ا'.repeat(300)).length, 300);
  assert.throws(() => noteOf(''), /سبب الاعتراض/);
});
test('offers only the steps that fit the state', () => {
  assert.deepEqual(moderationChoices(queued()), { hide: true, restore: false, decide: false });
  assert.deepEqual(moderationChoices(queued({ status: 'HIDDEN' })), { hide: false, restore: true, decide: false });
  assert.deepEqual(moderationChoices(queued({ appeal: { status: 'OPEN' } })), { hide: true, restore: false, decide: true });
  assert.deepEqual(moderationChoices(queued({ appeal: { status: 'DECIDED' } })).decide, false);
});
test('a reason that cannot be sent says so in its own form, beside the button, for staff and for the shop', async () => {
  const before = globalThis.FormData, shop = { id: 'v1', name: 'Synthetic', category: 'BAKERY', isActive: true, branches: [{ id: 'b1', regionId: 'r1', label: 'main', isActive: true, readyInSeconds: null }] };
  const staff = await open('app/support/reviews/page.tsx', { session: service(() => ({ items: [queued()], nextAfter: null }), 'SUPPORT') });
  const own = await open('app/merchant/reviews/page.tsx', { session: service(path => path.startsWith('vendors') ? [shop] : { average: 4, count: 1, items: [mine()] }, 'MERCHANT') });
  try {
    globalThis.FormData = class { get() { return ' '; } };
    for (const [page, start, send, words] of [[staff, 'إخفاء', 'تأكيد', /اكتب السبب الأول/], [own, 'اعتراض على تقييم 4 من 5', 'ابعت الاعتراض', /اكتب سبب الاعتراض/]]) {
      await page.press(start); await page.press(send); let form = page.button(send); while (form.type !== 'form') form = form.parent;
      const said = form.children.find(child => child.props?.role === 'alert'); assert.match(said?.children.join(' ') ?? '', words); assert.equal(page.all().filter(node => node.props.role === 'alert').length, 1);
    }
  } finally { globalThis.FormData = before; staff.close(); own.close(); }
});
