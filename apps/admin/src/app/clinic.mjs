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
/** The visit as people call it: an urgent one is an examination that goes in first. */
export const visitText = row => row.urgent ? msg('كشف مستعجل') : visitLabels[row.visitType];
export const sourceLabels = { APP: msg('من طيارك'), PHONE: msg('تليفون'), WALK_IN: msg('حضر بنفسه') };
export const memberLabels = { DOCTOR: msg('دكتور'), RECEPTION: msg('استقبال') };
export const queueModes = [{ value: 'MIXED', label: msg('حجز وحضور مع بعض') }, { value: 'BOOKING', label: msg('بالحجز بس') }, { value: 'WALK_IN', label: msg('بأسبقية الحضور') }];
export const windows = [7, 10, 14, 30], delays = [15, 30, 60], maxPeriods = 3;

/** What the signed-in account may open: its clinics, and whether it has a shop beside them. */
export function parseMine(body) {
  if (!body || !Array.isArray(body.clinics) || typeof body.hasShop !== 'boolean') bad();
  return { hasShop: body.hasShop, clinics: body.clinics.map(row => ({ id: word(row?.id), name: word(row.name), doctorName: word(row.doctorName), address: maybe(row.addressText, word) ?? '', role: Object.hasOwn(memberLabels, row.role) ? row.role : bad() })) };
}
/** For the menu: nobody, the desk, or the doctor of at least one clinic; `only` when there is no shop beside it. */
export const clinicAccess = mine => mine.clinics.length ? { role: mine.clinics.some(row => row.role === 'DOCTOR') ? 'DOCTOR' : 'RECEPTION', only: !mine.hasShop } : null;

