import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appointmentBody, canRestore, dayState, parseDays, parsePatient, parsePatients, parseReport, parseStaff, reportFigures, roundTheClock, sameDay, staffBody, stateOf, takesBooking, toTell } from '../src/app/clinic.mjs';
import { askerOf } from '../src/app/support.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { open, service } from './screen.mjs';

// The clinic's pages beside the queue: the days to come, the patients, the revenue and the staff (docs/production/CLINICS.md).
const stubs = { notifications: { default: () => null } }, at = (day, time) => `${day}T${time}:00.000Z`;
const dayRow = (day, extra = {}) => ({ day, opensAt: at(day, '15:00'), closesAt: at(day, '20:00'), closed: null, booked: 0, requested: 0, ...extra });
const days = (rows, extra = {}) => ({ today: '2026-12-31', capacity: 30, queueMode: 'MIXED', days: rows, ...extra });
const booking = (id, status, extra = {}) => ({ id, turnNumber: 1, status, version: 2, visitType: 'EXAM', pricePiasters: 15000, source: 'PHONE', arrivedAt: null, startedAt: null, cancelledByClosure: false, name: 'كمال', phone: '+201000000012', ...extra });
const queue = (day, items = [], extra = {}) => ({ clinic: { id: 'c1', name: 'x', doctorName: 'x', queueMode: 'MIXED', capacity: 30, examPricePiasters: 15000, followUpPricePiasters: 7500, urgentPricePiasters: null }, role: 'DOCTOR', isActive: true, takesPatients: true, day, today: '2026-12-31', now: at('2026-12-31', '12:00'), opensAt: at(day, '15:00'), closesAt: at(day, '20:00'), closed: null, delay: null, revenuePiasters: 0,
  counts: { waiting: 0, coming: items.length, done: 0, noShow: 0, cancelled: 0, booked: items.length }, items, ...extra });
const mine = (role = 'DOCTOR', more = []) => ({ clinics: [{ id: 'c1', name: 'د. تجريبي', doctorName: 'د. تجريبي', addressText: 'شارع أ', role }, ...more], hasShop: false });
const found = (extra = {}) => ({ patients: [{ id: 'p1', name: 'كمال', age: 34, inQueue: false, lastExamDay: '2026-12-26', followUp: { allowed: true, until: '2027-01-09' } }], examPricePiasters: 15000, followUpPricePiasters: 7500, nextTurn: 4, expectedAt: null, ...extra });
const person = (extra = {}) => ({ id: 'p1', name: 'كمال', phone: '+201000000012', ownPhone: null, age: 34, sex: 'MALE', followUp: { allowed: true, until: '2027-01-09', pricePiasters: 7500 }, visits: [{ id: 'v1', day: '2026-12-26', turnNumber: 3, visitType: 'EXAM', pricePiasters: 15000, status: 'COMPLETED' }, { id: 'v0', day: '2026-11-01', turnNumber: 3, visitType: 'EXAM', pricePiasters: 15000, status: 'NO_SHOW' }], ...extra });
const patients = (items, nextPage = null) => ({ items, nextPage }), patient = (id, name, extra = {}) => ({ id, name, phone: '+201000000012', age: 34, lastVisit: '2026-12-26', visits: 4, followUp: { allowed: true, until: '2027-01-09' }, ...extra });
const totals = { revenuePiasters: 52500, loweredPiasters: 7500, exams: 3, urgent: 1, followUps: 1, noShow: 1, booked: 10, fromApp: 3 };

