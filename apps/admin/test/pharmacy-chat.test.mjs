import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatTexts, closedNotice, conversationLine, onlyPharmacies, parseConversations, pharmacyNote, shopNote, showsPharmacyMenu } from '../src/app/pharmacy-chat.mjs';

const page = {
  items: [
    { id: 'c1', branchId: 'b1', pharmacyName: 'صيدلية تجريبية', branchLabel: 'فرع المعادي', customerName: 'عميل تجريبي', unread: 2, closed: false, last: { body: 'عندكم الدوا ده؟', mine: false, kind: 'TEXT', createdAtCairo: '17/12/2026، 10:00' } },
    { id: 'c2', branchId: 'b1', pharmacyName: 'صيدلية تجريبية', branchLabel: 'فرع المعادي', customerName: null, unread: 0, closed: true, last: { body: 'صورة', mine: true, kind: 'PHOTO' } },
  ],
  branches: [{ id: 'b1', label: 'فرع المعادي', pharmacyName: 'صيدلية تجريبية', open: true }],
  unreadTotal: 2, retentionDays: 30,
};

test('reads the pharmacy conversations strictly', () => {
  const parsed = parseConversations(page);
  assert.equal(parsed.items.length, 2); assert.equal(parsed.unreadTotal, 2); assert.equal(parsed.retentionDays, 30);
  assert.equal(parsed.items[1].last.photo, true); assert.equal(parsed.items[1].customerName, null);
  assert.throws(() => parseConversations({ items: [{ ...page.items[0], unread: -1 }] }));
  assert.throws(() => parseConversations({}));
  assert.equal(parseConversations({ items: [] }).retentionDays, 30, 'an older service: the default period');
});

test('the menu shows the screen only to pharmacy staff', () => {
  assert.equal(showsPharmacyMenu(page), true);
  assert.equal(showsPharmacyMenu({ items: [], branches: [] }), false);
  assert.equal(showsPharmacyMenu(null), false);
});

test('a list line names the customer and the branch, and a picture as a word', () => {
  const [a, b] = parseConversations(page).items;
  assert.deepEqual(conversationLine(a), { who: 'عميل تجريبي', branch: 'فرع المعادي', preview: { key: null, params: { text: 'عندكم الدوا ده؟' } } });
  assert.deepEqual(conversationLine(b), { who: null, branch: 'فرع المعادي', preview: { key: 'أنت: صورة', params: {} } });
  assert.deepEqual(conversationLine({ ...a, last: null }).preview, { key: 'لسه مفيش رسايل.', params: {} });
});

test('says why it is closed, and that it is not a medicine order', () => {
  assert.equal(closedNotice(parseConversations(page)), '');
  assert.match(closedNotice(parseConversations({ ...page, branches: [{ ...page.branches[0], open: false }] })), /مقفولة/);
  assert.match(closedNotice(parseConversations({ items: [] })), /المحادثة مفتوحة ليها/);
  assert.match(pharmacyNote, /مش طلب دوا/); assert.match(pharmacyNote, /\{days\}/);
});

test('any shop (SHOP_CHAT): its own note and replies, never the pharmacy line', () => {
  const shop = parseConversations({ ...page, items: page.items.map(row => ({ ...row, category: 'RESTAURANT' })), branches: page.branches.map(b => ({ ...b, category: 'RESTAURANT' })) });
  assert.equal(shop.items[0].category, 'RESTAURANT'); assert.equal(onlyPharmacies(shop), false);
  assert.equal(chatTexts('RESTAURANT').note, shopNote); assert.doesNotMatch(shopNote, /دوا/); assert.match(shopNote, /قبل الطلب/);
  assert.equal(chatTexts('PHARMACY').note, pharmacyNote);
  assert.match(closedNotice({ ...shop, branches: shop.branches.map(b => ({ ...b, open: false })) }), /محادثات المحلات/);
  // An older service says no category: it was a pharmacy.
  assert.equal(parseConversations(page).branches[0].category, 'PHARMACY');
});

test('a shop answers with the three quick replies of design v5, which only send their words', async () => {
  const { shopQuick, chatTexts: texts } = await import('../src/app/pharmacy-chat.mjs');
  assert.deepEqual(shopQuick, ['موجود', 'خلصان النهارده', 'هيبقى جاهز خلال 15 دقيقة']);
  assert.deepEqual(texts('RESTAURANT').quick, shopQuick);
});
