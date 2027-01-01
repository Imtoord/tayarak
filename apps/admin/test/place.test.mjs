import assert from 'node:assert/strict';
import test from 'node:test';
import { distanceWords, fromReading, nudge, pastedPlace, placeFields, placeValue, readingProblem } from '../src/app/place.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { later, open, service } from './screen.mjs';

const refuses = (text, words) => assert.throws(() => pastedPlace(text), error => error instanceof ApiError && words.test(error.message), text);

test('a place copied from Google Maps is read from the numbers or the link, with Arabic digits too', () => {
  const same = { lat: 27.5561, lng: 30.8075 };
  for (const text of ['27.5561, 30.8075', '27.5561,30.8075', '  (27.5561, 30.8075) ', '27.5561 30.8075', '٢٧٫٥٥٦١، ٣٠٫٨٠٧٥', '۲۷٫۵۵۶۱, ۳۰٫۸۰۷۵', '\u200e27.5561, 30.8075\u200e', 'geo:27.5561,30.8075?z=17',
    'https://www.google.com/maps?q=27.5561,30.8075', 'https://maps.google.com/?q=loc:27.5561,30.8075&z=17', 'https://www.google.com/maps/search/?api=1&query=27.5561%2C30.8075', 'https://www.google.com/maps/dir/?api=1&destination=27.5561,30.8075',
    'https://www.google.com/maps/@27.5561,30.8075,17z', 'https://www.google.com/maps/place/27.5561,30.8075/@27.55,30.80,17z', 'https://www.google.com/maps/search/27.5561,+30.8075']) assert.deepEqual(pastedPlace(text), same, text);
  // The shop's own pin wins over the middle of the screen.
  assert.deepEqual(pastedPlace('https://www.google.com/maps/place/%D9%85%D8%AD%D9%84/@27.5501,30.8001,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d27.5561!4d30.8075!16s'), same);
  assert.deepEqual(pastedPlace('27°33\'22.0"N 30°48\'27.0"E'), { lat: 27.556111, lng: 30.8075 });
  assert.deepEqual(pastedPlace('https://www.google.com/maps/place/27%C2%B033\'22.0%22N+30%C2%B048\'27.0%22E/@27.5,30.8,17z'), { lat: 27.556111, lng: 30.8075 });
  assert.deepEqual(pastedPlace('-1.2921, 36.8219'), { lat: -1.2921, lng: 36.8219 });
});
test('a text that holds no place says what to copy instead', () => {
  refuses('', /الصق المكان الأول/); refuses('https://maps.app.goo.gl/AbC123xyz', /اللينك القصير/); refuses('https://goo.gl/maps/AbC123', /اللينك القصير/);
  refuses('https://www.google.com/maps/place/Dairut', /مفيهوش مكان/); refuses('https://example.com/page', /مفيهوش مكان/);
  for (const text of ['ديروط', '27', '27, 30', '95.1, 30.2', '27.5, 190.5', '27.5, 30.8, 12', '1e5.1, 2.2']) refuses(text, /مش فاهمين المكان/);
});
test('a reading is rounded and only an exact one is sure', () => {
  assert.deepEqual(fromReading({ latitude: 27.55611234, longitude: 30.80751234, accuracy: 11.2 }), { lat: 27.556112, lng: 30.807512, metres: 12, sure: true });
  assert.equal(fromReading({ latitude: 27, longitude: 30, accuracy: 100 }).sure, true); assert.equal(fromReading({ latitude: 27, longitude: 30, accuracy: 101 }).sure, false);
  assert.deepEqual(fromReading({ latitude: 27, longitude: 30, accuracy: Number.NaN }), { lat: 27, lng: 30, metres: null, sure: false });
  assert.throws(() => fromReading({ latitude: 200, longitude: 30, accuracy: 5 }), ApiError);
  assert.equal(distanceWords(12), '12 متر'); assert.equal(distanceWords(2345), '2.3 كيلو');
  assert.match(readingProblem(1), /اسمح/); assert.match(readingProblem(2), /إشارة/); assert.match(readingProblem(3), /اتأخر/);
});
test('the arrow keys move the pin five metres, fifty with Shift', () => {
  const at = { lat: 27.5, lng: 30.8 }, metres = (a, b) => Math.hypot((a.lat - b.lat) * 111_320, (a.lng - b.lng) * 111_320 * Math.cos(27.5 * Math.PI / 180));
  for (const [key, axis, sign] of [['ArrowUp', 'lat', 1], ['ArrowDown', 'lat', -1], ['ArrowRight', 'lng', 1], ['ArrowLeft', 'lng', -1]]) {
    const one = nudge(at, key), far = nudge(at, key, true);
    assert.equal(Math.sign(one[axis] - at[axis]), sign, key); assert.ok(Math.abs(metres(one, at) - 5) < .2, key); assert.ok(Math.abs(metres(far, at) - 50) < .2, key);
  }
  assert.equal(nudge(at, 'Enter'), null); assert.equal(nudge({ lat: 90, lng: 0 }, 'ArrowUp'), null);
});
test('the form sends a place only when it is there, looked at and inside the region', () => {
  const place = { lat: 27.5, lng: 30.8 }, value = change => placeValue({ place, sure: true, inside: null, saved: false, ...change });
  assert.deepEqual(placeFields(value({})), { latitude: 27.5, longitude: 30.8 }); assert.deepEqual(placeFields(value({ inside: true })), { latitude: 27.5, longitude: 30.8 });
  assert.equal(placeFields(value({ place: null, saved: true })), null, 'a saved place stays');
  for (const [change, words] of [[{ place: null }, /حدد مكان/], [{ sure: false }, /العلامة صح/], [{ inside: false }, /بره حدود/], [{ inside: false, sure: false }, /بره حدود/]]) assert.throws(() => placeFields(value(change)), error => error instanceof ApiError && words.test(error.message));
  for (const bad of [undefined, null, '', 'x', '1', '91,1', 'constructor']) assert.throws(() => placeFields(bad), ApiError, String(bad));
});

