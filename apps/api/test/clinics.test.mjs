import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { addDays, clinicDay } from '../dist/domain/clinic.js';
import { forgetSwitches } from '../dist/management/region-services.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Doctors and clinics, the clinic's own side (docs/production/CLINICS.md): the queue of the day and the doctor's settings.
describe('clinics', { concurrency: false }, () => {
  const saved = process.env.CLINICS_ENABLED;
  let L, clinic, doctor, desk, other, otherDoctor, serial = 0;
  const date = day => new Date(`${day}T00:00:00Z`), today = () => clinicDay(new Date());
  const phone = () => `+20100${String(1000000 + ++serial)}`;
  const everyDay = [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute: 240, closeMinute: 1680 }));
  const makeClinic = async (name, extra = {}) => {
    const row = await L.db.clinic.create({ data: { regionId: L.region.id, name: `Synthetic ${name}`, doctorName: `Dr ${name}`, specialty: 'Synthetic', addressText: 'Synthetic', examPricePiasters: 15000, followUpPricePiasters: 7500, hours: { create: everyDay }, ...extra } });
    const people = {};
    for (const role of ['DOCTOR', 'RECEPTION']) { people[role] = await L.user('MERCHANT', `${name} ${role}`); await L.db.clinicMember.create({ data: { clinicId: row.id, userId: people[role].id, role } }); }
    return { ...row, doctor: people.DOCTOR, desk: people.RECEPTION };
  };
  const queue = (actor = desk, id = clinic.id) => L.ok(actor, `/clinics/${id}/queue`);
  const adding = (extra = {}) => ({ phone: phone(), name: `Synthetic patient ${serial}`, visitType: 'EXAM', expectedPricePiasters: 15000, here: false, ...extra });
  const add = (extra, actor = desk, id = clinic.id) => L.ok(actor, `/clinics/${id}/appointments`, 'POST', adding(extra));
  const item = async (id, actor = desk, clinicId = clinic.id) => (await queue(actor, clinicId)).items.find(row => row.id === id);
  const step = async (id, action, actor = desk, clinicId = clinic.id) => L.api(actor, `/clinics/${clinicId}/appointments/${id}/${action}`, 'POST', { expectedVersion: (await item(id, actor, clinicId)).version });
  const next = (currentId, nextId, actor = desk, id = clinic.id) => L.api(actor, `/clinics/${id}/queue/next`, 'POST', { currentId, nextId });
  const refused = (answer, status, message) => { assert.equal(answer.status, status, JSON.stringify(answer.body)); if (message) assert.match(answer.body.message, message); };
  const open = enabled => L.db.regionServiceSwitch.upsert({ where: { regionId_service: { regionId: L.region.id, service: 'CLINICS' } }, create: { regionId: L.region.id, service: 'CLINICS', enabled, reason: 'Synthetic', updatedById: L.admin.id }, update: { enabled } }).then(forgetSwitches);
  /** A finished examination some days ago, for the follow-up rules; past days have no endpoint that writes them. */
  const pastExam = async (clinicId, patientId, daysAgo, turnNumber) => L.db.clinicAppointment.create({ data: { clinicId, patientId, day: date(addDays(today(), -daysAgo)), turnNumber, visitType: 'EXAM', pricePiasters: 15000, source: 'PHONE', status: 'COMPLETED' } });

  before(async () => {
    process.env.CLINICS_ENABLED = 'true';
    L = await openRecoveryLab({ vendors: 1 });
    clinic = await makeClinic('one'); ({ doctor, desk } = clinic);
    other = await makeClinic('two'); otherDoctor = other.doctor;
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); if (saved === undefined) delete process.env.CLINICS_ENABLED; else process.env.CLINICS_ENABLED = saved; });

  it('takes nobody until the server and the region open it', async () => {
    refused(await L.api(desk, `/clinics/${clinic.id}/appointments`, 'POST', adding()), 503);
    assert.equal((await queue()).takesPatients, false);
    await open(true); assert.equal((await queue()).takesPatients, true);
    process.env.CLINICS_ENABLED = 'false';
    refused(await L.api(desk, `/clinics/${clinic.id}/appointments`, 'POST', adding()), 503);
    process.env.CLINICS_ENABLED = 'true';
  });

  it('shows a clinic to its own staff only', async () => {
    const strangers = [L.admin, L.support, await L.user('FINANCE'), L.merchants[0], otherDoctor, other.desk, await L.user('CUSTOMER'), await L.user('RIDER'), await L.user('SUPER_ADMIN')];
    const row = await add(), body = { expectedVersion: 0 }, at = `/clinics/${clinic.id}`;
    const calls = [[`${at}/queue`], [`${at}/settings`], [`${at}/settings`, 'PUT', { ...await settingsBody() }], [`${at}/patients/lookup`, 'POST', { phone: phone() }], [`${at}/appointments`, 'POST', adding()], [`${at}/appointments/${row.id}/arrive`, 'POST', body],
      [`${at}/queue/next`, 'POST', { currentId: null, nextId: row.id }], [`${at}/delay`, 'POST', { minutes: 15 }], [`${at}/days`], [`${at}/patients/search`, 'POST', {}], [`${at}/patients/none`], [`${at}/report`], [`${at}/staff`], [`${at}/staff`, 'POST', { phone: phone(), displayName: 'Synthetic' }], [`${at}/staff/none`, 'PATCH', { isActive: false }], [`${at}/staff/none/code`, 'POST'], [`${at}/days/${today()}/closure`, 'POST', {}], [`${at}/days/${today()}/closure`, 'DELETE']];
    for (const stranger of strangers) for (const [path, method, sent] of calls) { const answer = await L.api(stranger, path, method, sent); assert.equal(answer.status, 404, `${stranger.role} ${method} ${path} ${JSON.stringify(answer.body)}`); }
    for (const [path, method, sent] of calls) assert.equal((await L.api(null, path, method, sent)).status, 401);
    // Another clinic's own desk cannot reach this appointment through its own address either.
    refused(await L.api(other.desk, `/clinics/${other.id}/appointments/${row.id}/arrive`, 'POST', body), 404);
    refused(await L.api(other.desk, `/clinics/${other.id}/queue/next`, 'POST', { currentId: null, nextId: row.id }), 409);
    assert.deepEqual((await L.ok(desk, '/clinics')), { clinics: [{ id: clinic.id, name: clinic.name, doctorName: clinic.doctorName, addressText: clinic.addressText, role: 'RECEPTION' }], hasShop: false });
    assert.deepEqual(await L.ok(L.merchants[0], '/clinics'), { clinics: [], hasShop: true });
    for (const actor of [L.admin, await L.user('CUSTOMER')]) refused(await L.api(actor, '/clinics'), 403);
    assert.equal((await item(row.id)).status, 'CONFIRMED');
    // Someone who left the clinic.
    const left = await L.user('MERCHANT', 'left'); await L.db.clinicMember.create({ data: { clinicId: clinic.id, userId: left.id, role: 'DOCTOR', isActive: false } });
    refused(await L.api(left, `${at}/queue`), 404);
    assert.equal((await step(row.id, 'cancel')).status, 200);
  });
  it('lets a clinic that Tayarak switched off finish its queue, and take nobody new', async () => {
    const c = await makeClinic('off'), here = await add({ here: true }, c.desk, c.id);
    await L.db.clinic.update({ where: { id: c.id }, data: { isActive: false } });
    refused(await L.api(c.desk, `/clinics/${c.id}/appointments`, 'POST', adding()), 503, /not switched this clinic on/);
    const seen = await queue(c.desk, c.id); assert.deepEqual([seen.isActive, seen.takesPatients], [false, false]);
    assert.equal((await next(null, here.id, c.desk, c.id)).status, 200); assert.equal((await next(here.id, null, c.desk, c.id)).status, 200);
    assert.equal((await L.ok(c.doctor, `/clinics/${c.id}/settings`)).isActive, false, 'the doctor can still prepare it');
  });
  async function settingsBody() { const { clinicId, name, doctorName, today: _, daysOff, stranded, version, isActive, ready, ...rest } = await L.ok(doctor, `/clinics/${clinic.id}/settings`); return { ...rest, expectedVersion: version }; }

  it('gives the doctor the money and the settings, and the desk neither', async () => {
    refused(await L.api(desk, `/clinics/${clinic.id}/settings`), 403);
    refused(await L.api(desk, `/clinics/${clinic.id}/settings`, 'PUT', await settingsBody()), 403);
    refused(await L.api(desk, `/clinics/${clinic.id}/days/${addDays(today(), 3)}/closure`, 'POST', {}), 403);
    assert.equal('revenuePiasters' in await queue(), false); assert.equal((await queue(doctor)).revenuePiasters, 0);
    assert.equal((await queue()).items.some(row => 'visitsBefore' in row), false);
  });

  it('runs a whole queue: arrive, go in, finish, no-show, back again', async () => {
    const c = await makeClinic('flow'), at = c.desk, one = await add({}, at, c.id), two = await add({ here: true }, at, c.id), three = await add({}, at, c.id);
    assert.deepEqual([one.turnNumber, two.turnNumber, three.turnNumber], [1, 2, 3]);
    assert.deepEqual([(await item(one.id, at, c.id)).source, (await item(two.id, at, c.id)).source, (await item(two.id, at, c.id)).status], ['PHONE', 'WALK_IN', 'ARRIVED']);
    refused(await next(null, one.id, at, c.id), 409); // not here yet
    refused(await L.api(at, `/clinics/${c.id}/queue/next`, 'POST', { currentId: null, nextId: null }), 400);
    assert.equal((await step(one.id, 'arrive', at, c.id)).status, 200);
    assert.equal((await next(null, one.id, at, c.id)).status, 200);
    refused(await next(null, two.id, at, c.id), 409, /queue changed/); // someone is inside
    assert.equal((await step(one.id, 'wait', at, c.id)).status, 200); assert.equal((await item(one.id, at, c.id)).startedAt, null);
    assert.equal((await next(null, one.id, at, c.id)).status, 200);
    assert.equal((await next(one.id, two.id, at, c.id)).status, 200);
    assert.equal((await step(three.id, 'no-show', at, c.id)).status, 200);
    refused(await step(three.id, 'cancel', at, c.id), 409); refused(await step(one.id, 'cancel', at, c.id), 409); refused(await step(one.id, 'delete', at, c.id), 404);
    assert.deepEqual((await queue(at, c.id)).counts, { waiting: 0, coming: 0, done: 1, noShow: 1, cancelled: 0, booked: 2 });
    assert.equal((await step(three.id, 'arrive', at, c.id)).status, 200, 'late, but here');
    assert.equal((await next(two.id, null, at, c.id)).status, 200);
    const seen = await queue(c.doctor, c.id); assert.equal(seen.revenuePiasters, 30000); assert.equal(seen.items[0].visitsBefore, 0);
    refused(await L.api(at, `/clinics/${c.id}/appointments/${three.id}/cancel`, 'POST', { expectedVersion: 0 }), 409, /queue changed/);
    const events = await L.db.clinicAppointmentEvent.findMany({ where: { appointmentId: three.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(events.map(e => [e.action, e.fromStatus, e.toStatus, e.actorId]), [['add', null, 'CONFIRMED', at.id], ['no-show', 'CONFIRMED', 'NO_SHOW', at.id], ['arrive', 'NO_SHOW', 'ARRIVED', at.id]]);
  });

  it('gives each of many people at once a different turn, never past the capacity', async () => {
    const c = await makeClinic('busy', { dailyCapacity: 12 });
    const answers = await Promise.all(Array.from({ length: 18 }, (_, i) => L.api(i % 2 ? c.desk : c.doctor, `/clinics/${c.id}/appointments`, 'POST', adding())));
    const taken = answers.filter(a => a.status === 201).map(a => a.body.turnNumber).sort((a, b) => a - b);
    assert.deepEqual(taken, Array.from({ length: 12 }, (_, i) => i + 1)); for (const a of answers.filter(a => a.status !== 201)) refused(a, 409, /day is full/);
    // A cancelled place is free again, its number is not.
    const first = (await queue(c.desk, c.id)).items[0]; assert.equal((await step(first.id, 'cancel', c.desk, c.id)).status, 200);
    assert.equal((await add({}, c.desk, c.id)).turnNumber, 13);
    refused(await step(first.id, 'restore', c.desk, c.id), 409, /day is full/);
  });

  it('lets one person in when two desks press at the same moment, and one press count once', async () => {
    const c = await makeClinic('race'), rows = []; for (let i = 0; i < 3; i++) rows.push(await add({ here: true }, c.desk, c.id));
    const both = await Promise.all([next(null, rows[0].id, c.desk, c.id), next(null, rows[1].id, c.doctor, c.id)]);
    assert.deepEqual(both.map(a => a.status).sort(), [200, 409]);
    const inside = (await queue(c.desk, c.id)).items.filter(row => row.status === 'IN_PROGRESS'); assert.equal(inside.length, 1);
    await assert.rejects(L.db.clinicAppointment.update({ where: { id: rows[2].id }, data: { status: 'IN_PROGRESS' } }), error => error.code === 'P2002', 'the database itself refuses a second person inside');
    const key = randomUUID(), send = () => L.api(c.desk, `/clinics/${c.id}/queue/next`, 'POST', { currentId: inside[0].id, nextId: rows[2].id }, key);
    const twice = await Promise.all([send(), send()]); assert.deepEqual(twice.map(a => a.status), [200, 200]); assert.deepEqual(twice[0].body, twice[1].body);
    assert.equal((await queue(c.desk, c.id)).counts.done, 1);
  });

  it('knows several patients on one phone, and each only in its own clinic', async () => {
    const family = phone(), father = await add({ phone: family, name: 'Synthetic  father', birthYear: 1990 }), son = await add({ phone: family, name: 'Synthetic son' });
    const look = async (actor, id) => L.ok(actor, `/clinics/${id}/patients/lookup`, 'POST', { phone: family });
    const found = await look(desk, clinic.id);
    assert.deepEqual(found.patients.map(p => [p.name, p.age, p.inQueue, p.followUp.reason]), [['Synthetic father', Number(today().slice(0, 4)) - 1990, true, 'NO_EXAM'], ['Synthetic son', null, true, 'NO_EXAM']]);
    assert.ok(son.turnNumber > father.turnNumber); assert.equal(found.nextTurn, son.turnNumber + 1); assert.ok(Date.parse(found.expectedAt) >= Date.now() - 1000);
    assert.deepEqual((await look(other.desk, other.id)).patients, []);
    refused(await L.api(other.desk, `/clinics/${other.id}/appointments`, 'POST', { phone: family, patientId: found.patients[0].id, visitType: 'EXAM', expectedPricePiasters: 15000, here: false }), 404);
    refused(await L.api(desk, `/clinics/${clinic.id}/appointments`, 'POST', adding({ phone: family, name: 'Synthetic father' })), 409, /already registered/);
    refused(await L.api(desk, `/clinics/${clinic.id}/appointments`, 'POST', { phone: family, patientId: found.patients[0].id, visitType: 'EXAM', expectedPricePiasters: 15000, here: false }), 409, /already in the queue/);
    refused(await L.api(desk, `/clinics/${clinic.id}/appointments`, 'POST', { phone: phone(), patientId: found.patients[0].id, visitType: 'EXAM', expectedPricePiasters: 15000, here: false }), 404);
    const mine = await L.db.clinicPatient.findFirstOrThrow({ where: { id: found.patients[0].id } });
    await assert.rejects(L.db.clinicAppointment.create({ data: { clinicId: other.id, patientId: mine.id, day: date(today()), turnNumber: 900, visitType: 'EXAM', pricePiasters: 1, source: 'PHONE', status: 'CANCELLED' } }), error => error.code === 'P2003', 'the database itself keeps a patient in one clinic');
  });

  it('counts a follow-up for each patient, inside its days and its number', async () => {
    const c = await makeClinic('follow'), number = phone(), make = (name, clinicId = c.id) => L.db.clinicPatient.create({ data: { clinicId, name, phone: number } });
    const recent = await make('Recent'), old = await make('Old'), none = await make('None'); await pastExam(c.id, recent.id, 5, 1); await pastExam(c.id, old.id, 15, 1);
    const people = (await L.ok(c.desk, `/clinics/${c.id}/patients/lookup`, 'POST', { phone: number })).patients;
    assert.deepEqual(people.map(p => p.followUp), [{ allowed: true, until: addDays(today(), 9) }, { allowed: false, reason: 'EXPIRED', until: addDays(today(), -1) }, { allowed: false, reason: 'NO_EXAM', until: null }]);
    const visit = (patientId, visitType, expectedPricePiasters) => L.api(c.desk, `/clinics/${c.id}/appointments`, 'POST', { phone: number, patientId, visitType, expectedPricePiasters, here: false });
    for (const person of [old, none]) refused(await visit(person.id, 'FOLLOW_UP', 7500), 409, /not a follow-up/);
    refused(await visit(recent.id, 'FOLLOW_UP', 15000), 409, /price changed/);
    const first = await visit(recent.id, 'FOLLOW_UP', 7500); assert.equal(first.status, 201);
    assert.equal((await item(first.body.id, c.doctor, c.id)).examDaysAgo, 5); assert.equal((await item(first.body.id, c.doctor, c.id)).visitsBefore, 1);
    // Cancelled, it is free for another; then the first cannot come back beside it.
    await step(first.body.id, 'cancel', c.desk, c.id);
    const second = await visit(recent.id, 'FOLLOW_UP', 7500); assert.equal(second.status, 201);
    refused(await step(first.body.id, 'restore', c.desk, c.id), 409, /already in the queue/);
    await step(second.body.id, 'arrive', c.desk, c.id); await next(null, second.body.id, c.desk, c.id); await next(second.body.id, null, c.desk, c.id);
    refused(await step(first.body.id, 'restore', c.desk, c.id), 409, /not a follow-up/);
    refused(await visit(recent.id, 'FOLLOW_UP', 7500), 409, /not a follow-up/);
    await L.db.clinic.update({ where: { id: c.id }, data: { maxFollowUps: 2 } }); assert.equal((await visit(recent.id, 'FOLLOW_UP', 7500)).status, 201);
  });

  it('follows the way the clinic works', async () => {
    const c = await makeClinic('mode', { queueMode: 'BOOKING' });
    refused(await L.api(c.desk, `/clinics/${c.id}/appointments`, 'POST', adding({ here: true })), 409, /bookings only/);
    await L.db.clinic.update({ where: { id: c.id }, data: { queueMode: 'WALK_IN' } });
    refused(await L.api(c.desk, `/clinics/${c.id}/appointments`, 'POST', adding()), 409, /in the order they come/);
    assert.equal((await add({ here: true }, c.desk, c.id)).turnNumber, 1);
  });

  it('announces a delay and takes it back', async () => {
    const c = await makeClinic('delay'), set = minutes => L.api(c.desk, `/clinics/${c.id}/delay`, 'POST', { minutes });
    for (const minutes of [10, -15, '15', 1.5]) refused(await set(minutes), 400);
    assert.equal((await set(30)).status, 200);
    const { delay } = await queue(c.desk, c.id); assert.equal(delay.minutes, 30); assert.ok(Math.abs(Date.parse(delay.until) - Date.now() - 1_800_000) < 60_000);
    assert.ok(Date.parse((await L.ok(c.desk, `/clinics/${c.id}/patients/lookup`, 'POST', { phone: phone() })).expectedAt) >= Date.parse(delay.until));
    assert.equal((await set(0)).status, 200); assert.equal((await queue(c.desk, c.id)).delay, null);
  });

  it('closes a day: those on their way are cancelled to be called, whoever is here stays, and nobody is moved', async () => {
    const c = await makeClinic('close'), coming = await add({}, c.desk, c.id), here = await add({ here: true }, c.desk, c.id), gone = await add({}, c.desk, c.id); await step(gone.id, 'cancel', c.desk, c.id);
    const path = `/clinics/${c.id}/days/${today()}/closure`;
    assert.deepEqual(await L.ok(c.desk, path, 'POST', { reason: 'Synthetic reason' }), { day: today(), cancelled: 1, told: 0 });
    refused(await L.api(c.desk, path, 'POST', {}), 409, /closed already/);
    const seen = await queue(c.desk, c.id); assert.deepEqual(seen.closed, { reason: 'Synthetic reason' });
    assert.deepEqual(seen.items.map(row => [row.status, row.cancelledByClosure]), [['CANCELLED', true], ['ARRIVED', false], ['CANCELLED', false]]);
    for (const [answer, words] of [[await L.api(c.desk, `/clinics/${c.id}/appointments`, 'POST', adding()), /closed on this day/], [await step(coming.id, 'restore', c.desk, c.id), /closed on this day/], [await L.api(c.desk, `/clinics/${c.id}/delay`, 'POST', { minutes: 15 }), /closed on this day/]]) refused(answer, 409, words);
    assert.equal((await next(null, here.id, c.desk, c.id)).status, 200, 'the queue that started can finish');
    assert.equal((await L.api(c.desk, path, 'DELETE')).status, 200); refused(await L.api(c.desk, path, 'DELETE'), 409, /open already/);
    assert.equal((await item(coming.id, c.desk, c.id)).status, 'CANCELLED', 'opening again brings nobody back by itself');
    assert.equal((await step(coming.id, 'restore', c.desk, c.id)).status, 200); assert.equal((await item(coming.id, c.desk, c.id)).turnNumber, coming.turnNumber);
    // The doctor's days off, and their limits.
    const holiday = addDays(today(), 7), off = (day, method = 'POST') => L.api(c.doctor, `/clinics/${c.id}/days/${day}/closure`, method, method === 'POST' ? { reason: 'Synthetic holiday' } : undefined);
    assert.equal((await off(holiday)).status, 200); assert.deepEqual((await L.ok(c.doctor, `/clinics/${c.id}/settings`)).daysOff, [{ day: holiday, reason: 'Synthetic holiday' }]);
    refused(await off(addDays(today(), -1)), 409); refused(await off(addDays(today(), 400)), 400); refused(await off('2026-02-30'), 400);
    assert.equal((await off(holiday, 'DELETE')).status, 200);
  });

  it('refuses a day without hours', async () => {
    const c = await makeClinic('idle', { hours: { create: [] } });
    refused(await L.api(c.desk, `/clinics/${c.id}/appointments`, 'POST', adding()), 409, /does not work on this day/); refused(await L.api(c.desk, `/clinics/${c.id}/delay`, 'POST', { minutes: 15 }), 409, /does not work on this day/);
    assert.equal((await queue(c.desk, c.id)).opensAt, null);
  });

  it('saves the settings once for each version, and an old booking keeps its price', async () => {
    const booked = await add(), body = await settingsBody(), put = sent => L.api(doctor, `/clinics/${clinic.id}/settings`, 'PUT', sent);
    const bad = [{ examPricePiasters: -1 }, { examPricePiasters: 10_000_001 }, { followUpPricePiasters: 20000 }, { followUpWindowDays: 15 }, { maxFollowUps: 0 }, { maxFollowUps: 4 }, { queueMode: 'ANY' }, { dailyCapacity: 0 }, { dailyCapacity: 201 }, { averageMinutes: 2 }, { autoConfirm: 'yes' }, { hours: [{ weekday: 1, openMinute: 700, closeMinute: 600 }] }, { hours: undefined }, { extra: 1 }];
    for (const change of bad) refused(await put({ ...body, ...change }), 400);
    const changed = { ...body, examPricePiasters: 20000, followUpPricePiasters: 0, followUpWindowDays: 10, maxFollowUps: 2, dailyCapacity: 40, averageMinutes: 15, autoConfirm: false, hours: everyDay.slice(0, 6).map(row => ({ ...row, openMinute: 1020, closeMinute: 1500 })) };
    assert.equal((await put(changed)).status, 200); refused(await put(changed), 409, /settings changed/);
    assert.deepEqual(await settingsBody(), { ...changed, expectedVersion: body.expectedVersion + 1 });
    assert.equal((await item(booked.id)).pricePiasters, 15000);
    const audit = await L.db.auditLog.findFirstOrThrow({ where: { action: 'CLINIC_SETTINGS_SAVED', entityId: clinic.id } });
    assert.deepEqual([audit.actorId, audit.detailJson.before.examPricePiasters, audit.detailJson.after.examPricePiasters], [doctor.id, 15000, 20000]);
  });

  it('keeps names and phones in the patient table alone', async () => {
    const people = await L.db.clinicPatient.findMany({ where: { clinicId: clinic.id } }); assert.ok(people.length > 2);
    const elsewhere = JSON.stringify([await L.db.auditLog.findMany(), await L.db.mutationReceipt.findMany(), await L.db.clinicAppointmentEvent.findMany(), await L.db.clinicAppointment.findMany()]);
    for (const person of people) { assert.equal(elsewhere.includes(person.phone), false); assert.equal(elsewhere.includes(person.name), false); }
  });
});