test('answers of the service are read strictly', () => {
  assert.equal(parseDays(days([dayRow('2027-01-01')])).days.length, 1); assert.equal(parsePatients(patients([patient('p', 'x')])).nextPage, null); assert.equal(parsePatient(person()).visits.length, 2);
  const report = { range: 'MONTH', from: '2026-12-01', to: '2026-12-31', months: { current: '2026-12-01', last: '2026-11-01' }, total: totals, days: [{ day: '2026-12-31', ...totals }] }; assert.equal(parseReport(report).days.length, 1);
  for (const broken of [() => parseDays({}), () => parseDays(days([{ day: 'x' }])), () => parsePatients(patients([{ id: 'p' }])), () => parsePatient(person({ sex: 'X' })), () => parsePatient(person({ followUp: { allowed: true } })), () => parseReport({ ...report, total: {} }), () => parseReport({ ...report, range: 'YEAR' }), () => parseStaff({ items: [{ id: 'x' }] })]) assert.throws(broken, ApiError);
});
test('says how full a day is, and takes a booking only where there is room', () => {
  const view = days([]), state = row => dayState(row, 30).text; assert.equal(state(dayRow('d')), 'فيه أماكن'); assert.equal(state(dayRow('d', { requested: 2, booked: 2 })), 'مستنيين تأكيد: 2'); assert.equal(state(dayRow('d', { booked: 30 })), 'العدد كمل'); assert.equal(state(dayRow('d', { closed: { reason: null } })), 'مقفولة'); assert.equal(state(dayRow('d', { opensAt: null, closesAt: null })), 'مش يوم شغل');
  assert.deepEqual([dayRow('d'), dayRow('d', { booked: 30 }), dayRow('d', { closed: { reason: null } }), dayRow('d', { opensAt: null })].map(row => takesBooking(row, view)), [true, false, false, false]); assert.equal(takesBooking(dayRow('d'), { ...view, queueMode: 'WALK_IN' }), false);
  assert.deepEqual([['2027-01-02T02:00:00.000Z', '2027-01-03T02:00:00.000Z'], ['2027-01-02T15:00:00.000Z', '2027-01-02T20:00:00.000Z'], [null, null]].map(([opensAt, closesAt]) => roundTheClock({ opensAt, closesAt })), [true, false, false]);
});
test('who is told by Tayarak, who is called, and whose cancelling is final', () => {
  assert.deepEqual(toTell([booking('a', 'CONFIRMED', { source: 'APP' }), booking('b', 'CONFIRMED'), booking('c', 'REQUESTED', { source: 'APP' })]), { told: 2, call: 1 });
  assert.deepEqual([booking('a', 'CANCELLED'), booking('a', 'CANCELLED', { cancelledByPatient: true }), booking('a', 'CANCELLED', { cancelledByPatient: true, moved: true })].map(row => [canRestore(row), stateOf(row).text]), [[true, 'اتلغى'], [false, 'المريض لغى'], [false, 'أجّل ليوم تاني']]);
});
test('the numbers of a report, and a period with nothing in it', () => {
  assert.deepEqual(reportFigures(totals), { came: 4, average: 13125, cameShare: 80, appShare: 30 }); assert.deepEqual(reportFigures({ revenuePiasters: 0, exams: 0, followUps: 0, noShow: 0, booked: 0, fromApp: 0 }), { came: 0, average: 0, cameShare: null, appShare: null });
  assert.equal(sameDay('2026-12-31T23:30:00.000Z', '2027-01-01'), true, 'half past one in the night in Cairo'); assert.equal(askerOf({ openerRole: 'MERCHANT', openerClinic: true }), 'عيادة'); assert.equal(askerOf({ openerRole: 'MERCHANT', openerClinic: false }), 'محل');
});
test('a new person at the desk, and a booking for another day', () => {
  assert.deepEqual(staffBody({ name: ' نورا ', phone: '+201000000001', email: '' }), { displayName: 'نورا', phone: '+201000000001' }); assert.throws(() => staffBody({ name: '', phone: 'x', email: '' }), /اسم الموظف/); assert.throws(() => staffBody({ name: 'x', phone: 'x', email: 'a@b' }), /الإيميل/);
  assert.deepEqual(appointmentBody({ phone: 'p', found: found(), who: 'new', name: 'ليلى', age: '', sex: 'FEMALE', visitType: 'EXAM', here: false, year: 2027, day: '2027-01-01' }), { phone: 'p', name: 'ليلى', sex: 'FEMALE', visitType: 'EXAM', here: false, day: '2027-01-01', expectedPricePiasters: 15000 });
});