// next/dynamic as it is, in case the picker loads its map with it: the first answer is kept for ever, and a failure is
// thrown at every drawing.
const dynamic = load => { let first, part, failed; return props => { first ??= load().then(got => { part = got.default; }, error => { failed = error; }); if (failed) throw failed; return part ? part(props) : null; }; };
/** The code of the street map, which comes only while `there` is true. */
const streets = () => { const code = { there: false, asked: 0, get default() { code.asked++; if (!code.there) throw new Error('The code of the map did not come'); return props => { code.props = props; return { type: 'div', props: { className: 'map place-map', children: 'خريطة الشوارع' } }; }; } }; return code; };
// The picker itself: without a map, as a shop with no streets sees it, or with the street map on and `map` as its code.
const picker = async ({ geo, secure = true, role = 'ADMIN', inside = true, saved, map, near, outline = { regionId: 'r1', version: 0, boundary: null, history: [] } } = {}) => {
  const asked = [], old = { window: globalThis.window, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'), provider: process.env.NEXT_PUBLIC_MAP_PROVIDER };
  if (map) process.env.NEXT_PUBLIC_MAP_PROVIDER = 'protomaps';
  globalThis.window = { isSecureContext: secure, location: { origin: 'https://portal.test' } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: geo ? { geolocation: { getCurrentPosition: geo } } : {} });
  const session = service(path => { asked.push(path); return path.startsWith('admin/') ? outline : { inside }; }, role);
  const screen = await open('app/place-picker.tsx', { session, props: { regionId: 'r1', saved, near }, stubs: { 'next/dynamic': { default: dynamic }, ...(map && { 'place-map': map }) } });
  const value = () => screen.all().find(n => n.type === 'input' && n.props.type === 'hidden').props.value;
  const wait = async () => { await new Promise(done => setTimeout(done, 300)); await screen.settle(); };
  return { screen, asked, value, wait, close: () => { screen.close(); globalThis.window = old.window; Object.defineProperty(globalThis, 'navigator', old.navigator); if (old.provider === undefined) delete process.env.NEXT_PUBLIC_MAP_PROVIDER; else process.env.NEXT_PUBLIC_MAP_PROVIDER = old.provider; } };
};
test('one press takes the place, says how exact it is and asks the service about the region', async () => {
  let options; const p = await picker({ geo: (ok, _no, given) => { options = given; ok({ coords: { latitude: 27.55611, longitude: 30.80751, accuracy: 9 } }); } });
  assert.equal(p.value(), 'NONE'); await p.screen.press('خد مكاني الحالي');
  assert.deepEqual(options, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 }); assert.match(p.screen.words(), /المكان اتاخد، بفرق أقل من 9 متر/);
  await p.wait(); assert.ok(p.asked.includes('regions/r1/covers?lat=27.55611&lng=30.80751')); assert.equal(p.value(), '27.55611,30.80751'); p.close();
});
test('a refused, missing, rough or unsafe reading keeps the form unsaved and says what to do', async () => {
  for (const [given, words] of [[{ geo: (_ok, no) => no({ code: 1 }) }, /اسمح بـ«الموقع»/], [{ geo: (_ok, no) => no({ code: 3 }) }, /اتأخر/], [{ geo: ok => ok({ coords: { latitude: 27.5, longitude: 30.8, accuracy: 900 } }) }, /مش دقيق: ممكن يفرق لحد 900 متر/], [{}, /مبيعرفش ياخد المكان/], [{ secure: false, geo: () => {} }, /https/]]) {
    const p = await picker(given); await p.screen.press('خد مكاني الحالي'); assert.match(p.screen.words(), words); assert.equal(p.value(), 'NONE'); p.close();
  }
});
test('a place outside the region cannot be saved; a shop never asks for the boundary', async () => {
  const p = await picker({ role: 'MERCHANT', inside: false, geo: ok => ok({ coords: { latitude: 20, longitude: 20, accuracy: 5 } }) });
  await p.screen.press('خد مكاني الحالي'); await p.wait(); assert.equal(p.value(), 'OUTSIDE'); assert.match(p.screen.words(), /بره حدود المنطقة/);
  assert.ok(p.asked.every(path => !path.startsWith('admin/'))); p.close();
});
test('someone away from the shop pastes the place, and a saved place stays until it is changed', async () => {
  const p = await picker({ saved: { lat: 27, lng: 30 } }); assert.equal(p.value(), 'KEEP'); await p.screen.press('غيّر المكان'); assert.equal(p.value(), 'KEEP');
  await p.screen.type('المكان من خرايط جوجل', 'ديروط'); await p.screen.press('حط العلامة'); assert.match(p.screen.words(), /مش فاهمين المكان/); assert.equal(p.value(), 'KEEP');
  await p.screen.type('المكان من خرايط جوجل', '27.5561, 30.8075'); await p.screen.press('حط العلامة'); assert.equal(p.value(), '27.5561,30.8075'); assert.match(p.screen.words(), /المكان اتحدد/); p.close();
});
const shown = p => p.screen.all().some(n => n.props.className?.includes('place-map'));
test('the map is open from the start and a tap on it is the place; staff are not asked where they sit', async () => {
  const map = streets(); map.there = true; const near = { lat: 27.55, lng: 30.8 }, p = await picker({ map, near, geo: () => assert.fail('nobody asked for the place of this computer') }); await p.wait();
  assert.equal(shown(p), true); assert.match(p.screen.words(), /دوس على مكان المحل في الخريطة/); assert.ok(!p.screen.button('خد مكاني الحالي')); assert.equal(p.value(), 'NONE');
  assert.deepEqual(map.props.near, near, 'the map opens among the shops of the region'); assert.equal(map.props.place, null, 'and no pin stands there before a tap');
  map.props.onMove({ lat: 27.5561, lng: 30.8075 }); await p.screen.settle(); await p.wait();
  assert.equal(p.value(), '27.5561,30.8075'); assert.match(p.screen.words(), /المكان اتحدد/); assert.ok(p.asked.includes('regions/r1/covers?lat=27.5561&lng=30.8075')); p.close();
});
test('a shop that places itself has the map first and may also use the place of its phone', async () => {
  const map = streets(); map.there = true; const saved = { lat: 27, lng: 30 }, p = await picker({ map, saved, role: 'MERCHANT', geo: ok => ok({ coords: { latitude: 27.55611, longitude: 30.80751, accuracy: 9 } }) });
  await p.screen.press('غيّر المكان'); await p.wait(); assert.equal(shown(p), true); assert.deepEqual(map.props.place, saved); assert.equal(p.value(), 'KEEP');
  await p.screen.press('خد مكاني الحالي'); await p.wait(); assert.equal(p.value(), '27.55611,30.80751'); p.close();
});
test('when the code of the map does not come, the form goes on without a map, and one press asks for it again', async () => {
  const map = streets(), p = await picker({ map, geo: ok => ok({ coords: { latitude: 27.55611, longitude: 30.80751, accuracy: 9 } }) }); await p.wait();
  assert.equal(map.asked, 1); assert.equal(shown(p), false, 'no empty box stays'); assert.match(p.screen.words(), /الخريطة ماحمّلتش/);
  // With no map staff may use the place of the phone too, and the place from Google Maps works as ever.
  await p.screen.press('خد مكاني الحالي'); await p.wait(); assert.match(p.screen.words(), /المكان اتاخد، بفرق أقل من 9 متر/); assert.equal(p.value(), '27.55611,30.80751');
  await p.screen.type('المكان من خرايط جوجل', '27.5561, 30.8075'); await p.screen.press('حط العلامة'); assert.equal(p.value(), '27.5561,30.8075');
  map.there = true; await p.screen.press('حمّل الخريطة تاني'); await p.wait();
  assert.equal(shown(p), true); assert.doesNotMatch(p.screen.words(), /الخريطة ماحمّلتش/); assert.equal(p.value(), '27.5561,30.8075', 'the place that was taken stays'); p.close();
});
test('a rough place waits for the map: without its code the last sure place stays', async () => {
  let metres = 900; const map = streets(), p = await picker({ map, role: 'MERCHANT', geo: ok => ok({ coords: { latitude: 27.55611, longitude: 30.80751 + metres / 1e6, accuracy: metres } }) }); await p.wait();
  await p.screen.press('خد مكاني الحالي'); await p.wait();
  assert.match(p.screen.words(), /مش دقيق: ممكن يفرق لحد 900 متر/); assert.ok(!p.screen.button('العلامة صح')); assert.equal(p.value(), 'NONE');
  metres = 9; map.there = true; await p.screen.press('خد مكاني الحالي'); await p.wait(); assert.equal(p.value(), '27.55611,30.807519');
  assert.match(p.screen.words(), /خريطة الشوارع/);
  metres = 300; await p.screen.press('خد مكاني تاني'); await p.wait(); assert.doesNotMatch(p.screen.words(), /مش دقيق/); assert.equal(p.value(), 'LOOK');
  await p.screen.press('العلامة صح'); assert.equal(p.value(), '27.55611,30.80781'); p.close();
});
test('a rough place cannot be called right before the map is on the page', async () => {
  const map = streets(), outline = later(), p = await picker({ map, outline: outline.promise, geo: ok => ok({ coords: { latitude: 27.5, longitude: 30.8, accuracy: 900 } }) }); map.there = true; await p.wait();
  assert.ok(!map.props, 'the map waits for the outline of the region'); assert.equal(p.value(), 'NONE');
  outline.done({ regionId: 'r1', version: 0, boundary: null, history: [] }); await p.wait(); assert.match(p.screen.words(), /خريطة الشوارع/); p.close();
});
test('the map is shown without the outline of the region when the outline cannot be read', async () => {
  const map = streets(); map.there = true; const p = await picker({ map, outline: { regionId: 'r1' } });
  await p.wait(); assert.match(p.screen.words(), /خريطة الشوارع/); map.props.onMove({ lat: 27.5, lng: 30.8 }); await p.wait(); assert.equal(p.value(), '27.5,30.8'); p.close();
});
