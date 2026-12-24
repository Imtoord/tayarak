import assert from 'node:assert/strict';
import { it } from 'node:test';
import { cairoField, cairoIso, cairoText, closureBody, fullTime, minutesOf, openLine, parseHours, scheduleBody, scheduleForm } from '../src/app/branch-hours.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { translate } from '../src/l10n/l10n.mjs';
import { open, service } from './screen.mjs';

const refuses = (action, pattern) => assert.throws(action, error => error instanceof ApiError && pattern.test(error.message), String(pattern));

it('reads times the way people type them, with Arabic or Persian digits and the end of the day', () => {
  const typed = { '10:30': 630, '1030': 630, '930': 570, '0930': 570, '10': 600, '9': 540, '0:05': 5, '0': 0, '24:00': 1440, '2400': 1440, '24': 1440, ' 10:30 ': 630,
    '10.30': 630, '10,30': 630, '10،30': 630, '10٫30': 630, '10-30': 630, '10 30': 630, '٢٢:٠٠': 1320, '٢٢٣٠': 1350, '٢٢٫٣٠': 1350, '۲۲': 1320, '۲۲،۳۰': 1350 };
  for (const [value, minutes] of Object.entries(typed)) assert.equal(minutesOf(value), minutes, `"${value}"`);
  for (const value of ['', '25:00', '25', '2500', '24:01', '2401', '10:60', '960', '10:3', '10:', ':30', '10::30', '10/30', '12345', '10:30 م', 'abc', null]) refuses(() => minutesOf(value), /الوقت/);
});
it('the refusal of a time that cannot be read asks for what the number pad can type, in both languages', () => {
  const said = 'السبت: وقت القفل مش مكتوب صح. اكتبه بالأرقام، زي 10 أو 2230.';
  for (const close of ['', '10:3', '12345', '10:30 م']) assert.throws(() => scheduleBody({ 6: [{ open: '10', close }] }, 0), new ApiError(400, said), `"${close}"`);
  assert.deepEqual(said.match(/\d+/g).map(example => minutesOf(example)), [600, 1350], 'its own examples can be read');
  assert.equal(translate('en', said), 'Saturday: closing time is not written correctly. Write it in digits, like 10 or 2230.');
});
it('shows a time it can read in full, and leaves anything else as it was typed', () => {
  for (const [typed, shown] of [['10', '10:00'], ['930', '09:30'], ['٢٢.٣٠', '22:30'], ['24', '24:00'], ['10:00', '10:00'], ['', ''], ['10:3', '10:3'], ['25', '25'], ['بكرة', 'بكرة']]) assert.equal(fullTime(typed), shown);
});
it('builds the schedule the server takes and refuses a bad one in Arabic', () => {
  const form = scheduleForm([{ weekday: 6, openMinute: 600, closeMinute: 780 }, { weekday: 6, openMinute: 900, closeMinute: 1440 }]);
  assert.deepEqual(form[6], [{ open: '10:00', close: '13:00' }, { open: '15:00', close: '24:00' }]); assert.deepEqual(form[0], []);
  assert.deepEqual(scheduleBody(form, 4), { expectedVersion: 4, intervals: [{ weekday: 6, openMinute: 600, closeMinute: 780 }, { weekday: 6, openMinute: 900, closeMinute: 1440 }] });
  assert.deepEqual(scheduleBody({}, 0), { expectedVersion: 0, intervals: [] });
  assert.deepEqual(scheduleBody({ 1: [{ open: '', close: '' }] }, 0).intervals, [], 'an empty row is no row');
  refuses(() => scheduleBody({ 1: [{ open: '10:00', close: '09:00' }] }, 0), /الاتنين: وقت القفل لازم يكون بعد/);
  refuses(() => scheduleBody({ 1: [{ open: '10:00', close: '10:00' }] }, 0), /بعد وقت الفتح/);
  refuses(() => scheduleBody({ 2: [{ open: '24:00', close: '24:00' }] }, 0), /التلات/);
  refuses(() => scheduleBody({ 3: [{ open: '08:00', close: '12:00' }, { open: '11:00', close: '14:00' }] }, 0), /الأربع: الفترات متداخلة/);
  refuses(() => scheduleBody({ 3: [{ open: '08:00', close: '09:00' }, { open: '10:00', close: '11:00' }, { open: '12:00', close: '13:00' }, { open: '14:00', close: '15:00' }] }, 0), /3 فترات/);
  refuses(() => scheduleBody({ 4: [{ open: '10:00', close: '' }] }, 0), /وقت القفل/);
  assert.equal(scheduleBody({ 3: [{ open: '08:00', close: '10:00' }, { open: '10:00', close: '12:00' }] }, 0).intervals.length, 2, 'touching is fine');
});
it('reads a closure time as Cairo time through the winter and the summer offset', () => {
  assert.equal(cairoIso('2026-01-04T10:00'), '2026-01-04T08:00:00.000Z');
  assert.equal(cairoIso('2026-07-04T10:00'), '2026-07-04T07:00:00.000Z');
  assert.equal(cairoIso('2026-04-24T09:00'), '2026-04-24T06:00:00.000Z', 'the Friday of the spring change');
  assert.equal(cairoIso('2026-10-30T09:00'), '2026-10-30T07:00:00.000Z', 'the day after the autumn change');
  for (const value of ['', '2026-02-30T10:00', '2026-01-04 10:00', '2026-01-04T25:00']) refuses(() => cairoIso(value), /مش مكتوب صح/);
  assert.equal(cairoText('2026-07-04T07:00:00.000Z'), '2026-07-04 10:00'); assert.equal(cairoText('2026-01-04T08:00:00.000Z'), '2026-01-04 10:00');
});
it('checks a closure before sending it', () => {
  const now = new Date('2026-01-04T00:00:00Z');
  assert.deepEqual(closureBody({ startsAt: '2026-01-05T10:00', endsAt: '2026-01-06T10:00', reason: ' عيد ' }, now), { startsAt: '2026-01-05T08:00:00.000Z', endsAt: '2026-01-06T08:00:00.000Z', reason: 'عيد' });
  refuses(() => closureBody({ startsAt: '2026-01-06T10:00', endsAt: '2026-01-05T10:00', reason: 'x' }, now), /بعد البداية/);
  refuses(() => closureBody({ startsAt: '2026-01-02T10:00', endsAt: '2026-01-03T10:00', reason: 'x' }, now), /المستقبل/);
  refuses(() => closureBody({ startsAt: '2026-01-05T10:00', endsAt: '2026-01-06T10:00', reason: ' ' }, now), /سبب/);
  refuses(() => closureBody({ startsAt: '2026-01-05T10:00', endsAt: '2026-01-06T10:00', reason: 'x'.repeat(201) }, now), /200/);
});
it('checks the answer and says when the branch is open', () => {
  const view = { branchId: 'b', version: 1, timeZone: 'Africa/Cairo', intervals: [], closures: [], openNow: true, closedBecause: null, nextOpensAt: null, nextClosesAt: null };
  assert.equal(openLine(parseHours(view)), 'فاتح دلوقتي');
  assert.equal(openLine({ ...view, openNow: false, closedBecause: 'HOURS', nextOpensAt: '2026-01-04T08:00:00.000Z' }), 'مقفول دلوقتي – بيفتح 2026-01-04 10:00');
  assert.match(openLine({ ...view, openNow: false, closedBecause: 'CLOSURE', nextOpensAt: null }), /قفل مؤقت/);
  for (const broken of [null, {}, { ...view, version: 'x' }, { ...view, intervals: [{ weekday: 1 }] }, { ...view, closures: [{ id: 1 }] }]) assert.throws(() => parseHours(broken), ApiError);
});
it('writes an instant into a date field on Cairo\'s clock, and reads it back', () => {
  assert.equal(cairoField(new Date('2026-07-04T07:00:00Z')), '2026-07-04T10:00'); assert.equal(cairoField(new Date('2026-01-04T22:30:00Z')), '2026-01-05T00:30');
  assert.equal(cairoIso(cairoField(new Date('2026-12-23T12:05:00Z'))), '2026-12-23T12:05:00.000Z');
});

