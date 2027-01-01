import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { addDays, clinicDay } from '../dist/domain/clinic.js';
import { hashPassword } from '../dist/identity/password.js';
import { forgetSwitches } from '../dist/management/region-services.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

/** A lab with CLINICS open, and short ways to make clinics, customers and their people. Synthetic people only. */
export async function openClinicLab(env = {}) {
  const set = { CLINICS_ENABLED: 'true', ...env }, saved = Object.fromEntries(Object.keys(set).map(name => [name, process.env[name]]));
  Object.assign(process.env, set);
  const L = await openRecoveryLab({ vendors: 1 });
  let serial = 0;
  const everyDay = [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute: 240, closeMinute: 1680 }));
  const today = () => clinicDay(new Date()), day = ahead => addDays(today(), ahead), phone = () => `+20100${String(2000000 + ++serial)}`;
  const switchRegion = enabled => L.db.regionServiceSwitch.upsert({ where: { regionId_service: { regionId: L.region.id, service: 'CLINICS' } }, create: { regionId: L.region.id, service: 'CLINICS', enabled, reason: 'Synthetic', updatedById: L.admin.id }, update: { enabled } }).then(forgetSwitches);
  await switchRegion(true);
  const makeClinic = async (name, extra = {}) => {
    const row = await L.db.clinic.create({ data: { regionId: L.region.id, name: `Dr ${name}`, doctorName: `Dr ${name}`, specialty: 'GENERAL', phone: phone(), addressText: `Synthetic address ${name}`, readyAt: new Date(), examPricePiasters: 15000, followUpPricePiasters: 7500, hours: { create: everyDay }, ...extra } }), people = {};
    for (const role of ['DOCTOR', 'RECEPTION']) { people[role] = await L.user('MERCHANT', `${name} ${role}`); await L.db.clinicMember.create({ data: { clinicId: row.id, userId: people[role].id, role } }); }
    return { ...row, doctor: people.DOCTOR, desk: people.RECEPTION };
  };
  /** A customer with a real number and password, for the steps that ask for them. */
  const makeCustomer = async name => { const row = await L.user('CUSTOMER', name), password = `synthetic ${randomBytes(12).toString('hex')}`; const number = phone(); await L.db.user.update({ where: { id: row.id }, data: { phone: number, passwordHash: await hashPassword(password) } }); return Object.assign(row, { phone: number, password }); };
  const person = (actor, name, extra = {}) => L.ok(actor, '/people', 'POST', { relation: 'SIBLING', name, birthYear: 1990, sex: 'MALE', ...extra }).then(row => ({ ...row, name }));
  const booking = (clinic, personId, extra = {}) => ({ clinicId: clinic.id, personId, visitType: 'EXAM', day: today(), expectedPricePiasters: 15000, ...extra });
  const book = (actor, clinic, personId, extra) => L.ok(actor, '/doctor-bookings', 'POST', booking(clinic, personId, extra));
  const tryBook = (actor, clinic, personId, extra, key) => L.api(actor, '/doctor-bookings', 'POST', booking(clinic, personId, extra), key);
  const add = (clinic, extra = {}) => L.ok(clinic.desk, `/clinics/${clinic.id}/appointments`, 'POST', { phone: phone(), name: `Synthetic patient ${serial}`, visitType: 'EXAM', expectedPricePiasters: 15000, here: false, ...extra });
  const queue = (clinic, actor = clinic.desk, on) => L.ok(actor, `/clinics/${clinic.id}/queue${on ? `?day=${on}` : ''}`);
  const step = async (clinic, id, action, on) => L.api(clinic.desk, `/clinics/${clinic.id}/appointments/${id}/${action}`, 'POST', { expectedVersion: (await queue(clinic, clinic.desk, on)).items.find(row => row.id === id).version });
  const next = (clinic, currentId, nextId) => L.api(clinic.desk, `/clinics/${clinic.id}/queue/next`, 'POST', { currentId, nextId });
  /** The whole visit of somebody who is booked today: here, inside, done. */
  const visit = async (clinic, id) => { for (const answer of [await step(clinic, id, 'arrive'), await next(clinic, null, id), await next(clinic, id, null)]) assert.equal(answer.status, 200, JSON.stringify(answer.body)); };
  const refused = (answer, status, message) => { assert.equal(answer.status, status, JSON.stringify(answer.body)); if (message) assert.match(answer.body.message, message); };
  const close = async () => { await L.close(); for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value; };
  const url = await L.app.getUrl();
  return { L, url, everyDay, today, day, phone, switchRegion, makeClinic, makeCustomer, person, booking, book, tryBook, add, queue, step, next, visit, refused, close };
}
