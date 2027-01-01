import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ageText, appointmentBody, clinicAccess, historyLine, likelySeen, lineUp, localPhone, loweredPrice, nextMorning, otherVisits, parseLookup, parseMine, parseQueue, parseSettings, settingsBody, settingsForm, stateOf, usualPeriod } from '../src/app/clinic.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { open, service } from './screen.mjs';

const row = (turnNumber, status, extra = {}) => ({ id: `a${turnNumber}`, turnNumber, status, version: 3, visitType: 'EXAM', pricePiasters: 15000, source: 'PHONE', arrivedAt: '2026-12-31T16:00:00.000Z', startedAt: status === 'IN_PROGRESS' ? '2026-12-31T16:12:00.000Z' : null, cancelledByClosure: false, name: `مريض ${turnNumber}`, phone: `+20100000000${turnNumber}`, ...extra });
const queue = (items, extra = {}) => { const n = (...s) => items.filter(i => s.includes(i.status)).length; return { clinic: { id: 'c1', name: 'عيادة تجريبية', doctorName: 'د. تجريبي', queueMode: 'MIXED', capacity: 30, examPricePiasters: 15000, followUpPricePiasters: 7500, urgentPricePiasters: null }, role: 'RECEPTION', isActive: true, day: '2026-12-31', today: '2026-12-31', now: '2026-12-31T16:20:00.000Z', takesPatients: true, opensAt: '2026-12-31T15:00:00.000Z', closesAt: '2026-12-31T20:00:00.000Z', closed: null, delay: null,
  counts: { waiting: n('ARRIVED'), coming: n('CONFIRMED', 'REQUESTED'), done: n('COMPLETED'), noShow: n('NO_SHOW'), cancelled: n('CANCELLED'), booked: items.length - n('CANCELLED', 'NO_SHOW') }, items, unfinished: null, ...extra }; };
const mine = (role = 'RECEPTION', hasShop = false) => ({ clinics: [{ id: 'c1', name: 'عيادة تجريبية', doctorName: 'د. تجريبي', role }], hasShop });
const settings = () => ({ clinicId: 'c1', name: 'x', doctorName: 'y', today: '2026-12-31', isActive: true, ready: true, version: 4, examPricePiasters: 15000, followUpPricePiasters: 7550, urgentPricePiasters: 30000, followUpWindowDays: 14, maxFollowUps: 1, queueMode: 'MIXED', dailyCapacity: 30, averageMinutes: 12, autoConfirm: true, hours: [{ weekday: 6, openMinute: 1020, closeMinute: 1500 }, { weekday: 0, openMinute: 600, closeMinute: 780 }, { weekday: 0, openMinute: 1020, closeMinute: 1320 }], daysOff: [{ day: '2027-01-07', reason: null }], stranded: [] });
const found = (extra = {}) => ({ patients: [{ id: 'p1', name: 'كمال', age: 34, inQueue: false, lastExamDay: '2026-12-26', followUp: { allowed: true, until: '2027-01-09' } }, { id: 'p2', name: 'سلمى', age: null, inQueue: false, lastExamDay: null, followUp: { allowed: false, reason: 'NO_EXAM', until: null } }], examPricePiasters: 15000, followUpPricePiasters: 7500, urgentPricePiasters: null, nextTurn: 15, expectedAt: '2026-12-31T18:10:00.000Z', ...extra });