const hoursPage = async (change = {}) => {
  const view = { branchId: 'b1', version: 3, timeZone: 'Africa/Cairo', intervals: [{ weekday: 6, openMinute: 600, closeMinute: 1320 }, { weekday: 0, openMinute: 60, closeMinute: 120 }], closures: [], openNow: true, closedBecause: null, nextOpensAt: null, nextClosesAt: null, ...change };
  const session = service((path, { method }) => method !== 'GET' ? {} : path.endsWith('/hours') ? view : [{ id: 'v1', category: 'GROCERY', name: 'Synthetic shop', branches: [{ id: 'b1', regionId: 'r1', label: 'main', readyInSeconds: null, isActive: true }] }], 'MERCHANT');
  return { session, screen: await open('app/merchant/hours.tsx', { session }) };
};
it('one day written once becomes the whole week, and is sent only when it is saved', async () => {
  const { session, screen } = await hoursPage();
  await screen.press('كرّر مواعيد السبت على كل الأيام'); assert.equal(session.sent('', 'PUT').length, 0);
  await screen.press('حفظ المواعيد');
  const [{ path, body }] = session.sent('', 'PUT'); assert.equal(path, 'branches/b1/hours'); assert.equal(body.expectedVersion, 3);
  assert.deepEqual(body.intervals.map(row => row.weekday).sort(), [0, 1, 2, 3, 4, 5, 6]); assert.ok(body.intervals.every(row => row.openMinute === 600 && row.closeMinute === 1320));
  screen.close();
});
it('a day is called shut only beside days with hours: without any the branch is open by its switch', async () => {
  const { screen } = await hoursPage({ intervals: [] }), days = word => screen.words().match(new RegExp(word, 'g'))?.length ?? 0;
  assert.equal(days('من غير مواعيد'), 7); assert.equal(days('مقفول'), 0);
  await screen.press('ضيف فترة الأحد'); assert.equal(days('من غير مواعيد'), 0); assert.equal(days('مقفول'), 6); screen.close();
});
it('a closed first day is not copied over the week by one press', async () => {
  const { screen } = await hoursPage({ intervals: [{ weekday: 0, openMinute: 60, closeMinute: 120 }] });
  assert.equal(screen.button('على كل الأيام'), undefined); screen.close();
});
it('a closure opens from now to the same time tomorrow, and still needs its reason', async () => {
  const { session, screen } = await hoursPage();
  await screen.press('ضيف إجازة أو قفل مؤقت');
  const [from, to] = screen.all().filter(n => n.props.type === 'datetime-local').map(n => n.props.value);
  assert.match(from, /^\d{4}-\d\d-\d\dT\d\d:\d\d$/); assert.ok(Math.abs(new Date(cairoIso(to)) - new Date(cairoIso(from)) - 86_400_000) <= 3_600_000);
  await screen.press('سجّل القفل'); assert.equal(session.sent('closures').length, 0); assert.match(screen.words(), /اكتب سبب القفل/);
  await screen.type('السبب', 'عيد'); await screen.press('سجّل القفل'); assert.equal(session.sent('closures')[0].body.reason, 'عيد');
  await screen.settle(); assert.equal(screen.all().some(n => n.props.type === 'datetime-local'), false, 'the form is put away once it is saved');
  screen.close();
});

