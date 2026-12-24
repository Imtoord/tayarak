import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { orderAnswer, parseFound, parseOrderFacts, parseThread, parseTickets, plain, ticketState } from '../src/app/support.mjs';
import { ApiError, WebSession } from '../src/app/web-session.mjs';

const at = '2026-12-03T10:00:00.000Z';
const ticket = (change = {}) => ({ id: 't1', code: 'ABC123', topic: 'LATE', status: 'OPEN', version: 0, orderId: null, orderCode: null, createdAt: at, lastMessageAt: at, preview: 'x', ...change });
const message = (change = {}) => ({ id: 'm1', body: 'أهلاً', fromStaff: false, mine: true, createdAt: at, ...change });
const shop = (status, name = 'مخبز') => ({ id: 's1', name, status, itemTotalPiasters: 100, readyAt: null, items: ['عيش × 2'] });
const facts = (change = {}) => ({ id: 'o1', code: 'ABC123', status: 'CONFIRMED', createdAt: at, customerName: 'منى', productsTotalPiasters: 100, deliveryFeePiasters: 10, riderName: null, cancellation: null, shops: [shop('READY')], tickets: [], ...change });

test('reads help requests strictly', () => {
  assert.equal(parseTickets({ items: [ticket()], nextBefore: 't1' }).nextBefore, 't1'); assert.equal(parseThread({ ...ticket(), messages: [message()] }).messages.length, 1);
  for (const bad of [null, { items: [ticket({ topic: 'toString' })] }, { items: [ticket({ status: 'GONE' })] }, { items: [ticket({ id: '../x' })] }, { items: [ticket({ lastMessageAt: 'x' })] }]) assert.throws(() => parseTickets(bad), ApiError);
  for (const bad of [ticket(), { ...ticket(), messages: [message({ body: null })] }, { ...ticket(), messages: [message({ fromStaff: 1 })] }]) assert.throws(() => parseThread(bad), ApiError);
  assert.equal(parseFound({ items: [{ id: 'o1', code: 'A', status: 'DELIVERED', createdAt: at, customerName: 'م', shopCount: 2 }] }).length, 1); assert.throws(() => parseFound({ items: [{ id: 'o1', status: 'NOPE' }] }), ApiError);
  assert.equal(parseOrderFacts(facts()).id, 'o1'); assert.throws(() => parseOrderFacts(facts({ productsTotalPiasters: 1.5 })), ApiError);
  assert.equal(parseOrderFacts(facts({ goodsPiasters: 7 })).goodsPiasters, 7); assert.equal(parseOrderFacts(facts()).goodsPiasters, facts().productsTotalPiasters); assert.throws(() => parseOrderFacts(facts({ goodsPiasters: 1.5 })), ApiError);
});
test('a refused help request says what to do next, in the words of the service', async () => {
  const service = readFileSync(new URL('../../api/src/support/support.ts', import.meta.url), 'utf8');
  for (const [message, text] of [['Finish an open request first', /5 طلبات مساعدة مفتوحة/], ['Open a new request', /افتح طلب جديد/]]) {
    assert.ok(service.includes(`ConflictException('${message}')`), message);
    await assert.rejects(new WebSession(async () => Response.json({ message }, { status: 409 })).request('support/tickets', { method: 'POST', body: {}, public: true }), error => error.status === 409 && text.test(error.message), message);
  }
});
test('says whose turn it is, for the team and for the shop', () => {
  assert.equal(ticketState(ticket(), true).label, 'مستني ردنا'); assert.equal(ticketState(ticket(), false).label, 'مستني رد طيارك');
  assert.equal(ticketState(ticket({ status: 'WAITING', unread: true }), false).label, 'رد جديد'); assert.equal(ticketState(ticket({ status: 'RESOLVED' }), true).label, 'اتقفل');
});
test('answers where the order is in one line', () => {
  assert.match(orderAnswer(facts()), /ولسه مفيش مندوب قبل الطلب/); assert.match(orderAnswer(facts({ shops: [shop('PREPARING')] })), /مستنيين المحلات: مخبز/);
  assert.match(orderAnswer(facts({ riderName: 'كريم', shops: [shop('PREPARING')] })), /كريم قبل الطلب\. لسه بيجهّز: مخبز/); assert.match(orderAnswer(facts({ status: 'OUT_FOR_DELIVERY', riderName: 'كريم' })), /في الطريق للعميل مع كريم/);
  assert.match(orderAnswer(facts({ status: 'CANCELLATION_REQUESTED', cancellation: { status: 'REQUESTED', createdAt: at } })), /مفيش قرار/); assert.equal(plain('\u2066 50 \u2069'), '50');
});
test('a pickup order is answered from the shop: the customer collects it, and no Rider is coming', () => {
  const pickup = change => orderAnswer(facts({ kind: 'STORE', fulfilment: 'PICKUP', ...change }));
  assert.equal(pickup({ status: 'PENDING_CONFIRMATION', shops: [shop('PENDING')] }), 'استلام من المحل. مستنيين المحل يقبل: مخبز.');
  assert.equal(pickup({ shops: [shop('PREPARING')] }), 'استلام من المحل. لسه بيجهّز: مخبز.');
  assert.equal(pickup({ shops: [shop('READY')] }), 'الطلب جاهز في المحل، والعميل يقدر يروح يستلمه: مخبز.');
  assert.equal(pickup({ status: 'DELIVERED', shops: [shop('DELIVERED')] }), 'العميل استلم الطلب من المحل.');
  assert.equal(pickup({ status: 'CANCELLED', shops: [shop('CANCELLED')] }), 'الطلب اتلغى.');
  for (const status of ['PENDING', 'ACCEPTED', 'PREPARING', 'READY']) assert.doesNotMatch(pickup({ shops: [shop(status)] }), /مندوب/, status);
});
test('a parcel and a ride have no shop, so the answer never names one', () => {
  const say = (kind, change) => orderAnswer(facts({ kind, fulfilment: 'DELIVERY', shops: [], ...change }));
  assert.deepEqual([say('PARCEL'), say('PARCEL', { riderName: 'كريم' }), say('PARCEL', { status: 'OUT_FOR_DELIVERY', riderName: 'كريم' }), say('PARCEL', { status: 'DELIVERED' })],
    ['الطرد لسه مستني مندوب يقبله.', 'المندوب كريم رايح ياخد الطرد من المرسل.', 'الطرد مع المندوب كريم في الطريق.', 'الطرد اتسلم.']);
  assert.deepEqual([say('RIDE'), say('RIDE', { status: 'PICKING_UP', riderName: 'كريم' }), say('RIDE', { status: 'OUT_FOR_DELIVERY', riderName: 'كريم' }), say('RIDE', { status: 'DELIVERED' })],
    ['المشوار لسه بيدوّر على مندوب.', 'المندوب كريم قبل المشوار، ولسه مابدأش.', 'العميل مع المندوب كريم في الطريق.', 'المشوار خلص.']);
  for (const kind of ['PARCEL', 'RIDE']) for (const status of ['CONFIRMED', 'PICKING_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']) for (const riderName of [null, 'كريم']) assert.doesNotMatch(say(kind, { status, riderName }), /محل|الطلب/, `${kind} ${status}`);
});
test('reads what was taken off a shop order apart from what is left', () => {
  const row = parseOrderFacts(facts({ kind: 'STORE', fulfilment: 'DELIVERY', shops: [{ ...shop('READY'), items: [], removed: ['عيش × 2'] }] })); assert.deepEqual(row.shops[0].removed, ['عيش × 2']);
  for (const broken of [facts({ shops: [{ ...shop('READY'), removed: 'x' }] }), facts({ kind: 'TELEPORT' }), facts({ fulfilment: 'DRONE' })]) assert.throws(() => parseOrderFacts(broken), ApiError);
});
test('a real order being cancelled waits for the shop, not for a review; a disputed one was delivered', () => {
  assert.match(orderAnswer(facts({ status: 'CANCELLATION_REQUESTED', canCancelLive: true, riderName: 'كريم' })), /مستنيين المحل يرجّع فلوس المندوب/);
  assert.match(orderAnswer(facts({ status: 'DISPUTED', canCancelLive: false, riderName: 'كريم' })), /اتسلم، والعميل قال/);
  assert.equal(parseOrderFacts(facts({ canCancelLive: true })).canCancelLive, true); assert.throws(() => parseOrderFacts(facts({ canCancelLive: 'yes' })), ApiError);
});
