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
test('a real order being cancelled waits for the shop, not for a review; a disputed one was delivered', () => {
  assert.match(orderAnswer(facts({ status: 'CANCELLATION_REQUESTED', canCancelLive: true, riderName: 'كريم' })), /مستنيين المحل يرجّع فلوس المندوب/);
  assert.match(orderAnswer(facts({ status: 'DISPUTED', canCancelLive: false, riderName: 'كريم' })), /اتسلم، والعميل قال/);
  assert.equal(parseOrderFacts(facts({ canCancelLive: true })).canCancelLive, true); assert.throws(() => parseOrderFacts(facts({ canCancelLive: 'yes' })), ApiError);
});
