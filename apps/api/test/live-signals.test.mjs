import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { LiveSignals, eventOf, linesPerPerson, listenUrl } from '../dist/live/live-signals.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// The open line to the apps (docs/production/LIVE_SIGNALS.md): a saved change reaches the people it concerns at once, and
// nobody else, and never says what changed.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '9', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6', ANYTHING_MAX_GOODS_PIASTERS: '200000', ANYTHING_UNPINNED_ROUTE_METERS: '' };
const names = ['LIVE_COD_REGIONS', 'ANYTHING_ORDERS_REGIONS', ...Object.keys(rules)];
let L, base; const saved = {}, opened = [];

/** An app on the line: keeps what it hears, and waits for one thing at a time. */
async function listen(actor) {
  const stop = new AbortController(), heard = [];
  const r = await fetch(`${base}/api/live-signals`, { headers: { Authorization: `Bearer ${L.tokenOf(actor)}` }, signal: stop.signal });
  const line = { status: r.status, headers: r.headers, heard, ended: false, close: () => stop.abort() };
  if (r.status !== 200) { await r.body?.cancel(); return line; }
  opened.push(line);
  (async () => {
    let text = ''; const decode = new TextDecoder();
    for await (const chunk of r.body) {
      text += decode.decode(chunk, { stream: true });
      for (let at = text.indexOf('\n\n'); at >= 0; at = text.indexOf('\n\n')) {
        const block = text.slice(0, at); text = text.slice(at + 2);
        const kind = /^event: (.+)$/m.exec(block)?.[1]; if (kind) heard.push({ kind, ...JSON.parse(/^data: (.+)$/m.exec(block)[1]) });
      }
    }
  })().catch(() => undefined).finally(() => { line.ended = true; });
  line.until = async (want, what) => { for (let i = 0; i < 100; i++) { const found = heard.find(want); if (found) return found; await new Promise(done => setTimeout(done, 20)); } assert.fail(`${what}: heard ${JSON.stringify(heard)}`); };
  await line.until(e => e.kind === 'ready', 'the line is ready'); heard.length = 0;
  return line;
}
const quiet = () => new Promise(done => setTimeout(done, 150));
const request = () => ({ regionId: L.region.id, items: [{ text: 'عيش بلدي', qty: 1 }], storeName: 'بقالة', storeLat: 27.002, storeLng: 31.002, destinationText: 'شارع ١٢', destinationLat: 27.009, destinationLng: 31.009, vehicleType: 'MOTORCYCLE', maxGoodsPiasters: 20000, locationConsent: true });

