import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clinicBody, clinicPhone, doctorBody, findClinics, parseClinics, parseComplaint, parseUsage, pounds, quietText, specialtyOf, stateOf, stepText, usageOf } from '../src/app/clinics.mjs';
import { localPhone } from '../src/app/clinic.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { open, service } from './screen.mjs';

const clinic = (id, extra = {}) => ({ id, doctorName: `د. ${id}`, specialty: 'INTERNAL', title: null, phone: '+201000000011', addressText: 'شارع النيل', latitude: '28.1', longitude: '30.7', version: 3, isActive: true, ready: true, examPricePiasters: 15000, followUpPricePiasters: 7500, capacity: 30, bookedToday: 14, state: 'OPEN', delayMinutes: 0, opensAt: null, image: null, doctors: [{ id: `${id}-d`, displayName: `د. ${id}`, phone: '+201000000021', email: null, isActive: true, activated: false }], ...extra });
const page = (items, more = {}) => ({ day: '2026-12-31', openComplaints: 0, totals: { clinics: items.length, active: items.filter(row => row.isActive).length, startedToday: 1, bookedToday: 14, fromAppToday: 5 }, items, ...more });
const complaint = (extra = {}) => ({ id: 'k1', code: 'AB12CD', reason: 'LONG_WAIT', body: 'استنيت ساعة', createdAt: '2026-12-31T10:00:00.000Z', answer: null, answeredAt: null, clinic: { id: 'c1', doctorName: 'د. سامح', phone: '+20882345678' }, day: '2026-12-31', turnNumber: 6, visitType: 'EXAM', pricePiasters: 15000, source: 'APP', patientName: '••••••', patientPhone: '••••••', history: [{ at: '2026-12-31T09:00:00.000Z', action: 'book', minutes: null }, { at: '2026-12-31T09:30:00.000Z', action: 'delay', minutes: 30 }], ...extra });

test('only whole answers are shown, and an unknown specialty still has a place', () => {
  assert.equal(parseClinics(page([clinic('a')])).items.length, 1);
  for (const change of [{ version: -1 }, { state: 'X' }, { doctors: null }, { examPricePiasters: 1.5 }, { isActive: 'yes' }]) assert.throws(() => parseClinics(page([clinic('a', change)])), ApiError);
  assert.throws(() => parseClinics({ ...page([]), openComplaints: null }), ApiError); assert.throws(() => parseUsage({ month: '2026-12-01', quietAfterDays: 3, items: [{ id: 'a' }] }), ApiError); assert.throws(() => parseComplaint(complaint({ reason: 'NEW' })), ApiError);
  assert.equal(specialtyOf('SOMETHING_NEW').label, 'تخصص تاني'); assert.equal(pounds(12050), '120.50'); assert.equal(pounds(15000), '150');
});
test('the state says what the clinic is doing now', () => {
  assert.deepEqual(['SETUP', 'OFF', 'CLOSED', 'DAY_OFF', 'LATE', 'SOON', 'OPEN', 'DONE'].map(state => stateOf({ state, delayMinutes: 30 }, '5:00 م').text), ['لسه بتتجهز', 'متوقفة', 'مقفولة النهارده', 'إجازة النهارده', 'متأخرة 30 د', 'بتفتح 5:00 م', 'مفتوحة', 'خلصت النهارده']);
});
test('a clinic is found however its name is typed', () => {
  const rows = [clinic('أحمد'), clinic('ليلى', { addressText: 'شارع الجمهورية' })];
  assert.deepEqual(findClinics(rows, 'احمد').map(row => row.id), ['أحمد']); assert.deepEqual(findClinics(rows, 'ليلي').map(row => row.id), ['ليلى']); assert.deepEqual(findClinics(rows, 'الجمهوريه').map(row => row.id), ['ليلى']); assert.equal(findClinics(rows, ' ').length, 2);
});
test('the form takes a mobile or a land line, and says what is missing', () => {
  assert.deepEqual(['01012345678', '٠١٠١٢٣٤٥٦٧٨', '088 234 5678', '0223456789', '+20882345678'].map(clinicPhone), ['+201012345678', '+201012345678', '+20882345678', '+20223456789', '+20882345678']); assert.throws(() => clinicPhone('123'), /تليفون العيادة/); assert.deepEqual(['+201012345678', '+20882345678', '+20223456789', '+19981234567890'].map(localPhone), ['01012345678', '0882345678', '0223456789', '+19981234567890']);
  const form = { doctorName: ' د. سامح ', specialty: 'DENTAL', title: '', phone: '01012345678', addressText: 'شارع النيل', place: '28.1,30.7' };
  assert.deepEqual(clinicBody(form), { doctorName: 'د. سامح', specialty: 'DENTAL', title: null, phone: '+201012345678', addressText: 'شارع النيل', latitude: 28.1, longitude: 30.7 }); assert.equal('latitude' in clinicBody({ ...form, place: 'KEEP' }), false);
  assert.throws(() => clinicBody({ ...form, specialty: '' }), /التخصص/); assert.throws(() => clinicBody({ ...form, place: 'NONE' }), /مكان العيادة/); assert.throws(() => clinicBody({ ...form, doctorName: ' ' }), /اسم الدكتور/);
  assert.deepEqual(doctorBody({ doctorPhone: '01000000021', doctorEmail: ' a@example.com ' }), { doctorPhone: '+201000000021', doctorEmail: 'a@example.com' }); assert.deepEqual(doctorBody({ doctorPhone: '01000000021', doctorEmail: 'a@example.com', existingAccount: true }), { doctorPhone: '+201000000021', existingAccount: true });
});
test('use: a share only when there is something to share, and a quiet clinic in words', () => {
  const row = { doctorName: 'د. ليلى', openedDays: 2, workingDays: 25, quietDays: 5, booked: 12, fromApp: 0, came: 3, noShow: 1 };
  assert.deepEqual(usageOf(row), { low: true, fromApp: 0, came: 75 }); assert.deepEqual(usageOf({ ...row, openedDays: 25, booked: 0, came: 0, noShow: 0 }), { low: false, fromApp: null, came: null }); assert.equal(quietText(row), 'د. ليلى: الدور ما اتفتحش من 5 أيام شغل');
  assert.equal(stepText({ action: 'delay', minutes: 30 }), 'العيادة أعلنت تأخير 30 دقيقة'); assert.equal(stepText({ action: 'delay', minutes: 0 }), 'العيادة شالت التأخير'); assert.equal(stepText({ action: 'later', minutes: null }), 'الحجز اتغيّر');
});

