// A pharmacy's numbered invoice in the portal: the form beside the prescription, the page of invoices, the card in the
// conversation and the order it becomes (docs/production/PHARMACY_INVOICES.md). Synthetic medicines and people only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHistory } from '../src/app/chat.mjs';
import { draftOf, draftTotal, emptyLine, invoiceBody, lineTotal, parseInvoice, parseInvoices, showsInvoices } from '../src/app/pharmacy-invoice.mjs';
import { orderLines } from '../src/app/substitutions.mjs';
import { open, service } from './screen.mjs';

URL.createObjectURL = () => 'blob:synthetic'; URL.revokeObjectURL = () => {};
const line = (name, qty, unit, more = {}) => ({ name, qty, unitPricePiasters: unit, totalPiasters: qty * unit, substitute: false, unavailable: false, ...more });
const invoice = (more = {}) => ({ id: 'inv1', number: 'RX-482913', conversationId: 'c1', state: 'WAITING', wasOrdered: false, version: 0, totalPiasters: 13550, note: 'بعد الأكل', detailsDeleted: false, createdAt: '2026-12-31T10:00:00.000Z', customerName: 'عميل تجريبي', replacedByNumber: null,
  lines: [line('دوا تجريبي أ', 2, 4500), line('دوا تجريبي ب', 1, 4550, { substitute: true }), line('دوا تجريبي ج', 1, 0, { unavailable: true })], ...more });
const message = (id, sequence, more = {}) => ({ id, sequence, body: 'x', kind: 'TEXT', senderRole: 'CUSTOMER', mine: false, fromStaff: false, createdAt: '2026-12-31T09:00:00.000Z', createdAtCairo: '31/12/2026، 11:00 ص', replyTo: null, reactions: [], ...more });
const history = (items, more = {}) => ({ items, closed: false, invoicesOpen: true, unreadCount: 0, peerReadSequence: 0, nextBefore: null, ...more });

test('an invoice that does not add up, or says an unknown state, is never shown', () => {
  assert.equal(parseInvoice(invoice()).lines.length, 3);
  assert.throws(() => parseInvoice(invoice({ totalPiasters: 13551 }))); assert.throws(() => parseInvoice(invoice({ state: 'PAID' }))); assert.throws(() => parseInvoice(null));
  // After the names were deleted there is nothing left to add up.
  assert.equal(parseInvoice(invoice({ detailsDeleted: true, lines: [] })).totalPiasters, 13550);
  assert.throws(() => parseInvoices({ items: [], nextBefore: null }));
});

test('what is typed becomes whole piasters, and the first thing missing is named', () => {
  const typed = (more = {}) => ({ ...emptyLine(), name: ' دوا أ ', qty: '٢', price: '٤٥٫٥', ...more });
  assert.equal(lineTotal(typed()), 9100); assert.equal(lineTotal(emptyLine()), null); assert.equal(lineTotal(typed({ unavailable: true })), 0);
  assert.equal(draftTotal([typed(), emptyLine(), typed({ unavailable: true })]), 9100);
  assert.deepEqual(invoiceBody([typed({ substitute: true }), { ...emptyLine(), name: 'دوا ب', unavailable: true }, emptyLine()], '  ', true).body,
    { confirmed: true, lines: [{ name: 'دوا أ', qty: 2, unitPricePiasters: 4550, substitute: true }, { name: 'دوا ب', unavailable: true }] });
  for (const [lines, sure, reason] of [[[emptyLine()], true, /دوا واحد/], [[typed({ name: '' })], true, /من غير اسم/], [[typed({ qty: '0' })], true, /الكمية/], [[typed({ qty: '101' })], true, /الكمية/], [[typed({ price: '' })], true, /سعر/], [[typed({ price: '1.234' })], true, /سعر/],
    [[typed({ unavailable: true })], true, /كل الأدوية/], [[typed()], false, /الإقرار/]]) { const { body, problem } = invoiceBody(lines, '', sure); assert.equal(body, undefined); assert.match(problem, reason); }
  // An invoice copied into the form and sent again says the same.
  assert.deepEqual(invoiceBody(draftOf(parseInvoice(invoice())), '', true).body.lines.map(l => l.unitPricePiasters), [4500, 4550, undefined]);
});

test('the menu, the conversation and the order know an invoice; an older service knows none', () => {
  assert.equal(showsInvoices({ branches: [{ invoicesOpen: true }] }), true); assert.equal(showsInvoices({ branches: [{ open: true }] }), false); assert.equal(showsInvoices(null), false);
  assert.equal(parseHistory(history([message('m1', 1, { kind: 'INVOICE', invoice: invoice() })])).items[0].invoice.number, 'RX-482913');
  assert.equal(parseHistory({ items: [message('m1', 1)] }).items[0].invoice, null); assert.equal(parseHistory({ items: [] }).invoicesOpen, false);
  const item = { id: 'i1', productNameSnapshot: 'طلب صيدلية RX-482913', qty: 1, unitPricePiasters: 13550, pharmacyInvoice: { id: 'inv1', number: 'RX-482913' } };
  assert.deepEqual(orderLines([item])[0].invoice, { id: 'inv1', number: 'RX-482913' }); assert.equal(orderLines([{ ...item, pharmacyInvoice: undefined }])[0].invoice, null);
});