test('answers of the service are read strictly', () => {
  assert.equal(parseQueue(queue([row(1, 'ARRIVED')])).items.length, 1); assert.equal(parseSettings(settings()).version, 4); assert.equal(parseLookup(found()).nextTurn, 15);
  for (const broken of [null, {}, queue([row(1, 'LOST')]), queue([row(1, 'ARRIVED', { pricePiasters: -1 })]), queue([], { role: 'ADMIN' }), queue([], { role: 'DOCTOR' }), queue([], { counts: {} }), queue([], { unfinished: { day: '2026-12-30', items: [{}] } })]) assert.throws(() => parseQueue(broken), ApiError);
  assert.throws(() => parseSettings({ ...settings(), hours: [{}] }), ApiError); assert.throws(() => parseLookup({ ...found(), patients: [{}] }), ApiError); assert.throws(() => parseMine({ clinics: [{ id: 'x', name: 'x', doctorName: 'x', role: 'OWNER' }], hasShop: false }), ApiError);
});
test('the menu follows what the account does at a clinic', () => {
  assert.equal(clinicAccess(parseMine({ clinics: [], hasShop: true })), null);
  assert.deepEqual(clinicAccess(parseMine(mine())), { role: 'RECEPTION', only: true });
  assert.deepEqual(clinicAccess(parseMine(mine('DOCTOR', true))), { role: 'DOCTOR', only: false });
});
test('the next one in is the lowest number in the clinic, or whoever came first where that is the rule', () => {
  const items = [row(2, 'CONFIRMED'), row(5, 'ARRIVED', { arrivedAt: '2026-12-31T15:10:00.000Z' }), row(4, 'ARRIVED', { arrivedAt: '2026-12-31T15:20:00.000Z' }), row(1, 'IN_PROGRESS'), row(3, 'CANCELLED')], view = queue(items);
  const line = lineUp(view); assert.equal(line.inside.id, 'a1'); assert.deepEqual(line.waiting.map(r => r.id), ['a4', 'a5']); assert.deepEqual(line.coming.map(r => r.id), ['a2']);
  assert.deepEqual(lineUp({ ...view, clinic: { ...view.clinic, queueMode: 'WALK_IN' } }).waiting.map(r => r.id), ['a5', 'a4']);
});
test('says ages as people do', () => { assert.deepEqual([0, 1, 2, 8, 34].map(ageText), ['أقل من سنة', 'سنة واحدة', 'سنتين', '8 سنين', '34 سنة']); });
test('says the state, the history and the phone as people read them', () => {
  assert.match(stateOf(row(1, 'CANCELLED', { cancelledByClosure: true })).text, /قفلت/); assert.equal(stateOf(row(1, 'CANCELLED')).text, 'اتلغى');
  assert.equal(historyLine(row(1, 'ARRIVED')), '', 'the desk is told nothing about earlier visits'); assert.equal(historyLine(row(1, 'ARRIVED', { visitsBefore: 0, examDaysAgo: null })), 'أول مرة');
  assert.equal(historyLine(row(1, 'ARRIVED', { visitType: 'FOLLOW_UP', visitsBefore: 1, examDaysAgo: 5 })), 'كشف من 5 أيام'); assert.equal(localPhone('+201012345678'), '01012345678'); assert.equal(localPhone('+966500000000'), '+966500000000');
});
test('settings come back as they were shown, and the night hour belongs to the evening before', () => {
  const form = settingsForm(settings()); assert.deepEqual(form.week[6], [{ open: '17:00', close: '01:00' }]); assert.deepEqual([form.exam, form.followUp], ['150', '75.50']); assert.equal(nextMorning(form.week[6][0]), true); assert.equal(nextMorning(form.week[0][0]), false);
  const { hours, daysOff, stranded, today, clinicId, name, doctorName, version, isActive, ready, ...rest } = settings(); assert.deepEqual(settingsBody(form, version), { expectedVersion: 4, ...rest, hours });
  assert.equal(settingsBody({ ...form, exam: '١٥٠', followUp: '0' }, 4).followUpPricePiasters, 0, 'a free follow-up, and Arabic digits');
  const says = (change, words) => assert.throws(() => settingsBody({ ...form, ...change }, 4), error => error instanceof ApiError && words.test(error.message));
  says({ exam: '' }, /سعر الكشف/); says({ exam: '50' }, /أكبر من سعر الكشف/); says({ exam: '999999' }, /كبير زيادة/); says({ urgent: '100' }, /المستعجل أقل/); assert.equal(settingsBody({ ...form, urgent: ' ' }, 4).urgentPricePiasters, null); says({ capacity: '0' }, /من 1 لـ 200/); says({ minutes: 'x' }, /من 3 لـ 120/);
  says({ week: { ...form.week, 1: [{ open: '17:00', close: '' }] } }, /الاتنين: اختار/); says({ week: { ...form.week, 1: [{ open: '02:00', close: '10:00' }] } }, /4 الصبح أو بعدها/); says({ week: { ...form.week, 1: [{ open: '17:00', close: '05:00' }] } }, /آخرها 4/); says({ week: { ...form.week, 1: [{ open: '10:00', close: '14:00' }, { open: '13:00', close: '15:00' }] } }, /متداخلة/);
  assert.deepEqual(usualPeriod(form.week, 1), form.week[0]); assert.deepEqual(usualPeriod({ 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }, 1), [{ open: '17:00', close: '22:00' }]);
});
test('a new appointment carries the price that was shown', () => {
  const base = { phone: '+201000000012', found: found(), who: 'p1', name: '', age: '', visitType: 'FOLLOW_UP', here: false, year: 2026 };
  assert.deepEqual(appointmentBody(base), { phone: base.phone, patientId: 'p1', visitType: 'FOLLOW_UP', here: false, expectedPricePiasters: 7500 });
  assert.deepEqual(appointmentBody({ ...base, who: 'new', name: ' ليلى ', age: '٣٤', visitType: 'EXAM' }), { phone: base.phone, name: 'ليلى', birthYear: 1992, visitType: 'EXAM', here: false, expectedPricePiasters: 15000 });
  assert.throws(() => appointmentBody({ ...base, who: 'new' }), /اسم/); assert.throws(() => appointmentBody({ ...base, who: 'new', name: 'x', age: '200' }), /السن/);
});