export function parseQueue(body) {
  if (!body || !body.clinic || !Object.hasOwn(memberLabels, body.role) || typeof body.takesPatients !== 'boolean' || typeof body.isActive !== 'boolean' || !Array.isArray(body.items) || !body.counts) bad();
  for (const name of ['waiting', 'coming', 'done', 'noShow', 'cancelled', 'booked']) count(body.counts[name]);
  word(body.day); word(body.today); word(body.clinic.id); word(body.clinic.doctorName); count(body.clinic.capacity); count(body.clinic.examPricePiasters); count(body.clinic.followUpPricePiasters); maybe(body.clinic.urgentPricePiasters, count);
  if (!queueModes.some(mode => mode.value === body.clinic.queueMode)) bad();
  for (const row of body.items) {
    word(row?.id); word(row.name); word(row.phone); count(row.turnNumber); count(row.version); count(row.pricePiasters); maybe(row.fullPricePiasters, count);
    if (!statuses.includes(row.status) || !Object.hasOwn(visitLabels, row.visitType) || !Object.hasOwn(sourceLabels, row.source)) bad();
  }
  if (body.role === 'DOCTOR') count(body.revenuePiasters);
  maybe(body.unfinished, old => { word(old.day); if (!Array.isArray(old.items)) bad(); for (const row of old.items) { word(row?.id); word(row.name); count(row.turnNumber); count(row.pricePiasters); if (!statuses.includes(row.status) || !Object.hasOwn(visitLabels, row.visitType)) bad(); } });
  return body;
}
/** Who is inside, who is in the clinic in the order they go in, and who is still on the way. */
export function lineUp(view) {
  const byTurn = (a, b) => Number(!!b.urgent) - Number(!!a.urgent) || a.turnNumber - b.turnNumber, of = (...states) => view.items.filter(row => states.includes(row.status)).sort(byTurn);
  const waiting = of('ARRIVED');
  // «بأسبقية الحضور»: whoever came first, whatever the number says.
  if (view.clinic.queueMode === 'WALK_IN') waiting.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent) || Date.parse(a.arrivedAt) - Date.parse(b.arrivedAt) || byTurn(a, b));
  return { inside: of('IN_PROGRESS')[0] ?? null, waiting, coming: of('REQUESTED', 'CONFIRMED'), done: of('COMPLETED'), noShow: of('NO_SHOW'), cancelled: of('CANCELLED') };
}
/** Of those still on the way, how many Tayarak tells by itself (they booked in the app) and how many the desk has to call. */
export const toTell = coming => { const told = coming.filter(row => row.source === 'APP').length; return { told, call: coming.length - told }; };
/** The patient's own cancelling and moving are theirs: the desk does not bring those back. */
export const canRestore = row => row.status === 'CANCELLED' && !row.cancelledByPatient && !row.moved;
/** What the desk may do beside the row's main button. */
export const rowActions = { REQUESTED: ['arrive', 'cancel'], CONFIRMED: ['no-show', 'cancel'], ARRIVED: ['not-here', 'cancel'], NO_SHOW: [], CANCELLED: [], COMPLETED: [], IN_PROGRESS: [] };
export const mainAction = { REQUESTED: 'confirm', CONFIRMED: 'arrive', NO_SHOW: 'arrive', CANCELLED: 'restore' };
export const actionLabels = { confirm: msg('أكّد'), arrive: msg('وصل'), restore: msg('رجّعه للدور'), 'no-show': msg('ماحضرش'), 'not-here': msg('لسه ما وصلش'), cancel: msg('إلغاء الحجز') };
export const actionDone = { confirm: msg('الحجز اتأكد.'), arrive: msg('اتسجل إنه وصل.'), restore: msg('رجع للدور بنفس رقمه.'), 'no-show': msg('اتسجل إنه ماحضرش.'), cancel: msg('الحجز اتلغى.'), wait: msg('رجع يستنى دوره.'), 'not-here': msg('اتسجل إنه لسه ما وصلش.') };
const unfinished = ['REQUESTED', 'CONFIRMED', 'ARRIVED', 'IN_PROGRESS'];
/** The other kinds of this visit and what each costs now, while the visit is not over; the service decides whether a follow-up is allowed. */
export function otherVisits(row, clinic) {
  if (!unfinished.includes(row.status)) return [];
  const exam = { visitType: 'EXAM', urgent: false, label: row.urgent ? msg('خليها كشف عادي') : msg('خليها كشف'), pricePiasters: clinic.examPricePiasters }, again = { visitType: 'FOLLOW_UP', urgent: false, label: msg('خليها إعادة'), pricePiasters: clinic.followUpPricePiasters };
  const urgent = clinic.urgentPricePiasters === null || row.status === 'IN_PROGRESS' ? [] : [{ visitType: 'EXAM', urgent: true, label: msg('خليها مستعجل'), pricePiasters: clinic.urgentPricePiasters }];
  return row.urgent ? [exam] : row.visitType === 'EXAM' ? [again, ...urgent] : [exam];
}
export const fullPrice = row => row.fullPricePiasters ?? row.pricePiasters;
/** The price of one patient may go down, or back to the full one, until the end of the day. */
export const canLower = row => (unfinished.includes(row.status) || row.status === 'COMPLETED') && fullPrice(row) > 0;
/** What the desk typed for one patient, no more than the visit costs. */
export function loweredPrice(typed, row) {
  const piasters = price(typed, 'السعر');
  return piasters <= fullPrice(row) ? piasters : fail('السعر ده أعلى من سعر الزيارة. تقدر تنزّله بس.');
}
/** A day that ended with people still in its queue: whoever had arrived was most likely seen. */
export const likelySeen = items => items.filter(row => ['ARRIVED', 'IN_PROGRESS'].includes(row.status)).map(row => row.id);
/** The day has as many as the doctor chose. */
export const isFull = view => view.counts.booked >= view.clinic.capacity;
export function stateOf(row) {
  switch (row.status) {
    case 'REQUESTED': return { text: msg('مستني تأكيد'), tone: 'warning' };
    case 'CONFIRMED': return { text: msg('لسه جاي'), tone: 'neutral' };
    case 'ARRIVED': return { text: msg('في العيادة'), tone: 'success' };
    case 'IN_PROGRESS': return { text: msg('عند الدكتور'), tone: 'danger' };
    case 'COMPLETED': return { text: msg('خلص'), tone: 'success' };
    case 'NO_SHOW': return { text: msg('ماحضرش'), tone: 'warning' };
    default: if (row.moved) return { text: msg('أجّل ليوم تاني'), tone: 'neutral' };
      if (row.cancelledByPatient) return { text: msg('المريض لغى'), tone: 'neutral' };
      return row.cancelledByClosure ? { text: msg('اتلغى علشان العيادة قفلت'), tone: 'danger' } : { text: msg('اتلغى'), tone: 'neutral' };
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
  count(body.examPricePiasters); count(body.followUpPricePiasters); maybe(body.urgentPricePiasters, count); count(body.nextTurn);
  for (const row of body.patients) if (!row || typeof row.id !== 'string' || typeof row.name !== 'string' || typeof row.inQueue !== 'boolean' || typeof row.followUp?.allowed !== 'boolean') bad();
  return body;
}
/** Why this visit is not a follow-up; the price beside it is the examination's. */
export const followUpReasons = { NO_EXAM: msg('مفيش كشف قبل كده هنا'), EXPIRED: msg('مدة الإعادة خلصت'), USED: msg('الإعادة اتاخدت') };
/** The new appointment as the service takes it. [who] is a patient's id, or 'new' with a typed name and age; [phone] is null for somebody without one; [over]: one more than the day holds. */
export function appointmentBody({ phone, found, who, name, age, sex, visitType, here, year, day, over }) {
  const known = found.patients.find(row => row.id === who), person = {};
  if (known) person.patientId = known.id;
  else {
    person.name = String(name ?? '').trim(); if (!person.name) fail('اكتب اسم المريض.');
    const years = digits(age);
    if (years) { if (!/^\d{1,3}$/.test(years) || Number(years) > 120) fail('السن مش مكتوب صح.'); person.birthYear = year - Number(years); }
    if (sex) person.sex = sex;
  }
  const urgent = visitType === 'URGENT', kind = urgent ? { visitType: 'EXAM', urgent } : { visitType };
  return { phone, ...person, ...kind, here, ...(day ? { day } : {}), ...(over ? { over } : {}), expectedPricePiasters: urgent ? found.urgentPricePiasters : visitType === 'EXAM' ? found.examPricePiasters : found.followUpPricePiasters };
}

export function parseSettings(body) {
  if (!body || !Array.isArray(body.hours) || !Array.isArray(body.daysOff) || typeof body.autoConfirm !== 'boolean' || typeof body.isActive !== 'boolean' || typeof body.ready !== 'boolean') bad();
  for (const name of ['version', 'examPricePiasters', 'followUpPricePiasters', 'followUpWindowDays', 'maxFollowUps', 'dailyCapacity', 'averageMinutes']) count(body[name]);
  maybe(body.urgentPricePiasters, count);
  for (const row of body.hours) if (![row?.weekday, row?.openMinute, row?.closeMinute].every(Number.isSafeInteger)) bad();
  for (const row of body.daysOff) { word(row?.day); maybe(row.reason, word); }
  if (!Array.isArray(body.stranded)) bad(); for (const row of body.stranded) { word(row?.day); count(row.count); }
  return body;
}
const pounds = piasters => piasters % 100 ? (piasters / 100).toFixed(2) : String(piasters / 100);
/** What the doctor edits. A closing after midnight is written as its own hour: 01:00, not 25:00. */
export function settingsForm(view) {
  const week = Object.fromEntries(weekdayOrder.map(day => [day, []]));
  for (const row of view.hours) week[row.weekday].push({ open: timeOf(row.openMinute), close: timeOf(row.closeMinute % 1440) });
  return { exam: pounds(view.examPricePiasters), followUp: pounds(view.followUpPricePiasters), urgent: view.urgentPricePiasters === null ? '' : pounds(view.urgentPricePiasters), window: view.followUpWindowDays, times: view.maxFollowUps, mode: view.queueMode, capacity: String(view.dailyCapacity), minutes: String(view.averageMinutes), autoConfirm: view.autoConfirm, week };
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
  const examPricePiasters = price(form.exam, 'سعر الكشف'), followUpPricePiasters = price(form.followUp, 'سعر الإعادة'), urgentPricePiasters = digits(form.urgent) ? price(form.urgent, 'سعر المستعجل') : null, hours = [];
  if (followUpPricePiasters > examPricePiasters) fail('سعر الإعادة أكبر من سعر الكشف. راجعهم.');
  if (urgentPricePiasters !== null && urgentPricePiasters < examPricePiasters) fail('سعر المستعجل أقل من سعر الكشف. راجعهم.');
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
  return { expectedVersion, examPricePiasters, followUpPricePiasters, urgentPricePiasters, followUpWindowDays: form.window, maxFollowUps: form.times, queueMode: form.mode, dailyCapacity: whole(form.capacity, 'أقصى عدد في اليوم', 1, 200), averageMinutes: whole(form.minutes, 'وقت الكشف الواحد', 3, 120), autoConfirm: form.autoConfirm, hours };
}
/** The hours a day gets when it is switched on: those of the nearest working day before it, or the usual evening. */
export function usualPeriod(week, weekday) {
  const at = weekdayOrder.indexOf(weekday);
  for (let i = 1; i < 7; i++) { const rows = week[weekdayOrder[(at - i + 7) % 7]]; if (rows.length) return rows.map(row => ({ ...row })); }
  return [{ open: '17:00', close: '22:00' }];
}

/** The days to come: how full each is, and whether it takes a booking. */
export function parseDays(body) {
  if (!body || !Array.isArray(body.days) || !queueModes.some(mode => mode.value === body.queueMode)) bad();
  word(body.today); count(body.capacity);
  for (const row of body.days) { word(row?.day); count(row.booked); count(row.requested); maybe(row.opensAt, word); maybe(row.closesAt, word); if (row.closed) maybe(row.closed.reason, word); }
  return body;
}
export function dayState(row, capacity) {
  if (row.closed) return { text: msg('مقفولة'), tone: 'danger' };
  if (!row.opensAt) return { text: msg('مش يوم شغل'), tone: 'neutral' };
  if (row.requested) return { text: fill('مستنيين تأكيد: {count}', { count: row.requested }), tone: 'warning' };
  return row.booked >= capacity ? { text: msg('العدد كمل'), tone: 'warning' } : { text: msg('فيه أماكن'), tone: 'success' };
}
/** Open round the clock: «4:00 ص – 4:00 ص» says nothing. */
export const roundTheClock = row => !!row.opensAt && !!row.closesAt && Date.parse(row.closesAt) - Date.parse(row.opensAt) >= 86_400_000 - 60_000;
export const takesBooking = (row, view) => view.queueMode !== 'WALK_IN' && !row.closed && !!row.opensAt && row.booked < view.capacity;

export const sexLabels = { MALE: msg('ذكر'), FEMALE: msg('أنثى') };
const followUp = value => typeof value?.allowed === 'boolean' && (!value.allowed || typeof value.until === 'string') ? value : bad();
export function parsePatients(body) {
  if (!body || !Array.isArray(body.items)) bad();
  for (const row of body.items) { word(row?.id); word(row.name); word(row.phone); count(row.visits); maybe(row.age, count); maybe(row.lastVisit, word); followUp(row.followUp); }
  return { items: body.items, nextPage: maybe(body.nextPage, count) };
}
export function parsePatient(body) {
  if (!body || !Array.isArray(body.visits)) bad();
  word(body.id); word(body.name); word(body.phone); maybe(body.ownPhone, word); maybe(body.age, count); followUp(body.followUp);
  if (body.sex && !Object.hasOwn(sexLabels, body.sex)) bad();
  for (const row of body.visits) { word(row?.id); word(row.day); count(row.pricePiasters); if (!statuses.includes(row.status) || !Object.hasOwn(visitLabels, row.visitType)) bad(); }
  return body;
}

export const ranges = ['TODAY', 'WEEK', 'MONTH', 'LAST_MONTH'];
const numbers = ['revenuePiasters', 'loweredPiasters', 'exams', 'urgent', 'followUps', 'noShow', 'booked', 'fromApp'];
export function parseReport(body) {
  if (!body || !ranges.includes(body.range) || !Array.isArray(body.days) || !body.total) bad();
  for (const row of [body.total, ...body.days]) for (const name of numbers) count(row?.[name]);
  for (const row of body.days) word(row.day);
  word(body.months?.current); word(body.months.last);
  return body;
}
const share = (part, whole) => whole ? Math.round(part * 100 / whole) : null;
/** Who came is counted out of those whose turn has passed: whoever is still on the way has not missed it. */
export function reportFigures(total) {
  const came = total.exams + total.followUps;
  return { came, average: came ? Math.round(total.revenuePiasters / came) : 0, cameShare: share(came, came + total.noShow), appShare: share(total.fromApp, total.booked) };
}

export function parseStaff(body) {
  if (!body || !Array.isArray(body.items)) bad();
  for (const row of body.items) { word(row?.id); word(row.displayName); word(row.phone); maybe(row.lastSeenAt, word); if (typeof row.isActive !== 'boolean' || typeof row.activated !== 'boolean') bad(); }
  return body.items;
}
export function staffBody({ name, phone, email }) {
  const displayName = String(name ?? '').trim(), mail = String(email ?? '').trim();
  if (!displayName) fail('اكتب اسم الموظف.');
  if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) fail('الإيميل مش مكتوب صح.');
  return { displayName, phone, ...(mail ? { email: mail } : {}) };
}
/** The moment as somebody would say it: today by its hour, any other day by its date. [day] is the clinic's today. */
export const sameDay = (at, day) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(at)) === day;
