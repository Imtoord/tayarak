import assert from 'node:assert/strict';
import { it } from 'node:test';
import { cairoField, cairoIso, cairoText, closureBody, minutesOf, openLine, parseHours, scheduleBody, scheduleForm } from '../src/app/branch-hours.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { open, service } from './screen.mjs';

const refuses = (action, pattern) => assert.throws(action, error => error instanceof ApiError && pattern.test(error.message), String(pattern));

it('reads times, with Arabic digits and the end of the day', () => {
  assert.equal(minutesOf('10:30'), 630); assert.equal(minutesOf('٢٢:٠٠'), 1320); assert.equal(minutesOf('24:00'), 1440); assert.equal(minutesOf('0:05'), 5);
  for (const value of ['', '25:00', '24:01', '10:60', '1030', '10:3', 'abc', null]) refuses(() => minutesOf(value), /الوقت/);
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