test('the days to come: a day opens beside the list, takes a booking for that day, and the doctor closes it', async () => {
  let items = [booking('a', 'REQUESTED', { source: 'APP' }), booking('b', 'CONFIRMED', { turnNumber: 2, name: 'هدى' })], closed = null; const D = '2027-01-02';
  const session = service((path, { method }) => path === 'clinics' ? mine() : path.endsWith('/days') ? days([dayRow('2027-01-01', { opensAt: null, closesAt: null }), dayRow(D, { booked: items.length, requested: 1, closed })]) : path.includes('/queue?day=') ? queue(D, items, { closed }) : path.endsWith('lookup') ? found() : method === 'DELETE' ? (closed = null, {}) : {}, 'MERCHANT');
  const screen = await open('app/clinic/days/page.tsx', { session, stubs }); assert.match(screen.words(), /مش يوم شغل/); assert.match(screen.words(), /مستنيين تأكيد: 1/);
  await screen.press('حجوزات السبت، 2 يناير'); assert.match(screen.words(), /محجوز 2 من 30/); assert.match(screen.shown().at(-1), /كمال/, 'the opened day comes into view');
  await screen.press('أكّد'); assert.deepEqual(session.sent('a/confirm')[0].body, { expectedVersion: 2 });
  await screen.press('الغي حجز هدى'); assert.equal(session.sent('b/cancel').length, 0, 'it asks first'); await screen.press('أيوه، الغي الحجز'); assert.equal(session.sent('b/cancel').length, 1);
  await screen.press('احجز في اليوم ده'); await screen.type('الموبايل', '01000000012'); assert.deepEqual(session.sent('lookup')[0].body, { phone: '+201000000012', day: D }); assert.doesNotMatch(screen.words(), /موجود في العيادة دلوقتي/);
  await screen.press('احجزله'); assert.deepEqual(session.sent('appointments').at(-1).body, { phone: '+201000000012', patientId: 'p1', visitType: 'FOLLOW_UP', here: false, day: D, expectedPricePiasters: 7500 }); assert.match(screen.words(), /كمال اتحجز يوم السبت/);
  // The age is of today, though the day is in the next year.
  await screen.press('احجز في اليوم ده'); await screen.type('الموبايل', '01000000012'); screen.all().filter(n => n.type === 'input' && n.props.name === 'who').at(-1).props.onChange(); await screen.settle();
  await screen.type('اسم المريض', 'ليلى'); await screen.type('السن (اختياري)', '40'); await screen.press('احجزله'); assert.equal(session.sent('appointments').at(-1).body.birthYear, 1986);
  await screen.press('اقفل اليوم ده'); assert.match(screen.words(), /حجزوا من طيارك: 1\. هيوصلهم إشعار/); assert.match(screen.words(), /حجزوا بالتليفون: 1\. كلّمهم إنت/);
  closed = { reason: 'سفر' }; items = [booking('b', 'CANCELLED', { cancelledByClosure: true })];
  const form = screen.all().find(n => n.type === 'form' && n.children.some(c => c.type === 'ul')); form.props.onSubmit({ preventDefault() {} }); await screen.settle(); assert.equal(session.sent(`days/${D}/closure`).length, 1);
  assert.match(screen.words(), /العيادة مقفولة اليوم ده\. سفر/); assert.throws(() => { if (!screen.button('احجز في اليوم ده')) throw new Error('none'); }); await screen.press('افتح تاني'); assert.equal(session.sent('closure', 'DELETE').length, 1); assert.equal(screen.button('رجّعه للدور').props.disabled, false); screen.close();
});
test('the desk sees the days and closes none', async () => {
  const session = service(path => path === 'clinics' ? mine('RECEPTION') : path.endsWith('/days') ? days([dayRow('2027-01-02')]) : { ...queue('2027-01-02'), role: 'RECEPTION' }, 'MERCHANT'), screen = await open('app/clinic/days/page.tsx', { session, stubs });
  await screen.press('حجوزات السبت، 2 يناير'); assert.ok(screen.button('احجز في اليوم ده')); assert.equal(screen.button('اقفل اليوم ده'), undefined); screen.close();
});
test('the patients: search, a page more, the visits, and a booking on a day that has room', async () => {
  const session = service((path, { body }) => path === 'clinics' ? mine() : path.endsWith('patients/search') ? body.search === 'هدى' ? patients([patient('p2', 'هدى', { visits: 0, lastVisit: null, followUp: { allowed: false, reason: 'NO_EXAM' } })]) : body.search ? patients([]) : body.page ? patients([patient('p3', 'سعاد', { followUp: { allowed: false, reason: 'EXPIRED' } })]) : patients([patient('p1', 'كمال')], 1)
    : path.endsWith('patients/p1') ? person() : path.endsWith('/queue') ? queue('2026-12-31', [], { closed: { reason: null } }) : path.endsWith('/days') ? days([dayRow('2027-01-01', { booked: 30 }), dayRow('2027-01-02')]) : found(), 'MERCHANT');
  const screen = await open('app/clinic/patients/page.tsx', { session }), wait = async () => { await new Promise(done => setTimeout(done, 380)); await screen.settle(); };
  assert.match(screen.words(), /كمال .*لحد 9 يناير/); await screen.press('عرض أكتر'); assert.match(screen.words(), /كمال.*سعاد .*خلصت/);
  await screen.press('زيارات كمال'); assert.match(screen.words(), /34 سنة • ذكر • 01000000012/); assert.match(screen.words(), /الإعادة بـ75\.00 .* لحد السبت، 9 يناير/); assert.match(screen.words(), /ماحضرش/);
  await screen.press('احجز دور'); const choice = screen.field('اليوم'); assert.deepEqual([choice.props.value, choice.children.length], ['2027-01-02', 1], 'today is closed and Friday is full'); assert.equal(screen.field('الموبايل').props.value, '01000000012');
  await screen.press('احجزله'); assert.deepEqual([session.sent('appointments')[0].body.patientId, session.sent('appointments')[0].body.day], ['p1', '2027-01-02']);
  await screen.type('اسم المريض أو موبايله', 'هد'); await screen.type('اسم المريض أو موبايله', 'هدى'); await wait(); assert.deepEqual(session.sent('patients/search').map(call => call.body.search).filter(Boolean), ['هدى'], 'one search for the whole word'); assert.match(screen.words(), /هدى .*أول مرة/);
  await screen.type('اسم المريض أو موبايله', 'زد'); await wait(); assert.match(screen.words(), /مفيش مريض بالاسم/); screen.close();
});
test('the report: the month first, then the period that is pressed', async () => {
  const session = service(path => path === 'clinics' ? mine() : { range: path.split('=')[1], from: '2026-12-01', to: '2026-12-31', months: { current: '2026-12-01', last: '2026-11-01' }, total: totals, days: path.endsWith('LAST_MONTH') ? [] : [{ day: '2026-12-30', ...totals }] }, 'MERCHANT');
  const screen = await open('app/clinic/report/page.tsx', { session }); assert.match(screen.words(), /إيراد ديسمبر 525\.00.*منهم مستعجل: 1.*نزل من الأسعار 75\.00/); assert.match(screen.words(), /حضروا 4 80% /); assert.match(screen.words(), /جم من طيارك 3 30% /); assert.match(screen.words(), /متوسط الزيارة 131\.25/); assert.match(screen.words(), /الأربعاء، 30 ديسمبر/);
  await screen.press('نوفمبر'); assert.match(screen.words(), /إيراد نوفمبر/); assert.match(screen.words(), /لسه مفيش زيارات في المدة دي/); await screen.press('النهارده'); assert.match(screen.words(), /إيراد النهارده/); assert.doesNotMatch(screen.words(), /يوم بيوم/); screen.close();
});
test('the staff: somebody new gets a code, and stopping asks first', async () => {
  let rows = []; const session = service((path, { method, body }) => { if (path === 'clinics') return mine(); if (path.endsWith('/code')) return { emailed: false, setupCode: 'SYNTHETIC-CODE' }; if (method === 'POST') { rows = [{ id: 'u1', displayName: body.displayName, phone: body.phone, isActive: true, activated: false, lastSeenAt: null }]; return { id: 'u1' }; } return { items: rows }; }, 'MERCHANT');
  globalThis.location ??= { origin: 'http://127.0.0.1' };
  const screen = await open('app/clinic/staff/page.tsx', { session }); assert.match(screen.words(), /لسه مفيش موظفين/); assert.match(screen.words(), /مايشوفش: الإيرادات والتقرير/);
  await screen.press('ضيف موظف'); await screen.type('الاسم', 'نورا'); await screen.press('ضيف الموظف'); assert.equal(session.sent('staff').length, 0, 'no phone yet'); await screen.type('الموبايل', '01000000001'); await screen.press('ضيف الموظف');
  assert.deepEqual(session.sent('staff')[0].body, { displayName: 'نورا', phone: '+201000000001' }); assert.match(screen.words(), /نورا اتضاف/); assert.match(screen.words(), /لسه ما دخلش/);
  await screen.press('كود التفعيل'); assert.match(screen.words(), /SYNTHETIC-CODE/); await screen.press('نورا شغال'); assert.equal(session.sent('staff/u1', 'PATCH').length, 0); await screen.press('أيوه، وقّفه'); assert.deepEqual(session.sent('staff/u1', 'PATCH')[0].body, { isActive: false }); screen.close();
});
test('the doctor’s pages say so to anybody else, and the clinic in hand stays in hand', async () => {
  for (const page of ['patients', 'report', 'staff']) { const screen = await open(`app/clinic/${page}/page.tsx`, { session: service(() => mine('RECEPTION'), 'MERCHANT') }); assert.match(screen.words(), /للدكتور بس/, page); screen.close(); }
  const session = service(path => path === 'clinics' ? mine('DOCTOR', [{ id: 'c2', name: 'د. تجريبي', doctorName: 'د. تجريبي', addressText: 'شارع ب', role: 'DOCTOR' }]) : { items: [] }, 'MERCHANT');
  const screen = await open('app/clinic/staff/page.tsx', { session }), choice = screen.all().find(n => n.type === 'select'); assert.match(screen.words(), /د\. تجريبي • شارع ب/); choice.props.onChange({ target: { value: 'c2' } }); await screen.settle(); assert.equal(session.calls.at(-1).path, 'clinics/c2/staff');
  await screen.close();
});
test('a clinic asks for help without a word about orders', async () => {
  const session = service(path => path === 'regions' ? [{ id: 'r1', name: 'x' }] : { items: [], nextBefore: null }, 'MERCHANT'), screen = await open('app/clinic/help/page.tsx', { session, stubs });
  await screen.press('اطلب مساعدة'); assert.doesNotMatch(screen.words(), /عن أنهي طلب|المندوب|المنيو/); assert.match(screen.words(), /الفلوس والدفع/); assert.equal(session.calls.some(call => call.path.startsWith('vendor-orders')), false); screen.close();
});