// The alerts have their own timer and their own tests (docs/production/PUSH.md).
const stubs = { notifications: { default: () => null } };
const desk = (view, role = 'RECEPTION', more = () => ({})) => service((path, request) => path === 'clinics' ? mine(role) : path.endsWith('/queue') ? view() : more(path, request), 'MERCHANT');
test('one press finishes the one inside and lets the next in, and names both', async () => {
  let items = [row(5, 'IN_PROGRESS', { name: 'أمينة' }), row(6, 'ARRIVED', { name: 'هدى' }), row(8, 'CONFIRMED', { name: 'سعاد' })];
  const session = desk(() => queue(items)), screen = await open('app/clinic/page.tsx', { stubs, session });
  assert.match(screen.words(), /أمينة/); assert.match(screen.words(), /6 • هدى/); assert.equal(screen.button('ضيف مريض').props.disabled, false);
  await screen.press('خلصت، دخّل اللي بعده');
  assert.deepEqual(session.sent('queue/next')[0].body, { currentId: 'a5', nextId: 'a6' }); assert.match(screen.words(), /هدى دخل للدكتور/);
  assert.equal(screen.button('خلصت، دخّل اللي بعده').props.disabled, true, 'a second press right after it does nothing');
  await screen.press('وصل'); assert.deepEqual(session.sent('a8/arrive')[0].body, { expectedVersion: 3 });
  await screen.press('خطوات تانية لـسعاد'); await screen.press('إلغاء الحجز'); assert.equal(session.sent('a8/cancel').length, 0, 'it asks first'); await screen.press('أيوه، الغي الحجز'); assert.equal(session.sent('a8/cancel').length, 1);
  screen.close();
});
test('the desk sees no revenue, and the doctor sees it with the history', async () => {
  const items = [row(1, 'COMPLETED', { visitsBefore: 0, examDaysAgo: null }), row(2, 'ARRIVED', { visitsBefore: 3, examDaysAgo: null })];
  let screen = await open('app/clinic/page.tsx', { stubs, session: desk(() => queue(items.map(({ visitsBefore, examDaysAgo, ...rest }) => rest))) }); assert.doesNotMatch(screen.words(), /إيراد/); screen.close();
  screen = await open('app/clinic/page.tsx', { stubs, session: desk(() => queue(items, { role: 'DOCTOR', revenuePiasters: 15000 }), 'DOCTOR') });
  assert.match(screen.words(), /إيراد النهارده 150\.00/); assert.match(screen.words(), /زيارات قبل كده: 3/); assert.match(screen.words(), /مفيش حد عند الدكتور/); screen.close();
});
test('a closed day takes nobody and can be opened again', async () => {
  const session = desk(() => queue([row(1, 'CANCELLED', { cancelledByClosure: true })], { closed: { reason: 'ظرف طارئ' } })), screen = await open('app/clinic/page.tsx', { stubs, session });
  for (const name of ['ضيف مريض', 'الدكتور متأخر', 'اقفل النهارده']) assert.equal(screen.button(name).props.disabled, true, name);
  await screen.press('اتلغوا'); assert.throws(() => { if (!screen.button('رجّعه للدور')) throw new Error('none'); }); // only once the day is open
  await screen.press('افتح تاني'); assert.equal(session.sent('days/2026-12-31/closure', 'DELETE').length, 1); screen.close();
});
test('adding a patient: the phone finds the family and the follow-up, and a refusal reads the price again', async () => {
  let price = 15000, refuse = true;
  const session = desk(() => queue([]), 'RECEPTION', (path, { body }) => { if (path.endsWith('lookup')) return found({ examPricePiasters: price }); if (path.endsWith('appointments') && refuse) { refuse = false; price = 20000; throw new ApiError(409, 'الدكتور غيّر السعر. راجع السعر الجديد وضيفه تاني.', true); } return { id: 'n', turnNumber: 15 }; });
  const screen = await open('app/clinic/page.tsx', { stubs, session }); await screen.press('ضيف مريض');
  await screen.type('الموبايل', '0100000001'); assert.equal(session.sent('lookup').length, 0, 'not a whole number yet');
  await screen.type('الموبايل', '01000000012'); assert.deepEqual(session.sent('lookup')[0].body, { phone: '+201000000012' });
  assert.match(screen.words(), /كمال 34 سنة • آخر كشف/); assert.match(screen.words(), /هياخد دور رقم 15/);
  screen.all().find(n => n.type === 'input' && n.props.name === 'who' && !n.props.checked).props.onChange(); await screen.settle();
  const visits = () => screen.all().filter(n => n.props.name === 'visit').map(n => [!!n.props.checked, !!n.props.disabled]); assert.deepEqual(visits(), [[true, false], [false, true]], 'سلمى was never examined');
  await screen.press('ضيفه للدور'); assert.deepEqual(session.sent('appointments')[0].body, { phone: '+201000000012', patientId: 'p2', visitType: 'EXAM', here: false, expectedPricePiasters: 15000 });
  assert.match(screen.words(), /الدكتور غيّر السعر/); assert.match(screen.words(), /200\.00/);
  await screen.press('ضيفه للدور'); assert.deepEqual([session.sent('appointments')[1].body.patientId, session.sent('appointments')[1].body.expectedPricePiasters], ['p2', 20000]); assert.match(screen.words(), /سلمى اتضاف للدور/); assert.doesNotMatch(screen.words(), /مين فيهم/); screen.close();
});
const yesterday = { day: '2026-12-30', items: [row(3, 'ARRIVED', { name: 'شيماء' }), row(4, 'CONFIRMED', { name: 'وليد' })] };
test('yesterday was never finished: the desk says once who was seen', async () => {
  assert.deepEqual(likelySeen(yesterday.items), ['a3']); let old = yesterday;
  const session = desk(() => queue([], { unfinished: old }), 'RECEPTION', () => { old = null; return {}; }), screen = await open('app/clinic/page.tsx', { stubs, session });
  assert.match(screen.words(), /ماتسجلش مين كشف: 2/); await screen.press('سجّل مين كشف'); const ticks = () => screen.all().filter(n => n.props.type === 'checkbox');
  assert.deepEqual(ticks().map(n => n.props.checked), [true, false], 'whoever had arrived is ticked already'); ticks()[1].props.onChange({ target: { checked: true } }); await screen.settle(); ticks()[0].props.onChange({ target: { checked: false } }); await screen.settle();
  await screen.press('احفظ'); assert.deepEqual(session.sent('days/2026-12-30/finish')[0].body, { came: ['a4'], absent: ['a3'] }); assert.doesNotMatch(screen.words(), /ماتسجلش/); assert.match(screen.words(), /اتسجل مين كشف/); screen.close();
});
test('an arrival by mistake goes back, and an examination becomes a follow-up after its price is seen', async () => {
  const { clinic } = queue([]); const kinds = (one, more = {}) => otherVisits(one, { ...clinic, ...more }).map(other => [other.visitType, other.urgent, other.pricePiasters]), urgent = { urgentPricePiasters: 30000 };
  assert.deepEqual([kinds(row(1, 'ARRIVED')), kinds(row(1, 'ARRIVED', { visitType: 'FOLLOW_UP' })), kinds(row(1, 'COMPLETED'), urgent)], [[['FOLLOW_UP', false, 7500]], [['EXAM', false, 15000]], []]); assert.deepEqual([kinds(row(1, 'ARRIVED'), urgent).at(-1), kinds(row(1, 'ARRIVED', { urgent: true }), urgent)], [['EXAM', true, 30000], [['EXAM', false, 15000]]]);
  const session = desk(() => queue([row(1, 'IN_PROGRESS', { name: 'أمينة', visitType: 'FOLLOW_UP' }), row(2, 'ARRIVED', { name: 'هدى' })])), screen = await open('app/clinic/page.tsx', { stubs, session });
  await screen.press('خطوات تانية لـهدى'); await screen.press('لسه ما وصلش'); assert.deepEqual(session.sent('a2/not-here')[0].body, { expectedVersion: 3 });
  await screen.press('خطوات تانية لـهدى'); await screen.press('خليها إعادة'); assert.equal(session.sent('a2/visit').length, 0, 'it asks first'); assert.match(screen.words(), /زيارة هدى تبقى إعادة بـ75\.00/); await screen.press('أيوه، غيّرها');
  assert.deepEqual(session.sent('a2/visit')[0].body, { expectedVersion: 3, visitType: 'FOLLOW_UP', urgent: false, expectedPricePiasters: 7500 });
  await screen.press('ده كشف مش إعادة؟'); await screen.press('أيوه، غيّرها'); assert.deepEqual(session.sent('a1/visit')[0].body, { expectedVersion: 3, visitType: 'EXAM', urgent: false, expectedPricePiasters: 15000 }); screen.close();
});
test('a patient without a mobile is added by name, as somebody who is here', async () => {
  const session = desk(() => queue([row(1, 'ARRIVED', { name: 'صابر', phone: '' })]), 'RECEPTION', path => path.endsWith('lookup') ? found({ patients: [] }) : { id: 'n', turnNumber: 2 }), screen = await open('app/clinic/page.tsx', { stubs, session });
  assert.equal(screen.all().filter(n => n.type === 'a' && String(n.props.href).startsWith('tel:')).length, 0, 'there is nobody to call'); await screen.press('خطوات تانية لـصابر'); assert.match(screen.words(), /من غير موبايل/);
  await screen.press('ضيف مريض'); screen.all().find(n => n.props.role === 'switch' && n.props['aria-label'] === 'مش معاه موبايل').props.onClick(); await screen.settle(); assert.deepEqual(session.sent('lookup')[0].body, { phone: null }); assert.match(screen.words(), /ومفيش له إعادة/);
  await screen.type('اسم المريض', 'عبده'); await screen.press('ضيفه للدور'); assert.deepEqual(session.sent('appointments')[0].body, { phone: null, name: 'عبده', visitType: 'EXAM', here: true, expectedPricePiasters: 15000 }); screen.close();
});
test('on a full day the desk is told why, and the doctor may add one more', async () => {
  const view = extra => () => { const it = queue([row(1, 'ARRIVED', { visitsBefore: 0, examDaysAgo: null }), row(2, 'NO_SHOW')], extra); return { ...it, clinic: { ...it.clinic, capacity: 1 } }; };
  let screen = await open('app/clinic/page.tsx', { stubs, session: desk(view()) }); assert.equal(screen.button('ضيف مريض').props.disabled, true); assert.match(screen.words(), /الدكتور بس يقدر يضيف حد زيادة/); screen.close();
  const session = desk(view({ role: 'DOCTOR', revenuePiasters: 0 }), 'DOCTOR', path => path.endsWith('lookup') ? found() : { id: 'n', turnNumber: 2 }); screen = await open('app/clinic/page.tsx', { stubs, session });
  await screen.press('ضيف مريض'); await screen.type('الموبايل', '01000000012'); await screen.press('ضيفه للدور'); assert.equal(session.sent('appointments')[0].body.over, true); screen.close();
});
test('urgent: first in line, and on a full day the only one the desk may add', async () => {
  const urgent = { urgentPricePiasters: 30000 }, view = () => { const it = queue([row(1, 'ARRIVED', { name: 'هدى' }), row(2, 'ARRIVED', { name: 'طارئ', urgent: true, pricePiasters: 30000 })]); return { ...it, clinic: { ...it.clinic, ...urgent, capacity: 2 } }; };
  assert.deepEqual(lineUp(view()).waiting.map(one => one.id), ['a2', 'a1']); assert.deepEqual(lineUp({ ...view(), clinic: { queueMode: 'WALK_IN' } }).waiting.map(one => one.id), ['a2', 'a1']);
  const session = desk(view, 'RECEPTION', path => path.endsWith('lookup') ? found(urgent) : { id: 'n', turnNumber: 3 }), screen = await open('app/clinic/page.tsx', { stubs, session }); assert.match(screen.words(), /الدور على طارئ كشف مستعجل/); assert.match(screen.words(), /تقدر تضيف كشف مستعجل بس/);
  await screen.press('ضيف مريض'); await screen.type('الموبايل', '01000000012'); assert.deepEqual(screen.all().filter(n => n.props.name === 'visit').map(n => [!!n.props.checked, !!n.props.disabled]), [[false, true], [false, true], [true, false]]); assert.match(screen.words(), /وهيدخل أول ما الدكتور يفضى/);
  await screen.press('ضيفه للدور'); assert.deepEqual(session.sent('appointments')[0].body, { phone: '+201000000012', patientId: 'p1', visitType: 'EXAM', urgent: true, here: false, over: true, expectedPricePiasters: 30000 }); screen.close();
});
test('the desk lowers a price or waives it, and never raises it; the doctor sees who did', async () => {
  const lowered = row(2, 'COMPLETED', { name: 'هدى', pricePiasters: 10000, fullPricePiasters: 15000, loweredBy: 'منى', visitsBefore: 0, examDaysAgo: null }); assert.equal(loweredPrice('١٥٠', lowered), 15000); assert.throws(() => loweredPrice('151', lowered), /أعلى/); assert.throws(() => loweredPrice('', lowered), ApiError);
  const session = desk(() => queue([row(1, 'ARRIVED', { name: 'سعاد' })])), screen = await open('app/clinic/page.tsx', { stubs, session }); await screen.press('خطوات تانية لـسعاد'); await screen.press('نزّل السعر');
  await screen.type('هيدفع كام؟', '200'); await screen.press('احفظ السعر'); assert.equal(session.sent('a1/price').length, 0); assert.match(screen.words(), /تقدر تنزّله بس/); await screen.type('هيدفع كام؟', '100'); await screen.press('احفظ السعر'); assert.deepEqual(session.sent('a1/price')[0].body, { expectedVersion: 3, pricePiasters: 10000 }); assert.match(screen.words(), /سعاد هيدفع 100\.00/);
  await screen.press('خطوات تانية لـسعاد'); await screen.press('نزّل السعر'); await screen.press('اعفيه، مجانًا'); assert.equal(session.sent('a1/price')[1].body.pricePiasters, 0); screen.close();
  const his = await open('app/clinic/page.tsx', { stubs, session: desk(() => queue([lowered], { role: 'DOCTOR', revenuePiasters: 10000 }), 'DOCTOR') }); await his.press('خلصوا'); assert.match(his.words(), /100\.00 ج\.م بدل 150\.00/); await his.press('خطوات تانية لـهدى'); assert.match(his.words(), /السعر نزّله منى/); his.close();
});
test('bookings on a day that stopped being a working day are shown to the doctor, who cancels and tells them', async () => {
  let stranded = [{ day: '2027-01-05', count: 3 }]; const session = service((path, { method }) => path === 'clinics' ? mine('DOCTOR') : method === 'POST' ? (stranded = [], {}) : { ...settings(), stranded }, 'MERCHANT'), screen = await open('app/clinic/settings/page.tsx', { session });
  assert.match(screen.words(), /مابقاش يوم شغل: 3/); await screen.press('الغي حجوزات اليوم ده وبلّغهم'); assert.equal(session.sent('days/2027-01-05/closure').length, 1); assert.doesNotMatch(screen.words(), /مابقاش يوم شغل/); screen.close();
});
test('the doctor saves once, and a refusal keeps what was typed', async () => {
  let version = 4, refuse = true;
  const session = service((path, { method }) => { if (path === 'clinics') return mine('DOCTOR'); if (method === 'PUT' && refuse) { refuse = false; version = 9; throw new ApiError(409, 'الإعدادات اتغيّرت من جهاز تاني.', true); } return { ...settings(), version }; }, 'MERCHANT');
  const screen = await open('app/clinic/settings/page.tsx', { session }); assert.equal(screen.button('احفظ').props.disabled, true, 'nothing changed yet');
  await screen.type('الكشف', '200'); await screen.press('10 أيام'); await screen.press('احفظ'); assert.deepEqual([session.sent('settings', 'PUT')[0].body.expectedVersion, session.sent('settings', 'PUT')[0].body.examPricePiasters], [4, 20000]);
  assert.equal(screen.field('الكشف').props.value, '200'); await screen.press('احفظ'); const again = session.sent('settings', 'PUT')[1].body; assert.deepEqual([again.expectedVersion, again.examPricePiasters, again.followUpWindowDays], [9, 20000, 10]);
  await screen.type('الكشف', ''); await screen.press('احفظ'); assert.equal(session.sent('settings', 'PUT').length, 2); assert.match(screen.words(), /سعر الكشف: اكتب السعر/); screen.close();
});
test('reception has no settings', async () => { const screen = await open('app/clinic/settings/page.tsx', { session: service(() => mine(), 'MERCHANT') }); assert.match(screen.words(), /للدكتور بس/); screen.close(); });

