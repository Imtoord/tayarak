// The clinic's screens (docs/production/CLINICS.md): the queue of the day and the doctor's settings. Pure helpers: no DOM, no network.
import { fill, msg } from '../l10n/text.mjs';
import { timeOf, weekdayNames, weekdayOrder } from './branch-hours.mjs';
import { counted } from './lengths.mjs';
import { ApiError } from './web-session.mjs';

const fail = message => { throw new ApiError(400, message); };
const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const word = value => typeof value === 'string' ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const maybe = (value, read) => value === null || value === undefined ? null : read(value);
const digits = value => String(value ?? '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0)).trim();

export const statuses = ['REQUESTED', 'CONFIRMED', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW', 'CANCELLED'];
export const visitLabels = { EXAM: msg('كشف'), FOLLOW_UP: msg('إعادة') };
export const sourceLabels = { APP: msg('من طيارك'), PHONE: msg('تليفون'), WALK_IN: msg('حضر بنفسه') };
export const memberLabels = { DOCTOR: msg('دكتور'), RECEPTION: msg('استقبال') };
export const queueModes = [{ value: 'MIXED', label: msg('حجز وحضور مع بعض') }, { value: 'BOOKING', label: msg('بالحجز بس') }, { value: 'WALK_IN', label: msg('بأسبقية الحضور') }];
export const windows = [7, 10, 14, 30], delays = [15, 30, 60], maxPeriods = 3;

/** What the signed-in account may open: its clinics, and whether it has a shop beside them. */
export function parseMine(body) {
  if (!body || !Array.isArray(body.clinics) || typeof body.hasShop !== 'boolean') bad();
  return { hasShop: body.hasShop, clinics: body.clinics.map(row => ({ id: word(row?.id), name: word(row.name), doctorName: word(row.doctorName), role: Object.hasOwn(memberLabels, row.role) ? row.role : bad() })) };
}
/** For the menu: nobody, the desk, or the doctor of at least one clinic; `only` when there is no shop beside it. */
export const clinicAccess = mine => mine.clinics.length ? { role: mine.clinics.some(row => row.role === 'DOCTOR') ? 'DOCTOR' : 'RECEPTION', only: !mine.hasShop } : null;

export function parseQueue(body) {
  if (!body || !body.clinic || !Object.hasOwn(memberLabels, body.role) || typeof body.takesPatients !== 'boolean' || !Array.isArray(body.items) || !body.counts) bad();
  for (const name of ['waiting', 'coming', 'done', 'noShow', 'cancelled', 'booked']) count(body.counts[name]);
  word(body.day); word(body.clinic.id); word(body.clinic.doctorName); count(body.clinic.capacity);
  if (!queueModes.some(mode => mode.value === body.clinic.queueMode)) bad();
  for (const row of body.items) {
    word(row?.id); word(row.name); word(row.phone); count(row.turnNumber); count(row.version); count(row.pricePiasters);
    if (!statuses.includes(row.status) || !Object.hasOwn(visitLabels, row.visitType) || !Object.hasOwn(sourceLabels, row.source)) bad();
  }
  if (body.role === 'DOCTOR') count(body.revenuePiasters);
  return body;
}
/** Who is inside, who is in the clinic in the order they go in, and who is still on the way. */
export function lineUp(view) {
  const byTurn = (a, b) => a.turnNumber - b.turnNumber, of = (...states) => view.items.filter(row => states.includes(row.status)).sort(byTurn);
  const waiting = of('ARRIVED');
  // «بأسبقية الحضور»: whoever came first, whatever the number says.
  if (view.clinic.queueMode === 'WALK_IN') waiting.sort((a, b) => Date.parse(a.arrivedAt) - Date.parse(b.arrivedAt) || byTurn(a, b));
  return { inside: of('IN_PROGRESS')[0] ?? null, waiting, coming: of('REQUESTED', 'CONFIRMED'), done: of('COMPLETED'), noShow: of('NO_SHOW'), cancelled: of('CANCELLED') };
}
/** What the desk may do beside the row's main button. */
export const rowActions = { REQUESTED: ['arrive', 'cancel'], CONFIRMED: ['no-show', 'cancel'], ARRIVED: ['cancel'], NO_SHOW: [], CANCELLED: [], COMPLETED: [], IN_PROGRESS: [] };
export const mainAction = { REQUESTED: 'confirm', CONFIRMED: 'arrive', NO_SHOW: 'arrive', CANCELLED: 'restore' };
export const actionLabels = { confirm: msg('أكّد'), arrive: msg('وصل'), restore: msg('رجّعه للدور'), 'no-show': msg('ماحضرش'), cancel: msg('إلغاء الحجز') };
export const actionDone = { confirm: msg('الحجز اتأكد.'), arrive: msg('اتسجل إنه وصل.'), restore: msg('رجع للدور بنفس رقمه.'), 'no-show': msg('اتسجل إنه ماحضرش.'), cancel: msg('الحجز اتلغى.'), wait: msg('رجع يستنى دوره.') };
export function stateOf(row) {
  switch (row.status) {
    case 'REQUESTED': return { text: msg('مستني تأكيد'), tone: 'warning' };
    case 'CONFIRMED': return { text: msg('لسه جاي'), tone: 'neutral' };
    case 'ARRIVED': return { text: msg('في العيادة'), tone: 'success' };
    case 'IN_PROGRESS': return { text: msg('عند الدكتور'), tone: 'danger' };
    case 'COMPLETED': return { text: msg('خلص'), tone: 'success' };
    case 'NO_SHOW': return { text: msg('ماحضرش'), tone: 'warning' };
    default: return row.cancelledByClosure ? { text: msg('اتلغى علشان العيادة قفلت'), tone: 'danger' } : { text: msg('اتلغى'), tone: 'neutral' };
  }
}
const examAgo = { one: 'كشف امبارح', two: 'كشف من يومين', few: 'كشف من {count} أيام', many: 'كشف من {count} يوم' };
/** «أقل من سنة», «8 سنين», «36 سنة». */
export const ageText = years => years === 0 ? 'أقل من سنة' : counted({ one: 'سنة واحدة', two: 'سنتين', few: '{count} سنين', many: '{count} سنة' }, years);
/** «7 أيام», «14 يوم». */
export const windowText = days => counted({ one: 'يوم واحد', two: 'يومين', few: '{count} أيام', many: '{count} يوم' }, days);
/** The doctor's line beside a name: how old the examination is, or whether the patient was here before. */
export function historyLine(row) {
  if (row.visitsBefore === undefined) return '';
  if (row.visitType === 'FOLLOW_UP' && row.examDaysAgo !== null) return row.examDaysAgo === 0 ? 'كشف النهارده' : counted(examAgo, row.examDaysAgo);
  return row.visitsBefore === 0 ? 'أول مرة' : fill('زيارات قبل كده: {count}', { count: row.visitsBefore });
}
/** +20 10… and +20 88… as people here read and dial them. */
export const localPhone = phone => phone.replace(/^\+20(?=(?:1\d{9}|[2-9]\d{7,8})$)/, '0');

export function parseLookup(body) {
  if (!body || !Array.isArray(body.patients)) bad();
  count(body.examPricePiasters); count(body.followUpPricePiasters); count(body.nextTurn);
  for (const row of body.patients) if (!row || typeof row.id !== 'string' || typeof row.name !== 'string' || typeof row.inQueue !== 'boolean' || typeof row.followUp?.allowed !== 'boolean') bad();
  return body;
}
/** Why this visit is not a follow-up; the price beside it is the examination's. */
export const followUpReasons = { NO_EXAM: msg('مفيش كشف قبل كده هنا'), EXPIRED: msg('مدة الإعادة خلصت'), USED: msg('الإعادة اتاخدت') };
/** The new appointment as the service takes it. [who] is a patient's id, or 'new' with a typed name and age. */
export function appointmentBody({ phone, found, who, name, age, visitType, here, year }) {
  const known = found.patients.find(row => row.id === who), person = {};
  if (known) person.patientId = known.id;
  else {
    person.name = String(name ?? '').trim(); if (!person.name) fail('اكتب اسم المريض.');
    const years = digits(age);
    if (years) { if (!/^\d{1,3}$/.test(years) || Number(years) > 120) fail('السن مش مكتوب صح.'); person.birthYear = year - Number(years); }
  }
  return { phone, ...person, visitType, here, expectedPricePiasters: visitType === 'EXAM' ? found.examPricePiasters : found.followUpPricePiasters };
}

export function parseSettings(body) {
  if (!body || !Array.isArray(body.hours) || !Array.isArray(body.daysOff) || typeof body.autoConfirm !== 'boolean') bad();
  for (const name of ['version', 'examPricePiasters', 'followUpPricePiasters', 'followUpWindowDays', 'maxFollowUps', 'dailyCapacity', 'averageMinutes']) count(body[name]);
  for (const row of body.hours) if (![row?.weekday, row?.openMinute, row?.closeMinute].every(Number.isSafeInteger)) bad();
  for (const row of body.daysOff) { word(row?.day); maybe(row.reason, word); }
  return body;
}
const pounds = piasters => piasters % 100 ? (piasters / 100).toFixed(2) : String(piasters / 100);
/** What the doctor edits. A closing after midnight is written as its own hour: 01:00, not 25:00. */
export function settingsForm(view) {
  const week = Object.fromEntries(weekdayOrder.map(day => [day, []]));
  for (const row of view.hours) week[row.weekday].push({ open: timeOf(row.openMinute), close: timeOf(row.closeMinute % 1440) });
  return { exam: pounds(view.examPricePiasters), followUp: pounds(view.followUpPricePiasters), window: view.followUpWindowDays, times: view.maxFollowUps, mode: view.queueMode, capacity: String(view.dailyCapacity), minutes: String(view.averageMinutes), autoConfirm: view.autoConfirm, week };
}
function price(value, name) {
  const text = digits(value).replace(/\u066b/g, '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(text)) fail(fill('{name}: اكتب السعر بالجنيه، زي 150.', { name }));
  const piasters = Math.round(Number(text) * 100);
  return piasters <= 10_000_000 ? piasters : fail(fill('{name}: السعر كبير زيادة.', { name }));
}
function whole(value, name, min, max) {
  const text = digits(value), number = Number(text);
  return /^\d{1,4}$/.test(text) && number >= min && number <= max ? number : fail(fill('{name}: اكتب رقم من {min} لـ {max}.', { name, min, max }));
}
const minute = text => { const found = /^(\d{2}):(\d{2})/.exec(String(text ?? '')); return found ? Number(found[1]) * 60 + Number(found[2]) : null; };
/** The period ends after midnight: its closing hour is the opening's or before it. */
export const nextMorning = period => { const open = minute(period.open), close = minute(period.close); return open !== null && close !== null && close <= open; };
/** A day of a clinic runs from 4 in the morning to the next 4. Every refusal names the day. */
export function settingsBody(form, expectedVersion) {
  const examPricePiasters = price(form.exam, 'سعر الكشف'), followUpPricePiasters = price(form.followUp, 'سعر الإعادة'), hours = [];
  if (followUpPricePiasters > examPricePiasters) fail('سعر الإعادة أكبر من سعر الكشف. راجعهم.');
  for (const weekday of weekdayOrder) {
    const day = weekdayNames[weekday], rows = form.week[weekday].map(period => {
      const open = minute(period.open), close = minute(period.close);
      if (open === null || close === null) fail(fill('{day}: اختار وقت البداية ووقت النهاية.', { day }));
      if (open < 240) fail(fill('{day}: البداية لازم تكون من 4 الصبح أو بعدها.', { day }));
      const closeMinute = close <= open ? close + 1440 : close;
      if (closeMinute > 1680) fail(fill('{day}: النهاية آخرها 4 الصبح.', { day }));
      return { weekday, openMinute: open, closeMinute };
    }).sort((a, b) => a.openMinute - b.openMinute);
    for (let i = 1; i < rows.length; i++) if (rows[i].openMinute < rows[i - 1].closeMinute) fail(fill('{day}: الفترات متداخلة.', { day }));
    hours.push(...rows);
  }
  return { expectedVersion, examPricePiasters, followUpPricePiasters, followUpWindowDays: form.window, maxFollowUps: form.times, queueMode: form.mode, dailyCapacity: whole(form.capacity, 'أقصى عدد في اليوم', 1, 200), averageMinutes: whole(form.minutes, 'وقت الكشف الواحد', 3, 120), autoConfirm: form.autoConfirm, hours };
}
/** The hours a day gets when it is switched on: those of the nearest working day before it, or the usual evening. */
export function usualPeriod(week, weekday) {
  const at = weekdayOrder.indexOf(weekday);
  for (let i = 1; i < 7; i++) { const rows = week[weekdayOrder[(at - i + 7) % 7]]; if (rows.length) return rows.map(row => ({ ...row })); }
  return [{ open: '17:00', close: '22:00' }];
}