// ---- Two branches, over a small service that remembers what it is sent ----------------------------------------------

const words = node => node.children.map(child => typeof child === 'object' ? words(child) : child).join(' ').replace(/\s+/g, ' ').trim();
const above = node => { const boxes = []; for (let at = node; at; at = at.parent) boxes.push(at); return boxes; };
/** A control inside a locked group cannot be used either. */
const usable = node => above(node).every(at => !at.props.disabled);
/** `before` sees the method of each request and may throw; `week` and `holidays` are the two groups of one branch, as a person sees them. */
const twoBranches = async (before = () => {}) => {
  const held = Object.fromEntries(['main', 'second'].map(id => [id, { branchId: id, version: 3, timeZone: 'Africa/Cairo', intervals: [], closures: [], openNow: true, closedBecause: null, nextOpensAt: null, nextClosesAt: null }]));
  const session = service((path, { method, body }) => {
    const [, id, , closure] = path.split('/'), branch = held[id];
    before(method);
    if (!branch) return [{ id: 'v1', category: 'GROCERY', name: 'Synthetic shop', branches: Object.keys(held).map(label => ({ id: label, regionId: 'r1', label, readyInSeconds: null, isActive: true })) }];
    if (method === 'GET') return structuredClone(branch);
    if (method === 'PUT') { if (body.expectedVersion !== branch.version) throw new ApiError(409, 'البيانات اتغيّرت. حدّثها وراجعها قبل المحاولة.'); Object.assign(branch, { version: branch.version + 1, intervals: body.intervals }); }
    if (method === 'POST') branch.closures = [...branch.closures, { id: 'c1', ...body }];
    if (method === 'DELETE') branch.closures = branch.closures.filter(row => row.id !== closure);
    return {};
  }, 'MERCHANT');
  const screen = await open('app/merchant/hours.tsx', { session });
  const group = legend => branch => {
    const box = () => screen.all().find(node => node.type === 'legend' && words(node) === legend && words(node.parent.parent).includes(branch)).parent, inside = () => screen.all().filter(node => above(node).includes(box()));
    const button = label => inside().find(node => node.type === 'button' && [words(node), node.props['aria-label']].includes(label));
    const field = name => inside().find(node => node.type === 'input' && (node.props['aria-label'] === name || node.parent.type === 'label' && words(node.parent) === name));
    return { button, field, words: () => words(box()), alerts: () => inside().filter(node => node.props.role === 'alert').map(words),
      async press(label) { assert.ok(button(label) && usable(button(label)), `${label} can be pressed`); button(label).props.onClick({}); await screen.settle(); },
      async type(name, value) { field(name).props.onChange({ target: { value } }); await screen.settle(); },
      async leave(name) { field(name).props.onBlur?.({ target: field(name).props }); await screen.settle(); } };
  };
  return { session, held, screen, alerts: () => screen.all().filter(node => node.props.role === 'alert').map(words), week: group('المواعيد الأسبوعية'), holidays: group('الإجازات والقفل المؤقت') };
};
const opens = 'السبت فتح 1', closes = 'السبت قفل 1';
const typeSaturday = async (week, from, to) => { await week.press('ضيف فترة السبت'); await week.type(opens, from); await week.type(closes, to); };
const recordClosure = async holidays => { await holidays.press('ضيف إجازة أو قفل مؤقت'); await holidays.type('السبب', 'عيد'); await holidays.press('سجّل القفل'); };