/** The real gate around a page: where an account lands, and what its menu holds. */
async function land(t, path, answer) {
  const at = { path }, json = value => new Response(JSON.stringify(value)), router = { push(to) { at.path = to; }, replace(to) { at.path = to; } }, none = { default: () => null }; let enter;
  t.mock.timers.enable({ apis: ['setInterval'] });
  const asked = [], had = globalThis.document; globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
  t.mock.method(globalThis, 'fetch', async url => asked.push(url) && json(url === '/api/auth/login' ? { accessToken: 'A'.repeat(43), expiresAt: new Date(Date.now() + 600_000).toISOString() } : url === '/api/auth/me' ? { id: `merchant-${JSON.stringify(answer)}`, displayName: 'Synthetic', role: 'MERCHANT' } : url === '/api/clinics' ? answer : []));
  const page = await open('app/session-gate.tsx', { around: 'app/session-provider.tsx', props: { title: 'Synthetic', roles: [path === '/overview' ? 'ADMIN' : 'MERCHANT'], children: () => 'the shop’s screen' }, stubs: { 'session-gate': null, 'next/navigation': { usePathname: () => at.path, useRouter: () => router }, 'l10n/preferences': none, 'inbox-bell': none, 'second-step': none,
    'browser-push.mjs': { browserToken: async () => null, onAlertTouched: () => () => {} }, 'sign-in': { default: ({ session, onActor }) => { enter = async () => onActor(await session.login('01000000001', 'a synthetic password', ['MERCHANT'])); return 'the sign-in form'; } } } });
  t.after(() => { page.close(); globalThis.document = had; }); await enter(); await page.settle();
  return { at: at.path, words: page.words(), asked };
}
test('a shop still opens on its orders and sees nothing of the clinics', async t => { const shop = await land(t, '/overview', { clinics: [], hasShop: true }); assert.equal(shop.at, '/merchant'); assert.doesNotMatch(shop.words, /الدور النهارده|للعيادات/); assert.match(shop.words, /المنيو|المنتجات/); });
test('a clinic’s person who opens a shop’s address goes to the queue without seeing the shop', async t => { const desk = await land(t, '/merchant', mine()); assert.equal(desk.at, '/clinic'); assert.doesNotMatch(desk.words, /the shop’s screen|المنيو|المنتجات|الأسعار والمواعيد/); assert.match(desk.words, /الدور النهارده/); assert.match(desk.words, /للعيادات/); desk.asked.length = 0; t.mock.timers.tick(120_000); assert.deepEqual(desk.asked.filter(url => String(url).includes('pharmacy-chats')), []); });
test('a doctor who also has a shop keeps both menus', async t => { const both = await land(t, '/merchant', mine('DOCTOR', true)); assert.equal(both.at, '/merchant'); assert.match(both.words, /the shop’s screen/); assert.match(both.words, /الأسعار والمواعيد/); assert.match(both.words, /المنيو|المنتجات/); });
