import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { addDays, instantOf } from '../dist/domain/clinic.js';
import { openClinicLab } from './clinic-fixture.mjs';

// The doctor, the desk and the customer in one day, as people really behave (docs/production/CLINICS.md, «What people do»):
// they forget, press the wrong name, come late, leave, book twice and change their minds. Each test is one such story, told
// through the three of them together. Synthetic people only.
describe('a clinic day with everybody in it', { concurrency: false }, () => {
  let C, L, me, brother, self;
  const mine = (actor, id) => L.ok(actor, `/doctor-bookings/${id}`), send = async (actor, id, action, body = {}) => L.api(actor, `/doctor-bookings/${id}/${action}`, 'POST', { expectedVersion: (await mine(actor, id)).version, ...body });
  const kinds = async (actor, id) => (await L.ok(actor, '/notifications?clinics=1')).items.filter(row => !id || row.doctorBookingId === id).map(row => row.kind);
  const row = async (c, id, actor) => (await C.queue(c, actor)).items.find(item => item.id === id);
  const done = answer => { assert.ok([200, 201].includes(answer.status), JSON.stringify(answer.body)); return answer.body; };
  const date = day => new Date(`${day}T00:00:00Z`);
  /** A day that is over cannot be written through the service, so the whole day moves into the past. */
  const sleep = async (c, days = 1) => { const on = date(C.today()), to = date(C.day(-days)); await L.db.clinicDay.updateMany({ where: { clinicId: c.id, day: on }, data: { day: to } }); await L.db.clinicAppointment.updateMany({ where: { clinicId: c.id, day: on }, data: { day: to } }); };
  const finish = (c, day, body, actor = c.desk) => L.api(actor, `/clinics/${c.id}/days/${day}/finish`, 'POST', body);
  const visitType = async (c, id, type, price, actor = c.desk) => L.api(actor, `/clinics/${c.id}/appointments/${id}/visit`, 'POST', { expectedVersion: (await row(c, id)).version, visitType: type, expectedPricePiasters: price });

  before(async () => {
    C = await openClinicLab({ PUSH_PROVIDER: 'fake' }); ({ L } = C);
  }, { timeout: 180_000 });
  // Each story has its own family, so the open bookings of one do not stop another.
  beforeEach(async () => {
    me = await C.makeCustomer('me'); self = await C.person(me, 'Synthetic me', { relation: 'SELF' }); brother = await C.person(me, 'Synthetic brother');
  });
  after(() => C?.close());

  it('the desk went home without finishing the day: the next morning says who was seen, and the follow-up and the revenue come back', async () => {
    const c = await C.makeClinic('forgot'), inside = await C.book(me, c, brother.id), absent = await C.book(me, c, self.id), waiting = await C.add(c, { here: true });
    done(await C.step(c, inside.id, 'arrive')); done(await C.next(c, null, inside.id)); await sleep(c);
    assert.equal((await mine(me, inside.id)).followUp, null, 'nobody said that the visit happened');
    const left = (await C.queue(c)).unfinished; assert.equal(left.day, C.day(-1)); assert.deepEqual(left.items.map(item => [item.turnNumber, item.status]), [[1, 'IN_PROGRESS'], [2, 'CONFIRMED'], [3, 'ARRIVED']]);
    const all = { came: [inside.id, waiting.id], absent: [absent.id] };
    C.refused(await finish(c, left.day, { came: [inside.id], absent: [] }), 409, /changed/); C.refused(await finish(c, left.day, { came: [inside.id, inside.id, waiting.id], absent: [absent.id] }), 400); C.refused(await finish(c, left.day, { ...all, absent: [absent.id, inside.id] }), 400);
    C.refused(await finish(c, C.today(), { came: [], absent: [] }), 409); C.refused(await finish(c, C.day(-60), all), 409); C.refused(await finish(c, left.day, all, me), 404);
    assert.deepEqual(done(await finish(c, left.day, all)), { day: left.day, came: 2, absent: 1 });
    assert.equal((await C.queue(c)).unfinished, null); const seen = await mine(me, inside.id); assert.deepEqual([seen.status, seen.followUp.allowed, seen.followUp.until], ['COMPLETED', true, addDays(left.day, 14)]);
    assert.equal((await mine(me, absent.id)).status, 'NO_SHOW'); assert.deepEqual(await kinds(me, absent.id), ['CLINIC_TURN_NEAR'], 'what was said on the day, and nothing today: old news rings nobody');
    const month = [await L.ok(c.doctor, `/clinics/${c.id}/report?range=MONTH`), await L.ok(c.doctor, `/clinics/${c.id}/report?range=LAST_MONTH`)]; assert.equal(month.reduce((sum, one) => sum + one.total.revenuePiasters, 0), 30000);
    C.refused(await finish(c, left.day, all), 409, /changed/);
  });

  it('a request that the clinic never answered is not the patient’s absence', async () => {
    const c = await C.makeClinic('silent', { autoConfirm: false }), asked = await C.book(me, c, brother.id); await sleep(c, 2);
    done(await finish(c, C.day(-2), { came: [], absent: [asked.id] })); assert.equal((await mine(me, asked.id)).status, 'CANCELLED'); assert.equal((await mine(me, asked.id)).cancelledByPatient, false);
  });

  it('the desk pressed «وصل» on the wrong name: it is taken back, and the customer hears nothing of it', async () => {
    const c = await C.makeClinic('wrong'), { id } = await C.book(me, c, brother.id); done(await C.step(c, id, 'arrive')); C.refused(await send(me, id, 'cancel'), 409);
    done(await C.step(c, id, 'not-here')); const seen = await row(c, id); assert.deepEqual([seen.status, seen.arrivedAt, seen.turnNumber], ['CONFIRMED', null, 1]); assert.deepEqual(await kinds(me, id), []);
    assert.equal((await mine(me, id)).canCancel, true); done(await send(me, id, 'cancel'));
    // Somebody who never came leaves nothing behind at the clinic.
    const gone = await C.person(me, 'Synthetic gone'), other = await C.book(me, c, gone.id); done(await C.step(c, other.id, 'arrive')); done(await C.step(c, other.id, 'not-here')); done(await L.api(me, `/people/${gone.id}`, 'DELETE', { cancelBookings: true }));
    assert.equal(await L.db.clinicPatient.count({ where: { clinicId: c.id, name: 'Synthetic gone' } }), 0);
  });

  it('booked as an examination, and it is a follow-up: the desk corrects it and the turn stays', async () => {
    const c = await C.makeClinic('mistake'), first = await C.book(me, c, brother.id); await C.visit(c, first.id); await sleep(c, 3);
    const other = await C.add(c), { id } = await C.book(me, c, brother.id); C.refused(await visitType(c, other.id, 'FOLLOW_UP', 7500), 409, /not a follow-up/); C.refused(await visitType(c, id, 'FOLLOW_UP', 15000), 409, /price changed/);
    done(await visitType(c, id, 'FOLLOW_UP', 7500)); let seen = await mine(me, id); assert.deepEqual([seen.turnNumber, seen.visitType, seen.pricePiasters, seen.status], [2, 'FOLLOW_UP', 7500, 'CONFIRMED']); assert.deepEqual(await kinds(me, id), ['CLINIC_VISIT_CHANGED']);
    assert.equal((await mine(me, first.id)).followUp.reason, 'USED'); C.refused(await visitType(c, id, 'FOLLOW_UP', 7500), 409);
    done(await C.step(c, id, 'arrive')); done(await C.next(c, null, id)); done(await visitType(c, id, 'EXAM', 15000, c.doctor)); seen = await mine(me, id); assert.deepEqual([seen.visitType, seen.pricePiasters], ['EXAM', 15000], 'the doctor says that it is a new illness');
    assert.equal((await mine(me, first.id)).followUp.allowed, true); done(await C.next(c, id, null)); C.refused(await visitType(c, id, 'FOLLOW_UP', 7500), 409); assert.equal((await C.queue(c, c.doctor)).revenuePiasters, 15000);
  });

  it('people before me never came and nobody wrote it down: I still hear that my turn is near', async () => {
    const c = await C.makeClinic('absent'), missing = []; for (let i = 0; i < 4; i++) missing.push(await C.add(c)); const here = []; for (let i = 0; i < 3; i++) here.push(await C.add(c, { here: true }));
    const { id, turnNumber } = await C.book(me, c, brother.id); assert.equal(turnNumber, 8); assert.equal((await mine(me, id)).line.ahead, 7);
    done(await C.next(c, null, here[0].id)); assert.equal((await mine(me, id)).line.ahead, 6, 'one who went in early says nothing about the others'); assert.deepEqual(await kinds(me, id), []);
    done(await C.next(c, here[0].id, here[1].id)); const line = (await mine(me, id)).line; assert.deepEqual([line.insideTurn, line.ahead], [6, 1]); assert.deepEqual(await kinds(me, id), ['CLINIC_TURN_NEAR']);
    const stranger = await C.makeCustomer('asks'), page = await L.ok(stranger, `/doctors/${c.id}`); assert.ok(Date.parse(page.next.expected.at) - Date.now() < 3 * 12 * 60_000, 'a new booking waits for the three who are here, not for the four who are not');
    // One of them comes after all: the turn is theirs, before mine.
    done(await C.step(c, missing[1].id, 'arrive')); assert.equal((await mine(me, id)).line.ahead, 2);
  });

  it('an urgent case goes in first, and everybody else keeps the place they had', async () => {
    const c = await C.makeClinic('urgent'), { id } = await C.book(me, c, brother.id), others = []; for (let i = 0; i < 2; i++) others.push(await C.add(c)); const urgent = await C.add(c, { here: true });
    done(await C.next(c, null, urgent.id)); const line = (await mine(me, id)).line; assert.deepEqual([line.insideTurn, line.ahead], [4, 0]); done(await C.step(c, id, 'arrive')); done(await C.next(c, urgent.id, id)); assert.equal((await mine(me, id)).status, 'IN_PROGRESS');
  });

  const put = (c, actor, extra = {}) => L.api(actor, `/clinics/${c.id}/appointments`, 'POST', { phone: C.phone(), name: 'Synthetic urgent', visitType: 'EXAM', urgent: true, expectedPricePiasters: 30000, here: true, ...extra });
  const price = async (c, id, pricePiasters, actor = c.desk, version) => L.api(actor, `/clinics/${c.id}/appointments/${id}/price`, 'POST', { expectedVersion: version ?? (await row(c, id)).version, pricePiasters });
  it('urgent, with its own price: the desk lets it in first even on a full day, and those who wait see one more before them', async () => {
    const c = await C.makeClinic('urgent price', { urgentPricePiasters: 30000, dailyCapacity: 2 }), first = await C.add(c, { here: true }), { id } = await C.book(me, c, brother.id);
    assert.equal((await mine(me, id)).line.ahead, 1); C.refused(await put(c, c.desk), 409, /day is full/); C.refused(await put(c, c.desk, { urgent: false, over: true, expectedPricePiasters: 15000 }), 403, /Only the doctor/);
    const urgent = done(await put(c, c.desk, { over: true })), seen = await row(c, urgent.id); assert.deepEqual([seen.urgent, seen.pricePiasters, seen.visitType], [true, 30000, 'EXAM']); assert.equal((await mine(me, id)).line.ahead, 2, 'the customer is told the truth about the wait');
    const second = done(await put(c, c.desk, { over: true })); done(await C.next(c, null, urgent.id)); done(await C.next(c, urgent.id, second.id)); done(await C.next(c, second.id, null)); assert.equal((await mine(me, id)).line.ahead, 1, 'two urgent ones went in, and nobody lost a turn by it');
    C.refused(await put(c, c.desk, { over: true, visitType: 'FOLLOW_UP' }), 400, /Only an examination/); C.refused(await put(c, c.desk, { day: C.day(1), here: false }), 400, /today only/); C.refused(await put(c, c.desk, { over: true, expectedPricePiasters: 15000 }), 409, /price changed/);
    const { total } = await L.ok(c.doctor, `/clinics/${c.id}/report`); assert.deepEqual([total.revenuePiasters, total.exams, total.urgent], [60000, 2, 2]); assert.ok(first.id);
  });
  it('a clinic without an urgent price has no urgent visit, and an ordinary booking may become urgent at the desk', async () => {
    const none = await C.makeClinic('no urgent'); C.refused(await put(none, none.desk), 409, /no urgent examination/);
    const c = await C.makeClinic('turns urgent', { urgentPricePiasters: 30000 }), before = await C.add(c, { here: true }), { id } = await C.book(me, c, brother.id), change = async body => L.api(c.desk, `/clinics/${c.id}/appointments/${id}/visit`, 'POST', { expectedVersion: (await row(c, id)).version, visitType: 'EXAM', ...body });
    done(await change({ urgent: true, expectedPricePiasters: 30000 })); const seen = await mine(me, id); assert.deepEqual([seen.urgent, seen.pricePiasters, seen.line.ahead], [true, 30000, 0]); assert.ok((await kinds(me, id)).includes('CLINIC_VISIT_CHANGED')); assert.ok(before.id);
    done(await change({ urgent: false, expectedPricePiasters: 15000 })); assert.deepEqual([(await mine(me, id)).pricePiasters, (await mine(me, id)).line.ahead], [15000, 1]);
    // The day is closed on an urgent one: on another day it is an ordinary examination at the ordinary price.
    done(await change({ urgent: true, expectedPricePiasters: 30000 })); done(await L.api(c.doctor, `/clinics/${c.id}/days/${C.today()}/closure`, 'POST', {})); const moved = done(await send(me, id, 'move', { day: C.day(1) })), later = await mine(me, moved.id); assert.deepEqual([later.urgent, later.pricePiasters], [false, 15000]);
  });
  it('the desk lowers a price and waives another after the visit: the customer sees it, and the doctor sees who did it and how much', async () => {
    const c = await C.makeClinic('lowered'), { id } = await C.book(me, c, brother.id), other = await C.add(c);
    done(await price(c, id, 10000)); const seen = await mine(me, id); assert.deepEqual([seen.pricePiasters, seen.fullPricePiasters], [10000, 15000]); const his = await row(c, id, c.doctor); assert.equal(his.loweredBy, 'Synthetic lowered RECEPTION'); assert.equal((await row(c, id)).loweredBy, undefined);
    C.refused(await price(c, id, 15001), 400, /only be lowered/); C.refused(await price(c, id, 5000, c.desk, 0), 409, /queue changed/); C.refused(await price(c, id, -1), 400); const stranger = await C.makeClinic('stranger'); C.refused(await price(c, id, 0, stranger.desk), 404); C.refused(await price(c, id, 0, me), 404);
    done(await price(c, id, 15000)); assert.equal((await mine(me, id)).fullPricePiasters, null, 'put back'); done(await price(c, id, 10000));
    await C.visit(c, other.id); done(await price(c, other.id, 0, c.doctor)); await C.visit(c, id); const { total, days } = await L.ok(c.doctor, `/clinics/${c.id}/report`); assert.deepEqual([total.revenuePiasters, total.loweredPiasters, days[0].loweredPiasters], [10000, 20000, 20000]);
    const wrote = await L.db.auditLog.findMany({ where: { action: 'CLINIC_PRICE_LOWERED', entityId: c.id }, orderBy: { createdAt: 'asc' } }); assert.deepEqual(wrote.map(one => [one.actorId, one.detailJson.before, one.detailJson.after]), [[c.desk.id, 15000, 10000], [c.desk.id, 10000, 15000], [c.desk.id, 15000, 10000], [c.doctor.id, 15000, 0]]);
    await sleep(c); C.refused(await price(c, id, 0, c.desk, (await L.db.clinicAppointment.findUnique({ where: { id } })).version), 409, /day is over/);
  });

  it('called and nobody answered: the customer hears it, comes late and keeps the number', async () => {
    const c = await C.makeClinic('late'), { id } = await C.book(me, c, brother.id), next = await C.add(c, { here: true }); done(await C.step(c, id, 'no-show')); assert.deepEqual(await kinds(me, id), ['CLINIC_NO_SHOW']);
    done(await C.next(c, null, next.id)); done(await C.step(c, id, 'arrive')); assert.deepEqual([(await row(c, id)).status, (await row(c, id)).turnNumber, (await mine(me, id)).line.ahead], ['ARRIVED', 1, 0]);
  });

  it('a full day: a place that somebody missed is free again, and only the doctor takes one more', async () => {
    const c = await C.makeClinic('full', { dailyCapacity: 2 }), a = await C.add(c), b = await C.add(c), more = () => ({ phone: C.phone(), name: 'Synthetic more', visitType: 'EXAM', expectedPricePiasters: 15000, here: true }), put = (actor, extra = {}) => L.api(actor, `/clinics/${c.id}/appointments`, 'POST', { ...more(), ...extra });
    C.refused(await C.tryBook(me, c, brother.id), 409, /day is full/); C.refused(await put(c.desk), 409, /day is full/); done(await C.step(c, a.id, 'no-show'));
    const { id } = done(await C.tryBook(me, c, brother.id)); assert.ok(id); assert.equal((await C.queue(c)).counts.booked, 2); C.refused(await put(c.desk), 409, /day is full/);
    C.refused(await put(c.doctor), 409, /day is full/); C.refused(await put(c.desk, { over: true }), 403); done(await put(c.doctor, { over: true })); assert.equal((await C.queue(c)).counts.booked, 3);
    for (let i = 0; i < 2; i++) await C.add(c, { day: C.day(1) }); C.refused(await put(c.doctor, { here: false, day: C.day(1) }), 409, /day is full/); C.refused(await put(c.doctor, { here: false, day: C.day(1), over: true }), 403);
    // The one who was missed comes after all: nobody is sent home.
    done(await C.step(c, a.id, 'arrive')); assert.ok(b.id);
  });

  it('somebody without a mobile is in the queue by name, and two of them are two patients', async () => {
    const c = await C.makeClinic('plain'), put = body => L.api(c.desk, `/clinics/${c.id}/appointments`, 'POST', { name: 'Synthetic elder', visitType: 'EXAM', expectedPricePiasters: 15000, here: true, ...body });
    const found = await L.ok(c.desk, `/clinics/${c.id}/patients/lookup`, 'POST', { phone: null }); assert.deepEqual([found.patients, found.nextTurn], [[], 1]);
    const first = done(await put()), second = done(await put()); assert.notEqual(first.id, second.id); assert.deepEqual((await C.queue(c)).items.map(item => item.phone), ['', '']);
    C.refused(await put({ here: false }), 400); C.refused(await put({ visitType: 'FOLLOW_UP', expectedPricePiasters: 7500 }), 409, /not a follow-up/); C.refused(await put({ name: undefined, patientId: (await C.queue(c)).items[0].patientId ?? 'none' }), 400);
    done(await C.next(c, null, first.id)); done(await C.next(c, first.id, second.id)); assert.equal((await L.ok(c.doctor, `/clinics/${c.id}/patients/search`, 'POST', { search: 'elder' })).items.length, 2);
  });

  it('the doctor takes a weekday off the hours while people are booked on it: the doctor sees them and lets them know', async () => {
    const c = await C.makeClinic('hours'), on = C.day(3), weekday = date(on).getUTCDay(), { id } = await C.book(me, c, brother.id, { day: on }); await C.add(c, { day: on });
    const now = await L.ok(c.doctor, `/clinics/${c.id}/settings`); assert.deepEqual(now.stranded, []); const { examPricePiasters, followUpPricePiasters, followUpWindowDays, maxFollowUps, queueMode, dailyCapacity, averageMinutes, autoConfirm } = now;
    done(await L.api(c.doctor, `/clinics/${c.id}/settings`, 'PUT', { expectedVersion: now.version, examPricePiasters, followUpPricePiasters, followUpWindowDays, maxFollowUps, queueMode, dailyCapacity, averageMinutes, autoConfirm, hours: C.everyDay.filter(one => one.weekday !== weekday) }));
    assert.deepEqual((await L.ok(c.doctor, `/clinics/${c.id}/settings`)).stranded, [{ day: on, count: 2 }]); assert.equal((await mine(me, id)).status, 'CONFIRMED', 'nobody is cancelled by a change of hours');
    assert.equal(done(await L.api(c.doctor, `/clinics/${c.id}/days/${on}/closure`, 'POST', {})).told, 1); assert.deepEqual((await L.ok(c.doctor, `/clinics/${c.id}/settings`)).stranded, []); assert.deepEqual(await kinds(me, id), ['CLINIC_CLOSED']); assert.equal((await mine(me, id)).canMove, true);
  });

  it('the doctor leaves for an emergency with people in the waiting room: they choose another day at the same price', async () => {
    const c = await C.makeClinic('leaves'), { id } = await C.book(me, c, brother.id); done(await C.step(c, id, 'arrive')); done(await L.api(c.desk, `/clinics/${c.id}/days/${C.today()}/closure`, 'POST', { reason: 'Synthetic' })); assert.equal((await mine(me, id)).status, 'ARRIVED');
    done(await C.step(c, id, 'cancel')); const seen = await mine(me, id); assert.deepEqual([seen.status, seen.closedByClinic, seen.canMove], ['CANCELLED', true, true]); assert.deepEqual(await kinds(me, id), ['CLINIC_CLOSED']);
    await L.db.clinic.update({ where: { id: c.id }, data: { examPricePiasters: 20000 } }); const moved = done(await send(me, id, 'move', { day: C.day(1) })); assert.equal((await mine(me, moved.id)).pricePiasters, 15000);
  });

  it('booked days ago and forgotten: the customer is reminded once on the day, before the clinic opens', async () => {
    const { remindToday } = await import('../dist/clinics/clinic-reminders.js'), evening = [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute: 1020, closeMinute: 1320 })), c = await C.makeClinic('remind', { hours: { create: evening } }), on = C.day(2), at = minute => instantOf(on, minute);
    const { id } = await C.book(me, c, brother.id, { day: on }), dropped = await C.book(me, c, self.id, { day: on }), desk = await C.add(c, { day: on }); done(await send(me, dropped.id, 'cancel'));
    await remindToday(L.db, at(13 * 60)); assert.deepEqual(await kinds(me, id), [], 'not four hours before'); await remindToday(L.db, at(14 * 60 + 5)); await remindToday(L.db, at(15 * 60)); assert.deepEqual(await kinds(me, id), ['CLINIC_TODAY']); assert.deepEqual(await kinds(me, dropped.id), []);
    assert.equal(await L.db.clinicNotice.count({ where: { appointmentId: desk.id } }), 0);
    // Nobody is reminded of what they booked an hour ago, of a day that is closed, or of a clinic that is done.
    const fresh = await C.makeClinic('fresh'), now = await C.book(me, fresh, brother.id); await remindToday(L.db, new Date()); assert.deepEqual(await kinds(me, now.id), []);
    const shut = await C.makeClinic('shut', { hours: { create: evening } }), missed = await C.book(me, shut, brother.id, { day: on }); await remindToday(L.db, at(22 * 60 + 1)); assert.deepEqual(await kinds(me, missed.id), []);
  });

  it('the customer cancels while the desk presses «وصل»: one of them wins, and both see the same thing', async () => {
    const c = await C.makeClinic('race');
    for (let i = 0; i < 4; i++) { const { id } = await C.book(me, c, brother.id), body = { expectedVersion: 0 }, [a, b] = await Promise.all([L.api(me, `/doctor-bookings/${id}/cancel`, 'POST', body), L.api(c.desk, `/clinics/${c.id}/appointments/${id}/arrive`, 'POST', body)]);
      assert.deepEqual([a.status, b.status].sort(), [200, 409]); const status = a.status === 200 ? 'CANCELLED' : 'ARRIVED'; assert.equal((await mine(me, id)).status, status); assert.equal((await row(c, id)).status, status); if (status === 'ARRIVED') done(await C.step(c, id, 'cancel')); }
  });

  it('a busy evening: many customers and desks at many clinics at the same moment, and nobody is sent away', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, async (_, i) => { const c = await C.makeClinic(`evening ${i}`), actor = await C.makeCustomer(`evening ${i}`); return { c, actor, who: await C.person(actor, 'Synthetic evening') }; }));
    const booked = await Promise.all(all.flatMap(({ c, actor, who }) => [C.tryBook(actor, c, who.id), L.api(c.desk, `/clinics/${c.id}/appointments`, 'POST', { phone: C.phone(), name: 'Synthetic phone call', visitType: 'EXAM', expectedPricePiasters: 15000, here: false })]));
    assert.deepEqual(booked.map(answer => answer.status), booked.map(() => 201)); const turns = all.map((_, i) => [booked[2 * i].body.turnNumber, booked[2 * i + 1].body.turnNumber].sort()); assert.deepEqual(turns, turns.map(() => [1, 2]));
    const moved = await Promise.all(all.map(({ c }, i) => i % 2 ? L.api(all[i].actor, `/doctor-bookings/${booked[2 * i].body.id}/cancel`, 'POST', { expectedVersion: 0 }) : L.api(c.desk, `/clinics/${c.id}/appointments/${booked[2 * i].body.id}/arrive`, 'POST', { expectedVersion: 0 }))); assert.deepEqual(moved.map(answer => answer.status), moved.map(() => 200));
  });

  it('both parents book the same child: two turns, the desk drops one, and only that parent hears of it', async () => {
    const c = await C.makeClinic('twice'), wife = await C.makeCustomer('wife'), child = { relation: 'CHILD', birthYear: 2020 }, a = await C.book(me, c, (await C.person(me, 'Synthetic child', child)).id), b = await C.book(wife, c, (await C.person(wife, 'Synthetic child', child)).id);
    assert.deepEqual([a.turnNumber, b.turnNumber], [1, 2]); done(await C.step(c, b.id, 'cancel')); assert.deepEqual(await kinds(wife), ['CLINIC_CANCELLED']); assert.deepEqual(await kinds(me, a.id), []); done(await C.step(c, a.id, 'arrive')); assert.equal((await mine(wife, b.id)).status, 'CANCELLED');
  });

  it('tired of waiting, they leave and come back: the desk lets the place go, and a new turn is taken the same day', async () => {
    const c = await C.makeClinic('tired'), { id } = await C.book(me, c, brother.id); done(await C.step(c, id, 'arrive')); C.refused(await send(me, id, 'move', { day: C.day(1) }), 409); done(await C.step(c, id, 'cancel')); const again = await C.book(me, c, brother.id); assert.equal(again.turnNumber, 2); done(await C.step(c, id, 'restore').then(answer => { C.refused(answer, 409, /already in the queue/); return { status: 200 }; }));
  });

  it('a clinic that is open until ten says so about a turn that would come after ten', async () => {
    const c = await C.makeClinic('night', { averageMinutes: 120, hours: { create: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute: 1020, closeMinute: 1200 })) } }), day = async () => (await L.ok(me, `/doctors/${c.id}/days?personId=${brother.id}`)).days[1];
    assert.equal((await day()).expected.afterClose, false); for (let i = 0; i < 2; i++) await C.add(c, { day: C.day(1) }); assert.equal((await day()).expected.afterClose, true);
  });
});
