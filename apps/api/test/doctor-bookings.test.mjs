import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { fakePushOutbox, sendPendingPushes } from '../dist/notifications/push.js';
import { openClinicLab } from './clinic-fixture.mjs';

// Doctors in the customer's app (docs/production/CLINICS.md): finding one, «ناسي», booking for a brother, following the
// turn, notices, and what happens to the data afterwards. Synthetic people; the push provider is the fake one.
describe('doctor bookings', { concurrency: false }, () => {
  let C, L, clinic, me, brother, self;
  const mine = (actor, id) => L.ok(actor, `/doctor-bookings/${id}`), send = (actor, id, action, body, key) => L.api(actor, `/doctor-bookings/${id}/${action}`, 'POST', body, key);
  const notices = async (actor, query = '?clinics=1') => (await L.ok(actor, `/notifications${query}`)).items.map(row => row.kind);
  const cancel = async (actor, id) => send(actor, id, 'cancel', { expectedVersion: (await mine(actor, id)).version });

  before(async () => {
    C = await openClinicLab({ PUSH_PROVIDER: 'fake' }); ({ L } = C);
    clinic = await C.makeClinic('one', { latitude: 27.001, longitude: 31.001 }); me = await C.makeCustomer('me');
    self = await C.person(me, 'Synthetic me', { relation: 'SELF' }); brother = await C.person(me, 'Synthetic  brother');
  }, { timeout: 180_000 });
  after(() => C?.close());

  it('is closed until the server and the region open it, and only for customers', async () => {
    const list = () => L.ok(me, `/doctors?regionId=${L.region.id}`);
    await C.switchRegion(false); assert.deepEqual(await list(), { open: false, specialties: [], items: [] }); C.refused(await C.tryBook(me, clinic, brother.id), 503);
    await C.switchRegion(true); process.env.CLINICS_ENABLED = 'false'; assert.equal((await list()).open, false); C.refused(await C.tryBook(me, clinic, brother.id), 503); process.env.CLINICS_ENABLED = 'true';
    assert.equal((await list()).open, true);
    const paths = [[`/doctors?regionId=${L.region.id}`], [`/doctors/${clinic.id}`], [`/doctors/${clinic.id}/days?personId=${brother.id}`], ['/people'], ['/people', 'POST', {}], ['/doctor-bookings'], ['/doctor-bookings', 'POST', C.booking(clinic, brother.id)], ['/doctor-bookings/none']];
    for (const [path, method, body] of paths) { assert.equal((await L.api(null, path, method, body)).status, 401); for (const actor of [L.admin, clinic.doctor, await L.user('RIDER')]) assert.equal((await L.api(actor, path, method, body)).status, 403, `${actor.role} ${path}`); }
  });

  it('lists the doctors who are ready and switched on, with what a patient needs to choose', async () => {
    const off = await C.makeClinic('off', { isActive: false }), unready = await C.makeClinic('unready', { readyAt: null }), idle = await C.makeClinic('idle', { specialty: 'DENTAL', hours: { create: [] } });
    const found = await L.ok(me, `/doctors?regionId=${L.region.id}&lat=27.01&lng=31.001`), ids = found.items.map(row => row.id), card = found.items.find(row => row.id === clinic.id);
    assert.deepEqual([ids.includes(off.id), ids.includes(unready.id), ids.at(-1)], [false, false, idle.id], 'the one without hours comes last');
    assert.deepEqual([card.state, card.examPricePiasters, card.booked, card.waiting, card.queueMode], ['OPEN', 15000, 0, 0, 'MIXED']); assert.ok(card.distanceMeters > 900 && card.distanceMeters < 1100);
    assert.deepEqual(found.specialties, ['DENTAL', 'GENERAL']);
    const page = await L.ok(me, `/doctors/${clinic.id}`); assert.equal(page.next.turnNumber, 1); assert.equal(page.hours.length, 7); assert.equal(page.phone, clinic.phone);
    for (const hidden of [off, unready]) assert.equal((await L.api(me, `/doctors/${hidden.id}`)).status, 404);
    // Nothing about the clinic's people or money is in what a customer reads.
    for (const word of ['revenue', 'capacity', 'version', 'members']) assert.equal(JSON.stringify([found, page]).toLowerCase().includes(word), false, word);
  });

  it('keeps each customer to their own people', async () => {
    const { items, myName } = await L.ok(me, '/people'); assert.deepEqual(items.map(row => [row.relation, row.name, row.openBookings]), [['SELF', 'Synthetic me', 0], ['SIBLING', 'Synthetic brother', 0]]); assert.ok(myName);
    const add = body => L.api(me, '/people', 'POST', { relation: 'CHILD', name: 'Synthetic', birthYear: 2015, sex: 'MALE', ...body });
    C.refused(await add({ relation: 'SELF' }), 409, /already/);
    for (const bad of [{ relation: 'COUSIN' }, { name: ' ' }, { birthYear: 1700 }, { birthYear: 3000 }, { sex: 'X' }, { phone: 'abc' }, { extra: 1 }]) C.refused(await add(bad), 400);
    const other = await C.makeCustomer('other'), body = { relation: 'SIBLING', name: 'Changed', birthYear: 1991, sex: 'FEMALE', phone: C.phone() };
    C.refused(await L.api(other, `/people/${brother.id}`, 'PUT', body), 404); C.refused(await L.api(other, `/people/${brother.id}`, 'DELETE', {}), 404); C.refused(await C.tryBook(other, clinic, brother.id), 404);
    for (let i = 0; i < 15; i++) await C.person(other, `Synthetic ${i}`); C.refused(await L.api(other, '/people', 'POST', { ...body, name: 'One more' }), 409, /Too many people/);
  });

  it('books for a brother: a turn, the clinic\'s own copy of him, and the desk hears of it', async () => {
    const key = randomUUID(), sent = await Promise.all([C.tryBook(me, clinic, brother.id, {}, key), C.tryBook(me, clinic, brother.id, {}, key)]);
    assert.deepEqual(sent.map(row => row.status), [201, 201]); assert.deepEqual(sent[0].body, sent[1].body, 'one press counts once');
    const { id, turnNumber } = sent[0].body, seen = await mine(me, id);
    assert.deepEqual([turnNumber, seen.status, seen.person.name, seen.person.relation, seen.person.sex, seen.pricePiasters, seen.canCancel, seen.canMove, seen.line.ahead], [1, 'CONFIRMED', 'Synthetic brother', 'SIBLING', 'MALE', 15000, true, true, 0]);
    assert.equal(Date.parse(seen.line.expected.to) - Date.parse(seen.line.expected.from), 1_800_000);
    const row = (await C.queue(clinic)).items.find(item => item.id === id); assert.deepEqual([row.name, row.phone, row.source], ['Synthetic brother', me.phone, 'APP']);
    C.refused(await C.tryBook(me, clinic, brother.id), 409, /already has a booking/); C.refused(await C.tryBook(me, clinic, self.id, { expectedPricePiasters: 1 }), 409, /price changed/); C.refused(await C.tryBook(me, clinic, self.id, { visitType: 'FOLLOW_UP', expectedPricePiasters: 7500 }), 409, /not a follow-up/);
    // The desk's browser is told, without a word about who or what for.
    await L.db.deviceToken.create({ data: { userId: clinic.desk.id, token: `synthetic-desk-${randomUUID()}`, platform: 'ANDROID' } }); fakePushOutbox.length = 0; await sendPendingPushes(L.db);
    const alert = fakePushOutbox.find(message => message.data.doctorBookingId === id); assert.equal(alert.title, 'حجز جديد من طيارك'); assert.deepEqual([alert.data.kind, alert.data.url], ['CLINIC_NEW_BOOKING', '/clinic']);
    assert.equal(JSON.stringify(fakePushOutbox).includes('Synthetic brother'), false); assert.deepEqual(await notices(clinic.desk), ['CLINIC_NEW_BOOKING']); assert.deepEqual(await notices(clinic.desk, ''), [], 'an app that does not know them is not given them');
    // Nobody else can open, cancel or move it.
    const stranger = await C.makeCustomer('stranger'); assert.equal((await L.api(stranger, `/doctor-bookings/${id}`)).status, 404);
    for (const [action, body] of [['cancel', { expectedVersion: 0 }], ['move', { expectedVersion: 0, day: C.day(1) }], ['complaint', { reason: 'PRICE' }]]) C.refused(await send(stranger, id, action, body), 404);
    assert.equal((await cancel(me, id)).status, 200); assert.equal((await C.queue(clinic)).items.find(item => item.id === id).status, 'CANCELLED'); C.refused(await C.step(clinic, id, 'restore'), 409, /patient cancelled/);
    assert.ok((await notices(clinic.desk)).includes('CLINIC_BOOKING_CANCELLED'));
  });

  it('follows the turn and tells the phone: confirmed, late, near, closed', async () => {
    const c = await C.makeClinic('live', { autoConfirm: false }), ahead = []; for (let i = 0; i < 4; i++) ahead.push(await C.add(c, { here: true }));
    const { id, turnNumber } = await C.book(me, c, brother.id); assert.equal(turnNumber, 5); assert.equal((await mine(me, id)).status, 'REQUESTED');
    assert.equal((await C.step(c, id, 'confirm')).status, 200); assert.deepEqual(await notices(me), ['CLINIC_CONFIRMED']);
    assert.equal((await C.next(c, null, ahead[0].id)).status, 200); let line = (await mine(me, id)).line; assert.deepEqual([line.insideTurn, line.ahead], [1, 3]); assert.equal((await notices(me)).includes('CLINIC_TURN_NEAR'), false);
    assert.equal((await L.api(c.desk, `/clinics/${c.id}/delay`, 'POST', { minutes: 30 })).body.told, 1); line = (await mine(me, id)).line; assert.equal(line.delayMinutes, 30); assert.ok(Date.parse(line.expected.at) >= Date.parse(line.delayUntil) - 300_000);
    assert.equal((await C.next(c, ahead[0].id, ahead[1].id)).status, 200); assert.equal((await C.next(c, ahead[1].id, ahead[2].id)).status, 200);
    assert.deepEqual((await notices(me)).sort(), ['CLINIC_CONFIRMED', 'CLINIC_LATE', 'CLINIC_TURN_NEAR'], 'near is said once');
    await L.db.deviceToken.create({ data: { userId: me.id, token: `synthetic-phone-${randomUUID()}`, platform: 'ANDROID' } }); fakePushOutbox.length = 0; await sendPendingPushes(L.db);
    const told = fakePushOutbox.filter(message => message.data.doctorBookingId === id); assert.equal(told.length, 3); assert.equal(/Synthetic|Dr |GENERAL/.test(JSON.stringify(told)), false, 'an alert says nothing about who is ill');
    const [first] = (await L.ok(me, '/notifications?clinics=1')).items; assert.equal(first.personName, 'Synthetic brother'); assert.equal((await L.api(clinic.desk, `/notifications/${first.id}/read`, 'POST', {})).status, 404); assert.equal((await L.ok(me, `/notifications/${first.id}/read`, 'POST', {})).read, true);
    // The clinic closes the day: the booking waits for the patient's choice, at the same price even after a change.
    assert.deepEqual((await L.ok(c.doctor, `/clinics/${c.id}/days/${C.today()}/closure`, 'POST', {})).told, 1); await L.db.clinic.update({ where: { id: c.id }, data: { examPricePiasters: 20000 } });
    let seen = await mine(me, id); assert.deepEqual([seen.status, seen.closedByClinic, seen.canCancel, seen.canMove, seen.line], ['CANCELLED', true, false, true, null]);
    assert.deepEqual((await L.ok(me, '/doctor-bookings')).items.map(row => row.id), [id]); assert.ok((await notices(me)).includes('CLINIC_CLOSED'));
    const options = await L.ok(me, `/doctors/${c.id}/days?personId=${brother.id}&moving=${id}`); assert.deepEqual([options.days.length, options.days[0].state, options.days[1].state, options.days[1].turnNumber], [15, 'CLOSED', 'OPEN', 1]);
    C.refused(await send(me, id, 'move', { expectedVersion: seen.version, day: C.today() }), 409, /another day/); C.refused(await send(me, id, 'move', { expectedVersion: seen.version, day: C.day(15) }), 409, /another day/);
    const moved = await send(me, id, 'move', { expectedVersion: seen.version, day: C.day(1) }); assert.equal(moved.status, 200); seen = await mine(me, moved.body.id); assert.deepEqual([seen.day, seen.pricePiasters, seen.status, seen.turnNumber], [C.day(1), 15000, 'REQUESTED', 1]);
    C.refused(await send(me, id, 'move', { expectedVersion: (await mine(me, id)).version, day: C.day(2) }), 409, /changed/); C.refused(await C.step(c, id, 'restore'), 409);
    assert.deepEqual((await L.ok(me, '/doctor-bookings')).items.map(row => row.id), [moved.body.id]); assert.equal((await cancel(me, moved.body.id)).status, 200);
  });

  it('wakes the open app when the queue moves, and nobody who has no booking there', async () => {
    const c = await C.makeClinic('signals'), first = await C.add(c, { here: true }), stranger = await C.makeCustomer('listens'), { id } = await C.book(me, c, brother.id), stop = new AbortController();
    const listen = async actor => { let heard = ''; const r = await fetch(`${C.url}/api/live-signals`, { headers: { Authorization: `Bearer ${L.tokenOf(actor)}` }, signal: stop.signal }); (async () => { for await (const chunk of r.body) heard += Buffer.from(chunk).toString(); })().catch(() => undefined);
      const count = () => heard.split('event: change').length - 1; for (let i = 0; i < 100 && !heard.includes('event: ready'); i++) await new Promise(done => setTimeout(done, 20)); return { count, heard: () => heard }; };
    const mineLine = await listen(me), otherLine = await listen(stranger), hears = async (step, what) => { const before = mineLine.count(); await step(); for (let i = 0; i < 100 && mineLine.count() === before; i++) await new Promise(done => setTimeout(done, 20)); assert.ok(mineLine.count() > before, what); };
    try {
      await hears(() => C.next(c, null, first.id), 'somebody went in'); await hears(() => L.ok(c.desk, `/clinics/${c.id}/delay`, 'POST', { minutes: 15 }), 'the doctor is late'); await hears(() => C.step(c, id, 'cancel'), 'the desk cancelled it');
      assert.equal(otherLine.count(), 0); assert.equal(mineLine.heard().includes(id), false, 'a signal says only that something changed');
    } finally { stop.abort(); }
  });

  it('opens a follow-up only for the person who was examined, and only from what was booked here', async () => {
    const c = await C.makeClinic('again'), { id } = await C.book(me, c, brother.id); C.refused(await send(me, id, 'complaint', { reason: 'OTHER' }), 400);
    await C.visit(c, id); const seen = await mine(me, id); assert.deepEqual([seen.status, seen.followUp.allowed, seen.followUp.until, seen.canCancel, seen.canMove], ['COMPLETED', true, C.day(14), false, false]);
    const days = who => L.ok(me, `/doctors/${c.id}/days?personId=${who.id}`).then(row => row.days[1].followUp); assert.equal((await days(brother)).allowed, true); assert.equal((await days(self)).reason, 'NO_EXAM');
    const again = await C.book(me, c, brother.id, { visitType: 'FOLLOW_UP', expectedPricePiasters: 7500, day: C.day(1) }); assert.equal((await mine(me, again.id)).pricePiasters, 7500); assert.equal((await mine(me, id)).followUp.reason, 'USED'); assert.equal((await cancel(me, again.id)).status, 200);
    // A visit that the desk wrote down on this customer's number is nobody's news in the app, and becomes one record on arrival.
    const own = await C.add(c, { phone: me.phone, name: 'Synthetic me', here: true }); assert.equal((await C.next(c, null, own.id)).status, 200); assert.equal((await C.next(c, own.id, null)).status, 200);
    assert.equal((await L.ok(me, '/doctor-bookings?view=PAST')).items.some(row => row.id === own.id), false); assert.equal((await days(self)).reason, 'NO_EXAM');
    const later = await C.book(me, c, self.id); assert.equal(await L.db.clinicPatient.count({ where: { clinicId: c.id, name: 'Synthetic me' } }), 2); assert.equal((await C.step(c, later.id, 'arrive')).status, 200);
    assert.equal(await L.db.clinicPatient.count({ where: { clinicId: c.id, name: 'Synthetic me' } }), 1); assert.equal((await C.queue(c, c.doctor)).items.length, 3); assert.equal((await days(self)).reason, 'NO_EXAM', 'the app still says only what was booked in it');
  });

  it('takes one complaint about a visit, and shows the answer', async () => {
    const c = await C.makeClinic('complaint'), soon = await C.book(me, c, brother.id, { day: C.day(2) }); C.refused(await send(me, soon.id, 'complaint', { reason: 'PRICE' }), 409, /last month/); await cancel(me, soon.id);
    const { id } = await C.book(me, c, self.id); await C.visit(c, id); assert.equal((await mine(me, id)).canComplain, true);
    assert.equal((await send(me, id, 'complaint', { reason: 'LONG_WAIT', body: 'Synthetic wait of two hours' })).status, 201); C.refused(await send(me, id, 'complaint', { reason: 'PRICE' }), 409, /already/);
    const seen = await mine(me, id); assert.deepEqual([seen.canComplain, seen.complaint.reason, seen.complaint.answer], [false, 'LONG_WAIT', null]);
    const complaint = await L.db.clinicComplaint.findFirstOrThrow({ where: { appointmentId: id } }); await L.ok(L.admin, `/admin/clinic-complaints/${complaint.id}/answer`, 'POST', { answer: 'Synthetic answer' });
    assert.equal((await mine(me, id)).complaint.answer, 'Synthetic answer'); assert.ok((await notices(me)).includes('CLINIC_COMPLAINT_ANSWERED'));
  });

  it('keeps the limits: days, bookings at once, a full day, and a clinic that takes people as they come', async () => {
    const busy = await C.makeCustomer('busy'), full = await C.makeClinic('full', { dailyCapacity: 5 }), walk = await C.makeClinic('walk', { queueMode: 'WALK_IN' }), people = []; for (let i = 0; i < 7; i++) people.push(await C.person(busy, `Busy ${i}`));
    for (const day of [C.day(-1), C.day(15)]) C.refused(await C.tryBook(busy, full, people[0].id, { day }), 409, /another day/); C.refused(await C.tryBook(busy, walk, people[0].id), 409, /in the order they come/);
    assert.equal((await L.ok(busy, `/doctors/${walk.id}`)).next, null);
    const crowd = await Promise.all(Array.from({ length: 8 }, async (_, i) => { const actor = await C.makeCustomer(`crowd ${i}`); return C.tryBook(actor, full, (await C.person(actor, 'Crowd')).id); }));
    assert.deepEqual(crowd.filter(row => row.status === 201).map(row => row.body.turnNumber).sort(), [1, 2, 3, 4, 5]); for (const row of crowd.filter(row => row.status !== 201)) C.refused(row, 409, /day is full/);
    assert.equal((await L.ok(busy, `/doctors/${full.id}/days?personId=${people[0].id}`)).days[0].state, 'FULL');
    for (let i = 0; i < 6; i++) await C.book(busy, clinic, people[i].id, { day: C.day(1 + i) }); C.refused(await C.tryBook(busy, clinic, people[6].id, { day: C.day(3) }), 409, /Too many open bookings/);
    // Switched off by Tayarak: gone from the list, while those who are booked still see and can cancel theirs.
    const c = await C.makeClinic('switched'), { id } = await C.book(me, c, brother.id, { day: C.day(1) }); await L.db.clinic.update({ where: { id: c.id }, data: { isActive: false } });
    assert.equal((await L.api(me, `/doctors/${c.id}`)).status, 404); assert.equal((await mine(me, id)).clinic.bookable, false); assert.equal((await cancel(me, id)).status, 200);
  });

  it('forgets a person on request: a booking is cancelled first, and a clinic keeps only a visit that happened', async () => {
    const c = await C.makeClinic('forget'), seen = await C.person(me, 'Synthetic visited', { phone: C.phone() }), never = await C.person(me, 'Synthetic never came');
    const visited = await C.book(me, c, seen.id); await C.visit(c, visited.id); await C.book(me, c, never.id, { day: C.day(1) });
    assert.equal((await L.ok(me, '/people')).items.find(row => row.id === never.id).openBookings, 1);
    await L.ok(me, `/people/${never.id}`, 'PUT', { relation: 'SIBLING', name: 'Synthetic renamed', birthYear: 1980, sex: 'FEMALE' }); assert.equal((await C.queue(c, c.desk, C.day(1))).items[0].name, 'Synthetic renamed');
    C.refused(await L.api(me, `/people/${never.id}`, 'DELETE', {}), 409, /has a booking/); assert.equal((await L.ok(me, `/people/${never.id}`, 'DELETE', { cancelBookings: true })).cancelled, 1); assert.equal((await L.ok(me, `/people/${seen.id}`, 'DELETE', {})).cancelled, 0);
    const rows = await L.db.clinicPatient.findMany({ where: { clinicId: c.id }, orderBy: { createdAt: 'asc' } }); assert.deepEqual(rows.map(row => [row.name, row.phone, row.ownPhone, row.personId, row.customerId, !!row.erasedAt]), [['Synthetic visited', me.phone, null, null, null, false], ['مريض محذوف', '', null, null, null, true]]);
    const old = await mine(me, visited.id); assert.deepEqual([old.person.id, old.person.name, old.canMove], [null, 'Synthetic visited', false]);
  });

  it('lets a customer leave: bookings first, then their people, notices and words are gone', async () => {
    const leaving = await C.makeCustomer('leaving'), c = await C.makeClinic('leaving'), who = await C.person(leaving, 'Synthetic leaving'), done = await C.book(leaving, c, who.id); await C.visit(c, done.id);
    assert.equal((await send(leaving, done.id, 'complaint', { reason: 'OTHER', body: 'Synthetic private words' })).status, 201); const open = await C.book(leaving, c, who.id, { day: C.day(1) });
    const leave = () => fetch(`${C.url}/api/auth/account/deletion`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(leaving)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: leaving.password, confirm: 'DELETE' }) });
    const refusal = await leave(); assert.equal(refusal.status, 409); assert.match((await refusal.json()).message, /doctor bookings/); await cancel(leaving, open.id); assert.equal((await leave()).status, 204);
    assert.deepEqual([await L.db.customerPerson.count({ where: { customerId: leaving.id } }), await L.db.clinicNotice.count({ where: { recipientId: leaving.id } }), await L.db.clinicPatient.count({ where: { customerId: leaving.id } })], [0, 0, 0]);
    assert.equal((await L.db.clinicComplaint.findFirstOrThrow({ where: { appointmentId: done.id } })).body, null);
  });

  it('keeps names and phones out of everything that is kept elsewhere', async () => {
    const text = JSON.stringify([await L.db.auditLog.findMany(), await L.db.mutationReceipt.findMany(), await L.db.clinicAppointmentEvent.findMany(), await L.db.clinicNotice.findMany(), await L.db.clinicAppointment.findMany()]);
    for (const row of [...await L.db.customerPerson.findMany(), ...await L.db.clinicPatient.findMany({ where: { erasedAt: null } })]) { assert.equal(text.includes(row.name), false, row.name); if (row.phone) assert.equal(text.includes(row.phone), false); }
  });

  it('clears old patients on the day that the owner chose, and nothing before it is set', async () => {
    const c = await C.makeClinic('old'), { id } = await C.book(me, c, brother.id); await C.visit(c, id); const recent = await C.add(c);
    await L.db.$executeRaw`UPDATE "ClinicPatient" SET "createdAt" = now() - interval '400 days' WHERE "clinicId" = ${c.id}`; await L.db.$executeRaw`UPDATE "ClinicAppointment" SET day = day - 400 WHERE id = ${id}`;
    const run = value => promisify(execFile)(process.execPath, ['scripts/retention.mjs'], { env: { ...process.env, ...Object.fromEntries(['RIDER_LOCATION_HOURS', 'CHAT_DAYS', 'SUPPORT_DAYS', 'RECEIPTS_DAYS', 'CHALLENGES_DAYS', 'JOIN_REQUESTS_DAYS', 'ANYTHING_RECEIPTS_DAYS', 'PARCEL_PHOTOS_DAYS', 'ORDER_PHOTOS_DAYS'].map(name => [`RETENTION_${name}`, ''])), RETENTION_CLINIC_DAYS: value }, windowsHide: true });
    assert.match((await run('')).stdout, /RETENTION_CLINIC_DAYS: not set, nothing deleted/); assert.match((await run('365')).stdout, /RETENTION_CLINIC_DAYS=365 days: 1 rows/);
    const rows = await L.db.clinicAppointment.findMany({ where: { clinicId: c.id }, orderBy: { day: 'asc' }, include: { patient: true } });
    assert.deepEqual(rows.map(row => [row.id, row.bookedById, row.pricePiasters, !!row.patient.erasedAt, row.patient.phone === '']), [[id, null, 15000, true, true], [recent.id, null, 15000, false, false]]);
    assert.equal((await C.queue(c, c.doctor)).items.length, 1); assert.equal((await L.ok(c.doctor, `/clinics/${c.id}/patients/search`, 'POST', {})).items.length, 1);
  });
});