it('hours typed with digits alone are saved, and each shows in full once the person leaves its field', async () => {
  const { session, screen, week } = await twoBranches(), main = week('main');
  await typeSaturday(main, '930', '10:30 م');
  for (const name of [opens, closes]) { assert.equal(main.field(name).props.inputMode, 'numeric'); assert.ok(main.field(name).props.maxLength >= '10:30 م'.length, 'refused as it was typed, not cut to another time'); await main.leave(name); }
  assert.equal(main.field(opens).props.value, '09:30'); assert.equal(main.field(closes).props.value, '10:30 م', 'what cannot be read stays');
  await main.type(closes, '2400'); await main.press('حفظ المواعيد');
  assert.deepEqual(session.sent('', 'PUT').map(call => call.body.intervals), [[{ weekday: 6, openMinute: 570, closeMinute: 1440 }]]);
  assert.match(main.words(), /زي 10 أو 2230/, 'the note names what the keypad can type');
  assert.match(main.words(), /مواعيد الفرع اتحفظت/); await main.type(closes, '23'); assert.doesNotMatch(main.words(), /مواعيد الفرع اتحفظت/, 'not said beside a time that still waits to be saved');
  screen.close();
});
it('a refusal stands once, above the button that was pressed, in its own branch', async () => {
  const { session, screen, alerts, week, holidays } = await twoBranches(), second = week('second'), closures = holidays('second');
  const between = (box, field, button) => { const all = screen.all(), alert = all.findIndex(node => node.props.role === 'alert'); return all.indexOf(box.field(field)) < alert && alert < all.indexOf(box.button(button)); };
  await typeSaturday(second, '10', '99'); await second.press('حفظ المواعيد');
  assert.equal(session.sent('', 'PUT').length, 0); assert.equal(alerts().length, 1); assert.match(second.alerts()[0] ?? '', /^السبت: وقت القفل/); assert.ok(between(second, closes, 'حفظ المواعيد'));
  await closures.press('ضيف إجازة أو قفل مؤقت'); await closures.press('سجّل القفل');
  assert.equal(session.sent('closures').length, 0); assert.equal(alerts().length, 1); assert.match(closures.alerts()[0] ?? '', /اكتب سبب القفل/); assert.ok(between(closures, 'السبب', 'سجّل القفل'));
  await closures.press('إلغاء'); await closures.press('ضيف إجازة أو قفل مؤقت'); assert.equal(alerts().length, 0, 'a form that is opened again starts without the old refusal');
  screen.close();
});
it('the answer of the service stands there too, and after a lost one the step can be confirmed while everything else is locked', async () => {
  let lost = true; const { session, screen, alerts, week } = await twoBranches(method => { if (lost && method !== 'GET') throw new ApiError(0, 'مفيش اتصال بالخدمة.'); }), second = week('second');
  await typeSaturday(second, '10', '22'); await second.press('حفظ المواعيد');
  assert.equal(alerts().length, 1); assert.deepEqual(second.alerts(), ['مفيش اتصال بالخدمة.']);
  for (const control of [second.button('حفظ المواعيد'), second.button('ضيف فترة السبت'), second.field(opens), week('main').button('حفظ المواعيد')]) assert.equal(usable(control), false);
  lost = false; await second.press('تأكيد نفس الخطوة');
  const sent = session.sent('', 'PUT'); assert.equal(sent.length, 2); assert.equal(sent[0].key, sent[1].key);
  assert.match(second.words(), /مواعيد الفرع اتحفظت/); assert.doesNotMatch(week('main').words(), /مواعيد الفرع اتحفظت/); assert.equal(second.field(opens).props.value, '10:00');
  screen.close();
});
it('hours that were typed and not saved stay through a closure, its removal and the save of another branch', async () => {
  const { held, screen, week, holidays } = await twoBranches(), main = week('main'), second = week('second');
  const typed = () => [opens, closes].map(name => main.field(name)?.props.value);
  await typeSaturday(main, '10:00', '22:00');
  await recordClosure(holidays('main')); assert.equal(held.main.closures.length, 1); assert.deepEqual(typed(), ['10:00', '22:00']);
  await holidays('main').press('شيل قفل عيد'); assert.equal(held.main.closures.length, 0); assert.deepEqual(typed(), ['10:00', '22:00']);
  await typeSaturday(second, '9:00', '17:00'); await second.press('ضيف فترة السبت'); await second.press('حفظ المواعيد');
  assert.deepEqual(typed(), ['10:00', '22:00']); assert.equal(second.field(opens).props.value, '09:00'); assert.equal(second.field('السبت فتح 2'), undefined, 'the saved week shows the rows the service keeps');
  await main.press('حفظ المواعيد'); assert.deepEqual(held.main.intervals, [{ weekday: 6, openMinute: 600, closeMinute: 1320 }]);
  screen.close();
});
it('hours changed from somewhere else are not saved over unseen, do not take away what was typed, and the next save goes through', async () => {
  const { session, held, screen, alerts, week, holidays } = await twoBranches(), main = week('main');
  await typeSaturday(main, '10:00', '22:00');
  for (const branch of Object.values(held)) Object.assign(branch, { version: 4, intervals: [{ weekday: 0, openMinute: 60, closeMinute: 120 }] });
  await recordClosure(holidays('main'));
  assert.equal(week('second').field('الأحد فتح 1').props.value, '01:00', 'a week nobody typed in follows the service');
  await main.press('حفظ المواعيد');
  assert.equal(alerts().length, 1); assert.match(main.alerts()[0] ?? '', /مواعيد الفرع ده اتغيّرت من مكان تاني. اللي كتبته لسه هنا/); assert.equal(main.field(opens).props.value, '10:00'); assert.equal(main.field('الأحد فتح 1'), undefined);
  await main.press('حفظ المواعيد');
  assert.deepEqual(session.sent('', 'PUT').map(call => call.body.expectedVersion), [3, 4]); assert.deepEqual(held.main.intervals, [{ weekday: 6, openMinute: 600, closeMinute: 1320 }]); assert.equal(alerts().length, 0);
  screen.close();
});
it('a refused save of a week nobody typed in shows the new hours under the usual words, not under words about typed ones', async () => {
  const { held, screen, alerts, week } = await twoBranches(), main = week('main'), usual = ['البيانات اتغيّرت. حدّثها وراجعها قبل المحاولة.'];
  Object.assign(held.main, { version: 4, intervals: [{ weekday: 0, openMinute: 60, closeMinute: 120 }] });
  await main.press('حفظ المواعيد');
  assert.equal(main.field('الأحد فتح 1').props.value, '01:00'); assert.deepEqual(alerts(), usual); assert.deepEqual(main.alerts(), usual);
  await main.type('الأحد فتح 1', '2'); assert.deepEqual(alerts(), usual, 'what is typed later does not change the answer to that press');
  screen.close();
});
it('a week that was saved can be saved again when the read after it failed', async () => {
  let down = false; const { session, held, screen, week } = await twoBranches(method => { if (method === 'PUT') down = true; else if (down) throw new ApiError(0, 'مفيش اتصال بالخدمة.'); }), main = week('main');
  await typeSaturday(main, '10:00', '22:00'); await main.press('حفظ المواعيد'); assert.deepEqual(main.alerts(), ['مفيش اتصال بالخدمة.']);
  await main.type(closes, '23:00'); await main.press('حفظ المواعيد');
  assert.deepEqual(session.sent('', 'PUT').map(call => call.body.expectedVersion), [3, 4]); assert.equal(held.main.intervals[0].closeMinute, 1380);
  screen.close();
});
