import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { PlaceIndex, match, nearly, parsePlaces, plain, readPlaces, words } from '../dist/maps/place-index.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Finding a place by its name (docs/production/PLACES.md). Synthetic names and points only.
const at = (north, east) => [27 + north / 111195, 31 + east / (111195 * Math.cos(27 * Math.PI / 180))];
const street = (name, other, ...line) => ({ name, other, kind: 'STREET', at: line[0], lines: [line] });
const rows = [
  street('شارع الجمهورية', ['El Gomhoreya Street'], at(300, 0), at(300, 400)),
  street('شارع الجيش', ['شارع المحطة'], at(900, 0), at(900, 400)),
  street('حارة الجمهورية القديمة', [], at(2000, 0), at(2000, 100)),
  { name: 'أبو كريم', other: ['Abu Karim'], kind: 'VILLAGE', at: at(4000, 0) },
  { name: 'مسجد النور', other: [], kind: 'MOSQUE', at: at(320, 200) },
  { name: 'مستشفى الشفاء', other: [], kind: 'HEALTH', at: at(1500, 1500) },
  { name: 'صيدلية الشفاء', other: [], kind: 'PHARMACY', at: at(200, -200) },
  { name: 'مدرسة ٦ أكتوبر', other: [], kind: 'SCHOOL', at: at(700, 700) },
  { name: 'شارع الجمهورية', other: [], kind: 'STREET', at: at(70000, 0), lines: [[at(70000, 0), at(70000, 300)]] },
];
const file = (...list) => [{ type: 'places', version: 1, source: 'synthetic' }, ...list].map(one => JSON.stringify(one)).join('\n') + '\n';
const index = new PlaceIndex(parsePlaces(file(...rows)).places), near = at(0, 0);
const names = (typed, options = {}) => PlaceIndex.find([index], typed, { near, ...options }).map(one => one.name);

