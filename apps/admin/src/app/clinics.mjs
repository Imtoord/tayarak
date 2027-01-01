// Clinics as Tayarak's staff see them (docs/production/CLINICS.md): the list, who really uses the queue, and complaints. Pure helpers: no DOM, no network.
import { fill, msg } from '../l10n/text.mjs';
import { visitLabels } from './clinic.mjs';
import { counted, minutesText } from './lengths.mjs';
import { placeFields } from './place.mjs';
import { ApiError, phoneNumber } from './web-session.mjs';

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const word = value => typeof value === 'string' ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const maybe = value => value === null ? null : word(value);
const list = body => body && Array.isArray(body.items) ? body.items : bad();

/** What a doctor treats, in the order the form lists it; the picture and its colour stand beside the name. */
export const specialties = {
  INTERNAL: { label: msg('باطنة'), mark: '🩺', tone: 'info' }, PEDIATRICS: { label: msg('أطفال'), mark: '🧸', tone: 'warning' }, DENTAL: { label: msg('أسنان'), mark: '🦷', tone: 'info' },
  WOMEN: { label: msg('نسا وتوليد'), mark: '🤰', tone: 'danger' }, BONES: { label: msg('عظام'), mark: '🦴', tone: 'neutral' }, SKIN: { label: msg('جلدية'), mark: '🧴', tone: 'warning' },
  EYES: { label: msg('عيون'), mark: '👁️', tone: 'info' }, EAR_NOSE: { label: msg('أنف وأذن'), mark: '👂', tone: 'warning' }, HEART: { label: msg('قلب'), mark: '🫀', tone: 'danger' },
  CHEST: { label: msg('صدر'), mark: '🫁', tone: 'info' }, KIDNEY: { label: msg('مسالك'), mark: '💧', tone: 'info' }, NERVES: { label: msg('مخ وأعصاب'), mark: '🧠', tone: 'danger' },
  MIND: { label: msg('نفسية'), mark: '🌿', tone: 'success' }, SURGERY: { label: msg('جراحة'), mark: '🏥', tone: 'neutral' }, PHYSIO: { label: msg('علاج طبيعي'), mark: '💪', tone: 'success' },
  NUTRITION: { label: msg('تغذية'), mark: '🥗', tone: 'success' }, GENERAL: { label: msg('ممارس عام'), mark: '🩺', tone: 'success' }, OTHER: { label: msg('تخصص تاني'), mark: '🏥', tone: 'neutral' },
};
/** A specialty that this portal does not know yet still shows. */
export const specialtyOf = value => specialties[value] ?? specialties.OTHER;

const states = ['SETUP', 'OFF', 'CLOSED', 'DAY_OFF', 'LATE', 'SOON', 'OPEN', 'DONE'];
export function parseClinics(body) {
  for (const row of list(body)) {
    word(row?.id); word(row.doctorName); word(row.specialty); maybe(row.phone); word(row.addressText); maybe(row.title);
    for (const name of ['version', 'examPricePiasters', 'followUpPricePiasters', 'capacity', 'bookedToday', 'delayMinutes']) count(row[name]);
    if (typeof row.isActive !== 'boolean' || typeof row.ready !== 'boolean' || !states.includes(row.state) || !Array.isArray(row.doctors)) bad();
    for (const doctor of row.doctors) { word(doctor?.id); word(doctor.displayName); word(doctor.phone); if (typeof doctor.activated !== 'boolean') bad(); }
  }
  for (const name of ['clinics', 'active', 'startedToday', 'bookedToday', 'fromAppToday']) count(body.totals?.[name]);
  count(body.openComplaints);
  return body;
}
/** What the clinic is doing now, as one badge; [time] is the opening hour in words. */
export function stateOf(row, time) {
  switch (row.state) {
    case 'SETUP': return { text: 'لسه بتتجهز', tone: 'info' };
    case 'OFF': return { text: 'متوقفة', tone: 'neutral' };
    case 'CLOSED': return { text: 'مقفولة النهارده', tone: 'neutral' };
    case 'DAY_OFF': return { text: 'إجازة النهارده', tone: 'neutral' };
    case 'LATE': return { text: fill('متأخرة {count} د', { count: row.delayMinutes }), tone: 'warning' };
    case 'SOON': return { text: fill('بتفتح {time}', { time }), tone: 'neutral' };
    case 'DONE': return { text: 'خلصت النهارده', tone: 'neutral' };
    default: return { text: 'مفتوحة', tone: 'success' };
  }
}
/** Piasters as people say them: 150, or 12.50. */
export const pounds = piasters => piasters % 100 ? (piasters / 100).toFixed(2) : String(piasters / 100);
/** Any part of the name, however the alef and the end of the word are typed. */
const plain = text => text.toLowerCase().normalize('NFD').replace(/[\u064b-\u065f]/g, '').replace(/\u0649/g, () => String.fromCharCode(0x64a)).replace(/\u0629/g, () => String.fromCharCode(0x647)).replace(/\s+/g, ' ').trim();
export const findClinics = (items, find) => items.filter(row => plain(`${row.doctorName} ${row.addressText}`).includes(plain(find)));

