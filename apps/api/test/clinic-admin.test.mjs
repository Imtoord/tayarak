import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { openClinicLab } from './clinic-fixture.mjs';

// Clinics as Tayarak's staff see them (docs/production/CLINICS.md): adding, switching, usage, the picture and complaints.
const photo = readFileSync(new URL('../scripts/demo-pictures/box.jpg', import.meta.url));
describe('clinic administration', { concurrency: false }, () => {
  let C, L, made;
  const list = (actor = L.admin) => L.ok(actor, `/admin/regions/${L.region.id}/clinics`), row = async id => (await list()).items.find(item => item.id === id);
  const details = (extra = {}) => ({ doctorName: 'Synthetic new doctor', specialty: 'HEART', title: 'Synthetic consultant', phone: C.phone(), addressText: 'Synthetic street', latitude: 27.01, longitude: 31.01, ...extra });
  const create = (extra, actor = L.admin) => L.api(actor, `/admin/regions/${L.region.id}/clinics`, 'POST', { ...details(), doctorPhone: C.phone(), ...extra });
  const picture = (actor, id, bytes = photo) => fetch(`${C.url}/api/admin/clinics/${id}/image`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(actor)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body: bytes }).then(async r => ({ status: r.status, body: await r.json() }));
  before(async () => { C = await openClinicLab(); ({ L } = C); }, { timeout: 180_000 });
  after(() => C?.close());

  it('is for administrators of the region only', async () => {
    const c = await C.makeClinic('guard'), outside = await L.user('ADMIN', 'outside'), region = `/admin/regions/${L.region.id}`, complaint = `/admin/clinic-complaints/${randomUUID()}`;
    const calls = [[`${region}/clinics`], [`${region}/clinics`, 'POST', { ...details(), doctorPhone: C.phone() }], [`${region}/clinic-usage`], [`${region}/clinic-complaints`], [`/admin/clinics/${c.id}`, 'PATCH', { ...details(), expectedVersion: 0 }], [`/admin/clinics/${c.id}/switch`, 'POST', { isActive: false }], [`/admin/clinics/${c.id}/doctors/${c.doctor.id}/code`, 'POST'], [`/admin/clinics/${c.id}/image`, 'DELETE']];
    for (const [path, method, body] of [...calls, [complaint], [`${complaint}/answer`, 'POST', { answer: 'Synthetic' }]]) { assert.equal((await L.api(null, path, method, body)).status, 401); for (const actor of [outside, L.support, c.doctor, await L.user('CUSTOMER')]) { const { status } = await L.api(actor, path, method, body); assert.ok([403, 404].includes(status), `${actor.role} ${method} ${path} -> ${status}`); } }
    assert.equal((await L.db.clinic.findUniqueOrThrow({ where: { id: c.id } })).isActive, true);
  });

  it('adds a clinic with its doctor\'s account, closed until the doctor is ready and staff switch it on', async () => {
    for (const bad of [{ specialty: 'MAGIC' }, { doctorName: '' }, { latitude: 91 }, { doctorPhone: 'x' }, { doctorEmail: 'not an email' }, { extra: 1 }]) C.refused(await create(bad), 400);
    const key = randomUUID(), body = { ...details(), doctorPhone: C.phone() }, twice = await Promise.all([1, 2].map(() => L.api(L.admin, `/admin/regions/${L.region.id}/clinics`, 'POST', body, key))); assert.deepEqual(twice.map(r => r.status), [201, 201]); assert.equal(twice[0].body.id, twice[1].body.id); made = twice[0].body; assert.equal(made.needsCode, true);
    let seen = await row(made.id); assert.deepEqual([seen.isActive, seen.ready, seen.state, seen.doctors.length, seen.doctors[0].activated, seen.examPricePiasters], [false, false, 'SETUP', 1, false, 0]);
    C.refused(await L.api(L.admin, `/admin/clinics/${made.id}/switch`, 'POST', { isActive: true }), 409, /not set prices/);
    const code = await L.ok(L.admin, `/admin/clinics/${made.id}/doctors/${made.doctorId}/code`, 'POST'); assert.equal(code.emailed, false); assert.ok(code.setupCode); assert.equal(JSON.stringify([await L.db.mutationReceipt.findMany(), await L.db.auditLog.findMany()]).includes(code.setupCode), false);
    const doctor = await L.db.user.findUniqueOrThrow({ where: { id: made.doctorId } }), at = `/clinics/${made.id}`; await L.signIn(doctor); const { settings } = { settings: await L.ok(doctor, `${at}/settings`) }; assert.deepEqual([settings.ready, settings.isActive], [false, false]);
    const { clinicId, name, doctorName, today, daysOff, stranded, version, isActive, ready, ...rest } = settings, save = extra => L.api(doctor, `${at}/settings`, 'PUT', { ...rest, expectedVersion: version, examPricePiasters: 20000, followUpPricePiasters: 0, ...extra });
    C.refused(await save({ hours: [] }), 400, /working hours/); assert.equal((await save({ hours: C.everyDay })).status, 200); assert.equal((await L.api(L.admin, `/admin/clinics/${made.id}/switch`, 'POST', { isActive: true })).status, 200);
    seen = await row(made.id); assert.deepEqual([seen.isActive, seen.ready, seen.state, seen.examPricePiasters, seen.followUpPricePiasters], [true, true, 'OPEN', 20000, 0]);
    const customer = await C.makeCustomer('finds'); assert.ok((await L.ok(customer, `/doctors?regionId=${L.region.id}`)).items.some(item => item.id === made.id));
  });

  it('never joins an account that exists without staff saying so', async () => {
    const known = await C.makeClinic('known'), number = C.phone(); await L.db.user.update({ where: { id: known.doctor.id }, data: { phone: number } });
    C.refused(await create({ doctorPhone: number }), 409, /already has a portal account/); C.refused(await create({ doctorPhone: C.phone(), existingAccount: true }), 409, /No portal account/); C.refused(await create({ doctorPhone: number, existingAccount: true, doctorEmail: 'someone@example.test' }), 400);
    const second = await create({ doctorPhone: number, existingAccount: true, doctorName: 'Synthetic second' }); assert.deepEqual([second.status, second.body.doctorId, second.body.needsCode], [201, known.doctor.id, false]); assert.equal((await L.ok(known.doctor, '/clinics')).clinics.length, 2);
    // A customer or a Rider with that number keeps their own account; the doctor gets another one beside it.
    const customer = await C.makeCustomer('same number'), beside = await create({ doctorPhone: customer.phone }); assert.equal(beside.status, 201); assert.notEqual(beside.body.doctorId, customer.id);
  });

  it('edits one version at a time, and only inside the region', async () => {
    const seen = await row(made.id), edit = (extra, version = seen.version) => L.api(L.admin, `/admin/clinics/${made.id}`, 'PATCH', { ...details({ phone: seen.phone }), latitude: undefined, longitude: undefined, expectedVersion: version, ...extra });
    assert.equal((await edit({ doctorName: 'Synthetic renamed doctor', title: '' })).status, 200); C.refused(await edit({}), 409, /changed/); const after = await row(made.id); assert.deepEqual([after.doctorName, after.title, Number(after.latitude), after.examPricePiasters], ['Synthetic renamed doctor', null, 27.01, 20000]);
    await L.ok(L.admin, `/admin/regions/${L.region.id}/boundary`, 'PUT', { expectedVersion: 0, boundary: { type: 'Polygon', coordinates: [[[30.9, 26.9], [31.1, 26.9], [31.1, 27.1], [30.9, 27.1], [30.9, 26.9]]] }, reason: 'Synthetic boundary' });
    C.refused(await edit({ latitude: 28, longitude: 31 }, after.version), 409, /outside the region/); C.refused(await create({ latitude: 28 }), 409, /outside the region/); assert.equal((await edit({ latitude: 27.02, longitude: 31.02 }, after.version)).status, 200);
  });

  it('shows one cleaned picture, and none after it is removed', async () => {
    assert.equal((await picture(L.support, made.id)).status, 403); assert.equal((await picture(L.admin, made.id, Buffer.from('not a picture'))).status, 400);
    const first = await picture(L.admin, made.id), second = await picture(L.admin, made.id); assert.deepEqual([first.status, second.status], [201, 201]); assert.equal(await L.db.clinicImage.count({ where: { clinicId: made.id, status: 'APPROVED' } }), 1);
    const get = id => fetch(`${C.url}/api/clinic-images/${id}`, { redirect: 'manual' }); assert.equal((await get(first.body.id)).status, 404); const shown = await get(second.body.id); assert.deepEqual([shown.status, shown.headers.get('content-type')], [200, 'image/jpeg']); assert.ok((await row(made.id)).image);
    assert.equal((await L.api(L.admin, `/admin/clinics/${made.id}/image`, 'DELETE')).status, 200); assert.equal((await get(second.body.id)).status, 404); assert.equal((await row(made.id)).image, null); C.refused(await L.api(L.admin, `/admin/clinics/${made.id}/image`, 'DELETE'), 409);
  });

  it('counts who really runs the queue here, and who went quiet', async () => {
    const works = await C.makeClinic('works', { createdAt: new Date(Date.now() - 20 * 86_400_000) }), quiet = await C.makeClinic('quiet', { createdAt: new Date(Date.now() - 20 * 86_400_000) }), me = await C.makeCustomer('usage'), person = await C.person(me, 'Synthetic usage');
    const app = await C.book(me, works, person.id), desk = await C.add(works); await C.visit(works, app.id); await C.step(works, desk.id, 'no-show'); await C.book(me, quiet, person.id);
    const { items, quietAfterDays } = await L.ok(L.admin, `/admin/regions/${L.region.id}/clinic-usage`), one = items.find(item => item.id === works.id), two = items.find(item => item.id === quiet.id);
    assert.deepEqual([one.quietDays, one.openedDays, one.booked, one.fromApp, one.came, one.noShow], [0, 1, 2, 1, 1, 1]); assert.ok(one.lastUsedAt); assert.ok(two.quietDays > quietAfterDays, `${two.quietDays}`); assert.deepEqual([two.openedDays, two.fromApp, two.lastUsedAt], [0, 1, null]);
    const totals = (await list()).totals; assert.ok(totals.startedToday >= 1 && totals.bookedToday >= 3 && totals.fromAppToday >= 2 && totals.active < totals.clinics + 1);
    assert.equal(/Synthetic usage|Synthetic patient/.test(JSON.stringify([items, await list()])), false, 'no patient in any of it');
  });

  it('answers a complaint once, with the patient hidden until a reason is written', async () => {
    const c = await C.makeClinic('complaint'), me = await C.makeCustomer('complains'), person = await C.person(me, 'Synthetic hidden'), { id } = await C.book(me, c, person.id); await L.ok(c.desk, `/clinics/${c.id}/delay`, 'POST', { minutes: 30 }); await C.visit(c, id);
    await L.ok(me, `/doctor-bookings/${id}/complaint`, 'POST', { reason: 'LONG_WAIT', body: 'Synthetic words' });
    const inbox = async () => (await L.ok(L.admin, '/admin/inbox')).items.find(item => item.key === 'clinicComplaints'); assert.deepEqual([(await inbox()).count, (await inbox()).href], [1, '/clinics/complaints']); assert.equal((await list()).openComplaints, 1);
    const all = view => L.ok(L.admin, `/admin/regions/${L.region.id}/clinic-complaints${view ? `?view=${view}` : ''}`), [open] = (await all()).items, at = `/admin/clinic-complaints/${open.id}`, seen = await L.ok(L.admin, at);
    assert.deepEqual(seen.history.map(step => step.action), ['book', 'delay', 'arrive', 'start', 'finish']); assert.equal(seen.history[1].minutes, 30); assert.deepEqual([seen.body, seen.code], ['Synthetic words', open.code]); assert.equal(/Synthetic hidden/.test(JSON.stringify([open, seen])) || JSON.stringify(seen).includes(me.phone), false);
    C.refused(await L.api(L.admin, `${at}/reveal`, 'POST', { reason: '  a ' }), 400); assert.deepEqual(await L.ok(L.admin, `${at}/reveal`, 'POST', { reason: 'Synthetic reason' }), { patientName: 'Synthetic hidden', patientPhone: me.phone });
    const audit = await L.db.auditLog.findFirstOrThrow({ where: { action: 'CLINIC_PATIENT_REVEALED' } }); assert.deepEqual([audit.actorId, audit.detailJson.reason, audit.detailJson.complaintId], [L.admin.id, 'Synthetic reason', open.id]);
    assert.equal((await L.api(L.admin, `${at}/answer`, 'POST', { answer: 'Synthetic answer' })).status, 200); C.refused(await L.api(L.admin, `${at}/answer`, 'POST', { answer: 'Another' }), 409, /answered already/); assert.equal((await all()).items.length, 0); assert.equal((await all('ANSWERED')).items.length, 1); assert.equal(await inbox(), undefined);
  });
});