describe('Live signals', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 }); base = await L.app.getUrl();
    Object.assign(process.env, rules, { LIVE_COD_REGIONS: L.region.id, ANYTHING_ORDERS_REGIONS: L.region.id });
    L.app.get(RoadRouting).provider = { matrix: async points => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: 'test', isMock: false, obtainedAt: Date.now() }; } };
  }, { timeout: 180_000 });
  after(async () => { for (const line of opened) line.close(); await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('takes only its own signals, and passes on nothing but the kind and an offer that is over', () => {
    for (const bad of ['', 'x', 'null', '{}', '{"u":"a"}', '{"k":"change"}', '{"u":"a","k":"other"}', '{"r":"a","k":"change"}']) assert.equal(eventOf(bad), null, bad);
    assert.equal(eventOf('{"u":"person-1","k":"change"}').text, 'event: change\ndata: {}\n\n');
    assert.equal(eventOf('{"r":"region-1","v":"CAR","k":"change","x":"offer-1","name":"secret"}').text, 'event: change\ndata: {"gone":"offer-1"}\n\n');
    const url = new URL(listenUrl({ DATABASE_URL: 'postgresql://u:p@db:5432/t?schema=public&connection_limit=3&sslmode=require' }));
    assert.deepEqual([url.host, url.pathname, url.search], ['db:5432', '/t', '?sslmode=require']);
  });

  it('needs a session, and is an event stream that no proxy may hold back', async () => {
    assert.equal((await fetch(`${base}/api/live-signals`)).status, 401);
    const line = await listen(await L.user('CUSTOMER'));
    assert.match(line.headers.get('content-type'), /^text\/event-stream/); assert.match(line.headers.get('cache-control'), /no-transform/);
    line.close();
  });

  it('a request opens and closes on every free Rider\'s screen at the moment it is taken, and nowhere else', async () => {
    const customer = await L.user('CUSTOMER'), stranger = await L.user('CUSTOMER'), first = await L.rider(), second = await L.rider(), car = await L.rider('CAR');
    const [mine, other, a, b, c] = await Promise.all([customer, stranger, first, second, car].map(listen));
    const quote = await L.ok(customer, '/anything/quotes', 'POST', request());
    const order = await L.ok(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true });
    await Promise.all([a, b].map(line => line.until(e => e.kind === 'change' && !e.gone, 'the Riders hear of the new request')));
    for (const line of [mine, a, b]) line.heard.length = 0;
    const from = Date.now();
    await L.ok(first, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    await b.until(e => e.gone === order.id, 'the other Rider hears that it is taken');
    assert.ok(Date.now() - from < 2000); await mine.until(e => e.kind === 'change', 'the customer hears of the Rider');
    await quiet();
    assert.deepEqual([c.heard, other.heard], [[], []], 'another vehicle and another customer hear nothing');
    // The Rider moves: only the customer whose request they hold hears it, without the place.
    for (const line of [mine, b]) line.heard.length = 0;
    await L.ok(first, '/rider/location', 'POST', { latitude: 27.003, longitude: 31.003 });
    assert.deepEqual(await mine.until(e => e.kind === 'position', 'the customer hears that the Rider moved'), { kind: 'position' });
    await quiet(); assert.deepEqual([b.heard, other.heard], [[], []]);
    for (const line of [mine, other, a, b, c]) line.close();
  });

  it('a Rider who changes to another vehicle gets a new line, with that vehicle\'s requests', async () => {
    const rider = await L.rider(), line = await listen(rider);
    await L.db.rider.update({ where: { id: rider.profileId }, data: { vehicleType: 'CAR' } });
    for (let i = 0; i < 100 && !line.ended; i++) await new Promise(done => setTimeout(done, 20));
    assert.equal(line.ended, true);
    const again = await listen(rider), told = { r: L.region.id, k: 'change', x: 'synthetic-request' };
    for (const v of ['MOTORCYCLE', 'CAR']) await L.db.$executeRaw`SELECT pg_notify('tayarak_live', ${JSON.stringify({ ...told, v, x: `${told.x}-${v}` })})`;
    await again.until(e => e.gone === 'synthetic-request-CAR', 'the car\'s request');
    assert.deepEqual(again.heard.map(e => e.gone), ['synthetic-request-CAR']); again.close();
  });

  it('a purge that empties old places sends nothing', async () => {
    const customer = await L.user('CUSTOMER'), rider = await L.rider(), line = await listen(customer);
    const quote = await L.ok(customer, '/anything/quotes', 'POST', request()), order = await L.ok(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true });
    await L.ok(rider, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    await quiet(); line.heard.length = 0;
    await L.db.rider.update({ where: { id: rider.profileId }, data: { latitude: null, longitude: null, locationAt: null } });
    await quiet(); assert.deepEqual(line.heard, []); line.close();
  });

  it('keeps a few lines for one person, and lets go of a phone that left', async () => {
    const person = await L.user('CUSTOMER'), signals = L.app.get(LiveSignals), before = signals.size, all = [];
    for (let i = 0; i <= linesPerPerson; i++) all.push(await listen(person));
    await quiet();
    assert.equal(all[0].ended, true, 'the oldest line ends'); assert.equal(all.at(-1).ended, false); assert.equal(signals.size, before + linesPerPerson);
    for (const line of all) line.close();
    for (let i = 0; i < 100 && signals.size > before; i++) await new Promise(done => setTimeout(done, 20));
    assert.equal(signals.size, before);
  });

  it('ends every line when the database connection is lost, and the next one works again', async () => {
    const person = await L.user('CUSTOMER'), line = await listen(person);
    await L.db.$queryRaw`SELECT count(pg_terminate_backend(pid))::int FROM pg_stat_activity WHERE application_name = 'tayarak-live' AND datname = current_database() AND usename = current_user`;
    for (let i = 0; i < 100 && !line.ended; i++) await new Promise(done => setTimeout(done, 20));
    assert.equal(line.ended, true, 'an app must not believe that it would still hear of a change');
    const again = await listen(person);
    await L.db.$executeRaw`SELECT pg_notify('tayarak_live', ${JSON.stringify({ u: person.id, k: 'change' })})`;
    await again.until(e => e.kind === 'change', 'the new line hears'); again.close();
  });
});