/** The clinic's phone: a mobile, or a land line with its area code (0882345678). */
export function clinicPhone(value) {
  const digits = String(value ?? '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[\s().-]/g, ''), land = /^(?:(?:\+|00)?20|0)([2-9]\d{7,8})$/.exec(digits);
  if (land) return `+20${land[1]}`;
  try { return phoneNumber(digits); } catch { throw new ApiError(400, 'تليفون العيادة مش مظبوط. اكتبه زي 01012345678 أو 0882345678.'); }
}
const typed = value => String(value ?? '').trim();
/** What the form of a clinic sends. A saved place that nobody moved is not sent. */
export function clinicBody(values) {
  if (typed(values.doctorName).length < 2) throw new ApiError(400, 'اكتب اسم الدكتور.');
  if (!Object.hasOwn(specialties, values.specialty)) throw new ApiError(400, 'اختار التخصص.');
  return { doctorName: typed(values.doctorName), specialty: values.specialty, title: typed(values.title) || null, phone: clinicPhone(values.phone), addressText: typed(values.addressText) || (() => { throw new ApiError(400, 'اكتب عنوان العيادة.'); })(), ...placeFields(values.place, 'clinic') };
}
/** The doctor's own sign-in: a new account, or the one the doctor already has in the portal. */
export function doctorBody(values) {
  const known = values.existingAccount === true, email = typed(values.doctorEmail);
  return { doctorPhone: phoneNumber(values.doctorPhone), ...(known ? { existingAccount: true } : email ? { doctorEmail: email } : {}) };
}

export function parseUsage(body) {
  word(body?.month); count(body.quietAfterDays);
  for (const row of list(body)) {
    word(row?.id); word(row.doctorName); maybe(row.phone); maybe(row.lastUsedAt);
    for (const name of ['openedDays', 'workingDays', 'quietDays', 'booked', 'fromApp', 'came', 'noShow']) count(row[name]);
  }
  return body;
}
const share = (part, all) => all > 0 ? Math.round(part * 100 / all) : null;
/** The numbers of one line: the queue ran on fewer than half of the working days, and what share came from the app and turned up. */
export const usageOf = row => ({ low: row.workingDays > 0 && row.openedDays * 2 < row.workingDays, fromApp: share(row.fromApp, row.booked), came: share(row.came, row.came + row.noShow) });
export const quietText = row => fill('{name}: الدور ما اتفتحش من {days}', { name: row.doctorName, days: counted({ one: 'يوم شغل', two: 'يومين شغل', few: '{count} أيام شغل', many: '{count} يوم شغل' }, row.quietDays) });

export const complaintReasons = { LONG_WAIT: msg('استنى كتير'), CLOSED: msg('العيادة كانت مقفولة'), PRICE: msg('اتطلب سعر غير المكتوب'), TREATMENT: msg('المعاملة'), OTHER: msg('حاجة تانية') };
export const complaintViews = [{ value: 'OPEN', label: msg('مفتوحة') }, { value: 'ANSWERED', label: msg('اترد عليها') }];
export function parseComplaints(body) {
  for (const row of list(body)) { word(row?.id); word(row.code); word(row.doctorName); word(row.createdAt); if (!Object.hasOwn(complaintReasons, row.reason)) bad(); }
  return body.items;
}
export function parseComplaint(body) {
  if (!body || !Object.hasOwn(complaintReasons, body.reason) || !Object.hasOwn(visitLabels, body.visitType) || !Array.isArray(body.history)) bad();
  word(body.id); word(body.code); word(body.day); word(body.clinic?.doctorName); maybe(body.clinic.phone); count(body.turnNumber); count(body.pricePiasters); maybe(body.body); maybe(body.answer); word(body.patientName); word(body.patientPhone);
  for (const row of body.history) { word(row?.at); word(row.action); }
  return body;
}
const steps = {
  book: msg('اتحجز من التطبيق'), add: msg('العيادة ضافت المريض'), confirm: msg('العيادة أكدت الحجز'), arrive: msg('الاستقبال سجّل إنه وصل'), start: msg('دخل للدكتور'), finish: msg('الكشف خلص'), wait: msg('رجع يستنى دوره'), 'not-here': msg('الاستقبال رجّعه «لسه ما وصلش»'), visit: msg('العيادة غيّرت نوع الزيارة'), price: msg('العيادة نزّلت السعر أو رجّعته'),
  cancel: msg('العيادة لغت الحجز'), restore: msg('العيادة رجّعت الحجز'), 'no-show': msg('اتسجل إنه ماحضرش'), 'close-day': msg('الحجز اتلغى علشان العيادة قفلت'), 'patient-cancel': msg('المريض لغى الحجز'), 'patient-move': msg('المريض غيّر اليوم'),
  'day-closed': msg('العيادة قفلت اليوم'), 'day-opened': msg('العيادة فتحت اليوم تاني'),
};
/** One step of the visit in words; a step added later shows as a plain change. */
export const stepText = row => row.action === 'delay' ? row.minutes > 0 ? fill('العيادة أعلنت تأخير {time}', { time: minutesText(row.minutes) }) : 'العيادة شالت التأخير' : steps[row.action] ?? 'الحجز اتغيّر';