describe('Places by name: the words', () => {
  it('reads the ways one Arabic name is typed as one', () => {
    assert.equal(plain('الجُمهُورِيَّة'), plain('الجمهوريه')); assert.equal(plain('مُسْتَشْفَى'), 'مستشفي'); assert.equal(plain('٦ أُكتوبر'), '6 اكتوبر');
    assert.deepEqual(words('ش. الجمهورية'), ['شارع', 'جمهوريه']); assert.deepEqual(words('جامع النور'), ['مسجد', 'نور']); assert.deepEqual(words('الجامع الكبير'), ['مسجد', 'كبير']); assert.deepEqual(words('  ،، '), []);
  });

  it('forgives one letter and no more', () => {
    for (const typed of ['جمهورة', 'جمهوورية', 'جمهروية', 'جمهوزية', 'جمهوزي'].map(plain)) assert.ok(nearly(typed, 'جمهوريه'), typed);
    for (const typed of ['جمه', 'خمهوريه', 'جمخخريه', 'جامعه'].map(plain)) assert.ok(!nearly(typed, 'جمهوريه'), typed);
    assert.equal(match(['شارع', 'جيش'], ['شارع', 'جيش']), 0); assert.equal(match([], ['شارع']), null);
  });

  it('finds while the name is still being typed, with its «ال» or without, in Arabic or Latin letters', () => {
    for (const typed of ['الجم', 'جمه', 'الجمهورية', 'الجمهوريه', 'ش الجمهورية', 'شارع الجمه', 'gomho', 'El Gomhoreya']) assert.equal(names(typed)[0], 'شارع الجمهورية', typed);
    for (const typed of ['ابو كر', 'أبو كريم', 'كريم', 'abu ka']) assert.deepEqual(names(typed), ['أبو كريم'], typed);
    assert.deepEqual(names('جامع النور'), ['مسجد النور']); assert.deepEqual(names('6 اكتوبر'), ['مدرسة ٦ أكتوبر']);
    assert.deepEqual(names('الجمهوزية'), ['شارع الجمهورية', 'حارة الجمهورية القديمة'], 'a guess when nothing fits as written');
    assert.deepEqual(PlaceIndex.find([index], 'المحطة', { near }).map(one => [one.name, one.other]), [['شارع الجيش', 'شارع المحطة']], 'the name everybody still uses is said too');
    const both = new PlaceIndex(['شارع جمال', 'شارع الجمهورية'].map((name, i) => ({ name, other: [], kind: 'STREET', lat: near[0] + i * .01, lng: near[1] })));
    assert.deepEqual(PlaceIndex.find([both], 'الجم', { near }).map(one => one.name), ['شارع الجمهورية', 'شارع جمال'], 'as it is typed, before nearer ones');
    for (const typed of ['زحل', 'شارع زحل', '؟', 'كريم النور']) assert.deepEqual(names(typed), [], typed);
  });

  it('takes the word for a kind as a question for the nearest of it', () => {
    const more = new PlaceIndex([
      ['شارع الصيدلية', 'STREET', 50], ['العزبي', 'PHARMACY', 900], ['شارع المدرسة', 'STREET', 60], ['محطة ديروط', 'STATION', 800],
    ].map(([name, kind, north]) => ({ name, other: [], kind, lat: near[0] + north / 111195, lng: near[1], ...(kind === 'STREET' ? { lines: [[at(north, 0), at(north, 50)]] } : {}) })));
    const of = typed => PlaceIndex.find([index, more], typed, { near }).map(one => one.name);
    assert.deepEqual(of('صيدلية'), ['صيدلية الشفاء', 'العزبي', 'شارع الصيدلية'], 'also one that does not say it in its name');
    assert.equal(PlaceIndex.find([new PlaceIndex(['مركز الأسنان', 'مستشفى ديروط العام'].map((name, i) => ({ name, other: [], kind: 'HEALTH', lat: near[0] + i * .005, lng: near[1] })))], 'مستشفى', { near })[0].name, 'مستشفى ديروط العام', 'the one that is called so');
    assert.deepEqual(of('صيدل'), of('الصيدلية')); assert.equal(of('المحطة')[0], 'محطة ديروط'); assert.equal(of('جامع')[0], 'مسجد النور'); assert.equal(of('مدرسة')[0], 'مدرسة ٦ أكتوبر');
    assert.equal(of('شارع الصيدلية')[0], 'شارع الصيدلية'); assert.deepEqual(of('صيدلية الشفاء'), ['صيدلية الشفاء'], 'a name is a name');
  });

  it('puts the exact and the near first, and leaves another town out', () => {
    assert.deepEqual(names('الشفاء'), ['صيدلية الشفاء', 'مستشفى الشفاء'], 'the one round the corner');
    assert.deepEqual(names('الجمهورية'), ['شارع الجمهورية', 'حارة الجمهورية القديمة'], 'the same street 70 km away is not offered');
    assert.equal(names('الجمهورية', { near: undefined }).length, 3);
    assert.deepEqual(names('شارع', { limit: 1 }), ['شارع الجمهورية']);
    assert.deepEqual(names('الشفاء', { keep: one => one.kind === 'HEALTH' }), ['مستشفى الشفاء']);
    const [found] = PlaceIndex.find([index], 'مسجد النور', { near });
    assert.deepEqual(Object.keys(found), ['name', 'other', 'kind', 'lat', 'lng', 'meters']); assert.ok(Math.abs(found.meters - 377) < 5, String(found.meters));
    const shop = new PlaceIndex([{ name: 'صيدلية الشفاء', other: [], kind: 'PHARMACY', lat: near[0] + .002, lng: near[1] - .002 }]);
    assert.equal(PlaceIndex.find([shop, index], 'صيدلية الشفاء', { near }).length, 1, 'one shop from both sources is one place');
  });

  it('names a point by what stands there, else by its street, else not at all', () => {
    const called = (north, east) => { const one = index.nearest(...at(north, east)); return one && [one.name, one.meters]; };
    assert.deepEqual(called(322, 200), ['مسجد النور', 2]);
    assert.deepEqual(called(305, 350), ['شارع الجمهورية', 5]);
    assert.deepEqual(called(390, 350), ['شارع الجمهورية', 90]);
    assert.equal(called(600, 300), null); assert.equal(called(4000, 0), null, 'a village is no answer to where exactly');
  });

  it('reads a good file and says which line of a bad one is wrong', () => {
    const folder = mkdtempSync(join(tmpdir(), 'places-')), path = join(folder, 'p.jsonl');
    try { writeFileSync(path, file(...rows)); assert.equal(readPlaces(path).places.length, rows.length); assert.equal(readPlaces(path).source, 'synthetic'); } finally { rmSync(folder, { recursive: true }); }
    assert.throws(() => readPlaces(join(folder, 'none.jsonl')));
    for (const text of ['', '{}', '[]', JSON.stringify({ type: 'places', version: 2, source: 'x' })]) assert.throws(() => parsePlaces(text), /first line/);
    for (const row of [{}, { ...rows[3], kind: 'MOON' }, { ...rows[3], at: [95, 31] }, { ...rows[3], name: ' ' }, { ...rows[3], name: 'x'.repeat(161) }, { ...rows[0], lines: [[at(0, 0)]] }]) assert.throws(() => parsePlaces(file(rows[3], row)), /line 3 is not a place/, JSON.stringify(row).slice(0, 80));
    assert.throws(() => parsePlaces(file() + '{'), /line 2 is not JSON/);
  });
});

