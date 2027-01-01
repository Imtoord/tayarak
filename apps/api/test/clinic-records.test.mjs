import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openClinicLab } from './clinic-fixture.mjs';

// The clinic's other pages (docs/production/CLINICS.md): the days to come, the patients, the revenue and the reception.
describe('clinic records', { concurrency: false }, () => {
  let C, L, clinic;
  const at = path => `/clinics/${clinic.id}${path}`, date = day => new Date(`${day}T00:00:00Z`);
  const search = (text, page) => L.ok(clinic.doctor, at('/patients/search'), 'POST', { search: text, ...(page ? { page } : {}) });
  const past = (patientId, daysAgo, turnNumber, extra = {}) => L.db.clinicAppointment.create({ data: { clinicId: clinic.id, patientId, day: date(C.day(-daysAgo)), turnNumber, visitType: 'EXAM', pricePiasters: 15000, source: 'PHONE', status: 'COMPLETED', ...extra } });
  before(async () => { C = await openClinicLab(); ({ L } = C); clinic = await C.makeClinic('records'); }, { timeout: 180_000 });
  after(() => C?.close());

  it('opens the patients, the money and the staff to the doctor alone', async () => {
    for (const [path, method, body] of [['/patients/search', 'POST', {}], ['/patients/none'], ['/report'], ['/staff'], ['/staff', 'POST', { phone: C.phone(), displayName: 'Synthetic' }], ['/staff/none', 'PATCH', { isActive: false }], ['/staff/none/code', 'POST']]) C.refused(await L.api(clinic.desk, at(path), method, body), 403);
    assert.equal((await L.api(clinic.desk, at('/days'))).status, 200, 'the days to come are for both');
  });

  it('books a later day from the desk, and shows how full each day is', async () => {
    const tomorrow = C.day(1), one = await C.add(clinic, { day: tomorrow }), far = await C.add(clinic, { day: C.day(40) }); assert.deepEqual([one.turnNumber, far.turnNumber], [1, 1]);
    let { days, capacity } = await L.ok(clinic.desk, at('/days')); assert.deepEqual([days.length, days[0].day, days[0].booked, days.at(-1).day, capacity], [15, tomorrow, 1, C.day(40), 30]);
    const seen = await C.queue(clinic, clinic.desk, tomorrow); assert.deepEqual([seen.day, seen.today, seen.items.map(row => row.id)], [tomorrow, C.today(), [one.id]]); assert.equal((await C.queue(clinic)).items.length, 0);
    for (const [action, status] of [['arrive', 409], ['no-show', 409], ['cancel', 200], ['restore', 200]]) assert.equal((await C.step(clinic, one.id, action, tomorrow)).status, status, action);
    const body = { phone: C.phone(), name: 'Synthetic', visitType: 'EXAM', expectedPricePiasters: 15000, here: false };
    C.refused(await L.api(clinic.desk, at('/appointments'), 'POST', { ...body, here: true, day: tomorrow }), 400); C.refused(await L.api(clinic.desk, at('/appointments'), 'POST', { ...body, day: C.day(-1) }), 409); C.refused(await L.api(clinic.desk, at('/appointments'), 'POST', { ...body, day: C.day(400) }), 400); C.refused(await L.api(clinic.desk, at(`/queue?day=${C.day(-1)}`)), 409);
    await L.ok(clinic.doctor, at(`/days/${tomorrow}/closure`), 'POST', { reason: 'Synthetic holiday' }); ({ days } = await L.ok(clinic.desk, at('/days'))); assert.deepEqual([days[0].closed, days[0].booked], [{ reason: 'Synthetic holiday' }, 0]);
    await L.ok(clinic.doctor, at(`/days/${tomorrow}/closure`), 'DELETE'); assert.equal((await L.ok(clinic.desk, at('/patients/lookup'), 'POST', { phone: C.phone(), day: tomorrow })).nextTurn, 2, 'a turn is never given again');
    // The age is the one of today, also for a booking in the next year.
    const number = C.phone(), born = new Date().getUTCFullYear() - 40; await C.add(clinic, { phone: number, birthYear: born, day: C.day(40) });
    assert.deepEqual((await L.ok(clinic.desk, at('/patients/lookup'), 'POST', { phone: number, day: C.day(41) })).patients.map(row => row.age), [Number(C.today().slice(0, 4)) - born]);
  });

  it('tells the desk who cancelled, and lets a clinic ask Tayarak for help', async () => {
    const own = await C.makeClinic('help'), customer = await C.makeCustomer('Synthetic caller'), [stays, goes] = [await C.person(customer, 'Synthetic one'), await C.person(customer, 'Synthetic two')], ahead = { day: C.day(1) };
    const cancelled = await C.book(customer, own, stays.id, ahead), moved = await C.book(customer, own, goes.id, ahead);
    await L.ok(customer, `/doctor-bookings/${cancelled.id}/cancel`, 'POST', { expectedVersion: 0 }); await L.ok(customer, `/doctor-bookings/${moved.id}/move`, 'POST', { expectedVersion: 0, day: C.day(2) });
    const { items } = await C.queue(own, own.desk, C.day(1)); assert.deepEqual(items.map(row => [row.id, row.cancelledByPatient, row.moved]), [[cancelled.id, true, false], [moved.id, true, true]], 'moving is the patient’s own step too');
    assert.deepEqual((await L.ok(own.desk, '/regions')).map(row => row.id), [L.region.id]);
    const asked = await L.ok(own.desk, '/support/tickets', 'POST', { topic: 'OTHER', message: 'Synthetic question of a clinic' });
    const seen = (await L.ok(L.admin, `/support/desk?regionId=${L.region.id}`)).items.find(row => row.id === asked.id); assert.deepEqual([seen.openerRole, seen.openerClinic], ['MERCHANT', true]);
    await L.db.clinicMember.updateMany({ where: { userId: own.desk.id }, data: { isActive: false } }); assert.deepEqual(await L.ok(own.desk, '/regions'), []); C.refused(await L.api(own.desk, '/support/tickets', 'POST', { topic: 'OTHER', message: 'Synthetic again' }), 404);
  });

  it('finds a patient by part of a name or a number, and shows the visits without a word of medicine', async () => {
    const number = C.phone(), make = (name, extra = {}) => L.db.clinicPatient.create({ data: { clinicId: clinic.id, name, phone: number, ...extra } });
    const ahmed = await make('أحمد محمود', { birthYear: 1990, sex: 'MALE' }), mona = await make('منى علي', { ownPhone: C.phone() }); await past(ahmed.id, 5, 90); await past(ahmed.id, 40, 90); await past(ahmed.id, 3, 90, { visitType: 'EXAM', status: 'NO_SHOW' });
    const erased = await make('مريض محذوف', { erasedAt: new Date() });
    assert.deepEqual((await search('احمد')).items.map(row => [row.id, row.visits, row.lastVisit, row.followUp.allowed]), [[ahmed.id, 2, C.day(-5), true]], 'أ and ا are the same letter to a search');
    assert.deepEqual((await search(`0${number.slice(3)}`)).items.map(row => row.id).sort(), [ahmed.id, mona.id].sort()); assert.deepEqual((await search(mona.ownPhone.slice(-7))).items.map(row => row.id), [mona.id]); assert.deepEqual((await search('100%')).items, []);
    assert.equal((await search('')).items[0].id, ahmed.id, 'the last to visit comes first');
    const card = await L.ok(clinic.doctor, at(`/patients/${ahmed.id}`)); assert.deepEqual(card.visits.map(row => [row.day, row.status]), [[C.day(-3), 'NO_SHOW'], [C.day(-5), 'COMPLETED'], [C.day(-40), 'COMPLETED']]); assert.deepEqual([card.sex, card.followUp.pricePiasters, card.followUp.until], ['MALE', 7500, C.day(9)]);
    assert.deepEqual(Object.keys(card).sort(), ['age', 'followUp', 'id', 'name', 'ownPhone', 'phone', 'sex', 'visits']);
    const other = await C.makeClinic('other'); for (const [doctor, path] of [[clinic.doctor, at(`/patients/${erased.id}`)], [other.doctor, `/clinics/${other.id}/patients/${ahmed.id}`]]) assert.equal((await L.api(doctor, path)).status, 404);
    assert.deepEqual((await L.ok(other.doctor, `/clinics/${other.id}/patients/search`, 'POST', { search: 'احمد' })).items, []);
    for (let i = 0; i < 31; i++) await make(`Page ${i}`); const first = await search('Page'); assert.deepEqual([first.items.length, first.nextPage], [30, 1]); assert.deepEqual([(await search('Page', 1)).items.length, (await search('Page', 1)).nextPage], [1, null]);
  });

  it('adds the money and the numbers up from the visits themselves', async () => {
    const c = await C.makeClinic('money'), me = await C.makeCustomer('money'), person = await C.person(me, 'Synthetic money'), report = range => L.ok(c.doctor, `/clinics/${c.id}/report${range ? `?range=${range}` : ''}`);
    const app = await C.book(me, c, person.id), desk = await C.add(c), gone = await C.add(c), off = await C.add(c); await C.visit(c, app.id); await C.visit(c, desk.id); assert.equal((await C.step(c, gone.id, 'no-show')).status, 200); assert.equal((await C.step(c, off.id, 'cancel')).status, 200);
    const expected = { revenuePiasters: 30000, exams: 2, followUps: 0, urgent: 0, loweredPiasters: 0, noShow: 1, booked: 4, fromApp: 1 }; const today = await report(); assert.deepEqual([today.from, today.to, today.total, today.days], [C.today(), C.today(), expected, [{ day: C.today(), ...expected }]]);
    // A later price does not change what was already earned; a moved booking is counted on its new day only.
    await L.db.clinic.update({ where: { id: c.id }, data: { examPricePiasters: 99900 } }); assert.equal((await report('MONTH')).total.revenuePiasters, 30000); assert.equal((await report('WEEK')).total.booked, 4);
    assert.deepEqual((await report('LAST_MONTH')).total, { revenuePiasters: 0, exams: 0, followUps: 0, urgent: 0, loweredPiasters: 0, noShow: 0, booked: 0, fromApp: 0 }); C.refused(await L.api(c.doctor, `/clinics/${c.id}/report?range=YEAR`), 400);
  });

  it('lets the doctor add a receptionist, give a code, and stop them at once', async () => {
    const number = C.phone(), added = await L.ok(clinic.doctor, at('/staff'), 'POST', { phone: number, displayName: 'Synthetic reception' }), user = await L.db.user.findUniqueOrThrow({ where: { id: added.id } }); assert.deepEqual([user.role, user.passwordSetAt], ['MERCHANT', null]);
    C.refused(await L.api(clinic.doctor, at('/staff'), 'POST', { phone: number, displayName: 'Again' }), 409, /already has an account/); C.refused(await L.api(clinic.doctor, at('/staff'), 'POST', { phone: L.merchants[0].phone.replace('+1997', '+2010'), displayName: 'x', role: 'DOCTOR' }), 400);
    const code = await L.ok(clinic.doctor, at(`/staff/${added.id}/code`), 'POST'); assert.equal(code.emailed, false); assert.ok(code.setupCode.length >= 8); assert.equal(JSON.stringify(await L.db.mutationReceipt.findMany()).includes(code.setupCode), false, 'a code is never kept');
    // The code opens the account, and the account opens this clinic's queue only.
    const password = 'a long synthetic password', post = (path, body) => fetch(`${C.url}/api/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); assert.ok((await post('activate', { phone: number, code: code.setupCode, password })).status < 300);
    await L.signIn(user); assert.deepEqual((await L.ok(user, '/clinics')).clinics.map(row => [row.id, row.role]), [[clinic.id, 'RECEPTION']]); assert.equal((await L.api(user, at('/queue'))).status, 200);
    const listed = (await L.ok(clinic.doctor, at('/staff'))).items.find(row => row.id === added.id); assert.deepEqual([listed.isActive, listed.activated], [true, true]); assert.ok(listed.lastSeenAt);
    assert.equal((await L.api(clinic.doctor, at(`/staff/${added.id}`), 'PATCH', { isActive: false })).status, 200); assert.equal((await L.api(user, at('/queue'))).status, 401); C.refused(await L.api(clinic.doctor, at(`/staff/${added.id}/code`), 'POST'), 404);
    await L.signIn(user); assert.equal((await L.api(user, at('/queue'))).status, 404); assert.equal((await L.api(clinic.doctor, at(`/staff/${added.id}`), 'PATCH', { isActive: true })).status, 200); assert.equal((await L.api(user, at('/queue'))).status, 200);
    // Not the doctors, not another clinic's people, and nobody who also has a shop.
    const other = await C.makeClinic('staff other'); for (const id of [clinic.doctor.id, other.desk.id]) { C.refused(await L.api(clinic.doctor, at(`/staff/${id}`), 'PATCH', { isActive: false }), 404); C.refused(await L.api(clinic.doctor, at(`/staff/${id}/code`), 'POST'), 404); }
    await L.db.branchMembership.create({ data: { userId: added.id, branchId: L.branches[0].id } }); C.refused(await L.api(clinic.doctor, at(`/staff/${added.id}/code`), 'POST'), 403, /Tayarak gives/);
  });
});