const staff = answer => service(answer, 'ADMIN'), show = (file, path, session) => open(file, { session, stubs: { 'next/navigation': { usePathname: () => path } } });
test('the list: a clinic without prices cannot be switched on, and one that has them can', async () => {
  let on = false; const session = staff((path, { method }) => path.endsWith('/switch') ? (on = true, { id: 'b', isActive: true }) : method === 'GET' && path.endsWith('/clinics') ? page([clinic('a', { isActive: false, ready: false, state: 'SETUP' }), clinic('b', { isActive: on, state: on ? 'OPEN' : 'OFF', followUpPricePiasters: 0 })]) : {});
  const screen = await show('app/clinics/page.tsx', '/clinics', session); assert.match(screen.words(), /لسه ما اتحطش/); assert.match(screen.words(), /150 \/ مجانًا/); assert.match(screen.words(), /عيادات شغالة 0 من 2/);
  assert.equal(screen.button('تشغيل د. a').props.disabled, true); await screen.press('تشغيل د. b'); assert.deepEqual(session.sent('b/switch')[0].body, { isActive: true }); assert.match(screen.words(), /عيادة د\. b ظهرت للعملاء/); assert.equal(screen.button('تشغيل د. b').props['aria-checked'], true); screen.close();
});
test('the doctor’s code is shown once, or said to be emailed', async t => {
  globalThis.location ??= { origin: 'https://portal.example' }; t.after(() => { delete globalThis.location; });
  let emailed = false; const session = staff(path => path.endsWith('/code') ? emailed ? { emailed: true, expiresAt: '2027-01-02T00:00:00.000Z' } : { emailed: false, setupCode: 'SYNTH-CODE', expiresAt: '2027-01-02T00:00:00.000Z' } : page([clinic('a')]));
  const screen = await show('app/clinics/page.tsx', '/clinics', session); assert.doesNotMatch(screen.words(), /كود التفعيل/); await screen.press('تفاصيل د. a'); await screen.press('كود التفعيل'); assert.match(screen.words(), /SYNTH-CODE/); await screen.press('خلصت'); assert.doesNotMatch(screen.words(), /SYNTH-CODE/);
  emailed = true; await screen.press('كود التفعيل'); assert.match(screen.words(), /اتبعت على إيميل د\. a/); screen.close();
});
test('a complaint opens with the patient hidden, shows the name for a reason, and is answered once', async () => {
  let open_ = true; const session = staff((path, { method }) => path.endsWith('/reveal') ? { patientName: 'مريض مصطنع', patientPhone: '+201000000099' } : path.endsWith('/answer') ? (open_ = false, { id: 'k1' }) : path.includes('clinic-complaints?') ? { items: open_ === path.includes('view=OPEN') ? [{ id: 'k1', reason: 'LONG_WAIT', createdAt: new Date(Date.now() - 20 * 60_000).toISOString(), answeredAt: open_ ? null : '2026-12-31T11:00:00.000Z', code: 'AB12CD', doctorName: 'د. سامح' }] : [] } : complaint());
  const screen = await show('app/clinics/complaints/page.tsx', '/clinics/complaints', session); assert.match(screen.words(), /AB12CD د\. سامح استنى كتير من 20 دقيقة/);
  await screen.press('تفاصيل AB12CD'); assert.match(screen.words(), /استنيت ساعة/); assert.match(screen.words(), /العيادة أعلنت تأخير 30 دقيقة/); assert.doesNotMatch(screen.words(), /مريض مصطنع/); assert.equal(session.sent('reveal').length, 0);
  const show_ = 'افتح البيانات (بيتسجل باسمك)'; await screen.type('سبب فتح بيانات المريض', ' لا '); assert.equal(screen.button(show_).props.disabled, true); await screen.type('سبب فتح بيانات المريض', ' هكلّمه أفهم '); await screen.press(show_); assert.deepEqual(session.sent('reveal')[0].body, { reason: 'هكلّمه أفهم' }); assert.match(screen.words(), /مريض مصطنع/);
  await screen.press('رد على الشكوى'); await screen.type('الرد، وهيوصل للمريض في التطبيق', 'كلّمنا العيادة'); await screen.press('ابعت الرد'); assert.deepEqual(session.sent('answer')[0].body, { answer: 'كلّمنا العيادة' }); assert.match(screen.words(), /الرد وصل للمريض/); assert.match(screen.words(), /مفيش شكاوى مستنية رد/); assert.doesNotMatch(screen.words(), /مريض مصطنع/); screen.close();
});