const form = async (draft, answer) => {
  const session = service((path, call) => call.method === 'GET' && path.includes('/photos/') ? {} : path === 'pharmacy-chats/c1/chat' ? history([message('p1', 1, { kind: 'PHOTO' }), message('p2', 2, { kind: 'PHOTO' }), message('mine', 3, { kind: 'PHOTO', senderRole: 'MERCHANT', mine: true })]) : answer(path, call), 'MERCHANT');
  let sent = 0;
  const screen = await open('app/invoice-form.tsx', { props: { session, expired() {}, draft: { conversationId: 'c1', customerName: 'عميل تجريبي', from: null, correct: false, ...draft }, onSent() { sent++; }, onBack() {} } });
  return { session, screen, sent: () => sent, tick: async () => { screen.field('راجعت الروشتة').props.onChange({ target: { checked: true } }); await screen.settle(); } };
};

test('the pharmacist reads the newest prescription, writes the prices and sends one invoice', async () => {
  const { session, screen, sent, tick } = await form({}, () => ({ id: 'inv1' }));
  const asked = () => session.calls.filter(c => c.path.includes('/photos/')).map(c => c.path.split('/').pop());
  assert.deepEqual(asked(), ['p2'], 'the last picture of the customer, never the shop’s own');
  await screen.press('الصورة الأقدم'); assert.deepEqual(asked(), ['p2', 'p1']);
  await screen.press('لف الصورة'); await screen.press('كبّر الصورة');
  const picture = screen.all().find(n => n.type === 'img'); assert.equal(picture.props['data-turn'], 1); assert.equal(picture.props['data-zoom'], 1);
  await screen.type('اسم الدوا', 'دوا تجريبي'); await screen.type('الكمية', '2'); await screen.type('سعر الواحدة', '45.5');
  assert.match(screen.words(), /91/);
  await screen.press('ابعت الفاتورة'); assert.match(screen.words(), /علّم على الإقرار/); assert.equal(session.sent('/invoices').length, 0);
  await tick();
  // A change after the statement needs it again.
  await screen.type('سعر الواحدة', '46'); await screen.press('ابعت الفاتورة'); assert.equal(session.sent('/invoices').length, 0);
  await tick(); await screen.press('ابعت الفاتورة');
  const [call] = session.sent('/invoices'); assert.equal(call.path, 'pharmacy-chats/c1/invoices'); assert.ok(call.key);
  assert.deepEqual(call.body, { confirmed: true, lines: [{ name: 'دوا تجريبي', qty: 2, unitPricePiasters: 4600 }] }); assert.equal(sent(), 1);
  screen.close();
});

test('a correction starts from the old lines and takes their place; a refusal keeps what was written', async () => {
  const { ApiError } = await import('../src/app/web-session.mjs');
  let refuse = true;
  const { session, screen, sent, tick } = await form({ from: parseInvoice(invoice()), correct: true }, () => { if (refuse) throw new ApiError(409, 'العميل طلب الفاتورة دي خلاص، فهي زي ما هي.', true); return { id: 'inv2' }; });
  assert.match(screen.words(), /تعديل فاتورة RX-482913/); await tick(); await screen.press('ابعت الفاتورة');
  assert.match(screen.words(), /طلب الفاتورة دي خلاص/); assert.equal(sent(), 0); assert.equal(screen.field('اسم الدوا').props.value, 'دوا تجريبي أ');
  refuse = false; await screen.press('ابعت الفاتورة'); assert.equal(sent(), 1); assert.equal(session.sent('/invoices').at(-1).body.replacesId, 'inv1');
  screen.close();
});

test('«فواتير الروشتات»: what waits comes first, a cancel is asked twice, and an ordered one can only be copied', async () => {
  const session = service(path => path.startsWith('pharmacy-chats') ? history([]) : path.includes('/cancel') ? { id: 'inv1' } : { items: [path.includes('ORDERED') ? invoice({ state: 'PREPARING', wasOrdered: true }) : invoice()], nextBefore: null, waiting: 1 }, 'MERCHANT');
  const screen = await open('app/merchant/invoices/page.tsx', { props: {}, stubs: { 'session-gate': { default: ({ children }) => children(session, () => {}) } } });
  assert.equal(session.calls[0].path, 'pharmacy-invoices?status=SENT'); assert.match(screen.words(), /RX-482913/); assert.match(screen.words(), /مش متوفر/);
  await screen.press('إلغاء الفاتورة'); assert.equal(session.sent('/cancel').length, 0); await screen.press('الغيها');
  assert.deepEqual(session.sent('/cancel')[0].body, { expectedVersion: 0 });
  await screen.press('اتطلبت'); assert.equal(screen.button('عدّلها'), undefined); await screen.press('فاتورة جديدة زيها');
  assert.match(screen.words(), /فاتورة جديدة • عميل تجريبي/); assert.equal(screen.field('اسم الدوا').props.value, 'دوا تجريبي أ');
  screen.close();
});