describe('Places by name: the service', { concurrency: false }, () => {
  let L, folder, saved;
  const search = (actor, body = {}) => L.api(actor, '/map/places', 'POST', { regionId: L.region.id, text: 'الجمهورية', lat: near[0], lng: near[1], ...body });
  const look = (actor, [lat, lng], regionId = L.region.id) => L.api(actor, '/map/places/near', 'POST', { regionId, lat, lng });
  before(async () => {
    saved = process.env.PLACES_FILE; folder = mkdtempSync(join(tmpdir(), 'places-')); process.env.PLACES_FILE = join(folder, 'places.jsonl');
    writeFileSync(process.env.PLACES_FILE, file(...rows));
    L = await openRecoveryLab({ vendors: 2 });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); rmSync(folder, { recursive: true, force: true }); if (saved === undefined) delete process.env.PLACES_FILE; else process.env.PLACES_FILE = saved; });

  it('answers a signed-in customer and nobody else', async () => {
    const customer = await L.user('CUSTOMER');
    const found = await search(customer);
    assert.equal(found.status, 200, JSON.stringify(found.body)); assert.deepEqual(found.body.places.map(one => one.name), ['شارع الجمهورية', 'حارة الجمهورية القديمة']);
    assert.equal((await search(null)).status, 401); assert.equal((await look(null, near)).status, 401);
    assert.equal((await search(await L.rider())).status, 403); assert.equal((await look(L.admin, near)).status, 403);
    for (const body of [{ text: '' }, { text: 'x'.repeat(121) }, { text: 5 }, { lat: 91 }, { lat: undefined }, { regionId: '' }, { more: 1 }]) assert.equal((await search(customer, body)).status, 400, JSON.stringify(body));
    assert.deepEqual((await search(customer, { regionId: 'none' })).body, { places: [] });
    assert.equal((await search(customer, { lat: undefined, lng: undefined })).status, 200, 'without a place of their own');
  });

  it('knows the open shops of the region, and forgets a closed one within a minute', async () => {
    const customer = await L.user('CUSTOMER'), [vendor] = await L.db.vendor.findMany({ take: 1, orderBy: { name: 'asc' } });
    const found = await search(customer, { text: 'synthetic vendor 0' });
    assert.deepEqual(found.body.places.map(one => [one.name, one.kind]), [[vendor.name, 'SHOP']]);
    const point = [Number(L.branches[0].latitude), Number(L.branches[0].longitude)];
    assert.equal((await look(customer, point)).body.place.name, vendor.name);
    const { PlaceService } = await import('../dist/maps/places.js');
    await L.db.vendorBranch.update({ where: { id: L.branches[0].id }, data: { isActive: false } }); L.app.get(PlaceService).shops.clear();
    assert.deepEqual((await search(customer, { text: 'synthetic vendor 0' })).body, { places: [] });
  });

  it('offers only places where the service goes, and names a pin only there', async () => {
    const customer = await L.user('CUSTOMER'), [[south, west], [north, east]] = [at(-1000, -1000), at(1000, 1000)];
    await L.db.region.update({ where: { id: L.region.id }, data: { boundary: { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] }, boundaryMinLng: west, boundaryMaxLng: east, boundaryMinLat: south, boundaryMaxLat: north } });
    assert.deepEqual((await search(customer)).body.places.map(one => one.name), ['شارع الجمهورية']);
    assert.deepEqual((await search(customer, { text: 'أبو كريم' })).body, { places: [] });
    assert.deepEqual((await look(customer, at(322, 200))).body.place.name, 'مسجد النور');
    assert.deepEqual((await look(customer, at(2000, 50))).body, { place: null }); assert.deepEqual((await look(customer, at(600, 300))).body, { place: null });
  });

  it('stops a flood, and keeps nothing of what was asked', async () => {
    const customer = await L.user('CUSTOMER'), before = await L.db.auditLog.count();
    const statuses = []; for (let i = 0; i < 7; i++) statuses.push(...(await Promise.all(Array.from({ length: 20 }, () => search(customer)))).map(r => r.status));
    assert.equal(statuses.filter(s => s === 200).length, 120); assert.equal(statuses.filter(s => s === 429).length, 20);
    assert.equal(await L.db.auditLog.count(), before);
  });
});
