import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dispatchActions } from '../src/app/dispatch-actions.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { later as answerLater, open, service } from './screen.mjs';

const now = Date.parse('2026-12-12T08:00:00Z'), past = '2026-12-12T07:59:00Z', later = '2026-12-12T08:01:00Z';
const job = (state, offers = [], isSandbox = false) => ({ state, offers, order: { isSandbox } });

it('lets staff restart or hand-offer a real order whose offer expired (1.0.0 QA B1)', () => {
  const expired = dispatchActions(job('ADMIN', [{ state: 'EXPIRED', expiresAt: past }]), now);
  assert.deepEqual(expired, { openOffers: false, canSearch: true, searchLabel: 'ابدأ البحث التلقائي من جديد', canOffer: true, real: true });
  assert.equal(dispatchActions(job('ADMIN'), now).searchLabel, 'دوّر على مندوب تلقائي');
  assert.equal(dispatchActions(job('GROUP', [{ state: 'EXPIRED', expiresAt: past }], true), now).canOffer, true, 'sandbox the same');
});
it('does not restart a search while offers are open, but staff may still offer it to one Rider; never on a closed job', () => {
  const waiting = dispatchActions(job('GROUP', [{ state: 'OFFERED', expiresAt: later }]), now);
  assert.equal(waiting.openOffers, true); assert.equal(waiting.canSearch, false); assert.equal(waiting.canOffer, true, 'open offers last up to an hour; staff\'s choice replaces them');
  assert.equal(dispatchActions(job('ADMIN', [{ state: 'OFFERED', expiresAt: past }]), now).canOffer, true, 'an offer past its time is not open');
  for (const state of ['ASSIGNED', 'FROZEN', 'COMPLETED']) { const a = dispatchActions(job(state), now); assert.equal(a.canSearch || a.canOffer, false); }
});

it('shows an end only for an offer that runs out: an automatic one waits for its answer', async () => {
  const { offerEnds } = await import('../src/app/dispatch-actions.mjs');
  const soon = new Date(now + 5 * 60000).toISOString(), never = new Date(now + 3650 * 86400000).toISOString();
  assert.equal(offerEnds({ expiresAt: soon }, now), soon); assert.equal(offerEnds({ expiresAt: never }, now), null); assert.equal(offerEnds({ expiresAt: past }, now), past);
});

// ---- /operations, the screens themselves ------------------------------------------------------------------------------

const waitingJob = (id, change = {}) => ({ id, orderId: `order-${id}`, regionId: 'r1', state: 'ADMIN', version: 4, order: { isSandbox: false, chosenVehicleType: 'MOTORCYCLE' }, offers: [], ...change });
const rider = (id, change = {}) => ({ id, displayName: `Synthetic ${id}`, vehicleType: 'MOTORCYCLE', status: 'ACTIVE', online: true, locationFresh: true, activeMasterOrderCount: 0, ...change });
const none = /مفيش طلب مستني مندوب دلوقتي/;
/** The dispatch desk over a small service: `answer` may take a request first. */
const desk = async (jobs, answer = () => undefined) => {
  const session = service((path, options) => answer(path, options) ?? (path.startsWith('admin/dispatch/jobs?') ? jobs : path.startsWith('admin/riders') ? [rider('one'), rider('two')] : jobs.find(j => path.endsWith(`/jobs/${j.id}`))));
  return { session, screen: await open('app/operations/dispatch-desk.tsx', { session, props: { region: 'r1' } }) };
};
const refuse = (status, text = 'refused') => { throw new ApiError(status, text); };

it('a refused offer leaves the waiting orders, the open one and the typed reason, beside the error', async () => {
  for (const status of [409, 503]) {
    const { session, screen } = await desk([waitingJob('aaaaaa'), waitingJob('bbbbbb')], (path, { method }) => method === 'POST' ? refuse(status) : undefined);
    await screen.press('AAAAAA'); await screen.type('المندوب', 'one'); await screen.type('السبب', 'nearest Rider');
    await screen.press('ابعت العرض');
    assert.equal(session.sent('manual-assign').length, 1); assert.match(screen.words(), /refused/);
    assert.doesNotMatch(screen.words(), none); assert.match(screen.words(), /AAAAAA.*BBBBBB/);
    assert.equal(screen.field('السبب').props.value, 'nearest Rider'); assert.equal(screen.field('المندوب').props.value, '', 'the Rider is chosen again from the new list');
    screen.close();
  }
});

it('a busy server says nothing was offered, unless the answer to an earlier try was lost', async () => {
  let answer = () => refuse(429, 'busy'); const { session, screen } = await desk([waitingJob('aaaaaa')], (path, { method }) => method === 'POST' ? answer() : undefined), keys = () => session.sent('manual-assign').map(call => call.key);
  const offer = async () => { await screen.press('AAAAAA'); await screen.type('المندوب', 'one'); await screen.type('السبب', 'nearest Rider'); await screen.press('ابعت العرض'); };
  await offer(); assert.match(screen.words(), /busy/); assert.doesNotMatch(screen.words(), /مش مؤكدة/);
  answer = () => refuse(0, 'no signal'); await offer(); assert.notEqual(keys()[1], keys()[0]); assert.match(screen.words(), /مش مؤكدة/);
  answer = () => refuse(429, 'busy'); await screen.press('تأكيد نفس'); assert.match(screen.words(), /مش مؤكدة/); assert.match(screen.words(), /أكّد نفس الخطوة/); assert.doesNotMatch(screen.words(), /busy/);
  answer = () => ({ requiresRiderAcceptance: true }); await screen.press('تأكيد نفس'); assert.match(screen.words(), /اترسل العرض/); assert.equal(new Set(keys().slice(1)).size, 1, 'one offer, however often it was sent'); screen.close();
});
it('an order that cannot be opened does not hide the others, and "no order waiting" is only an answer', async () => {
  const one = await desk([waitingJob('aaaaaa'), waitingJob('bbbbbb')], path => path.endsWith('/jobs/aaaaaa') ? refuse(404) : undefined);
  await one.screen.press('AAAAAA'); assert.match(one.screen.words(), /refused/); assert.match(one.screen.words(), /BBBBBB/); assert.doesNotMatch(one.screen.words(), none); one.screen.close();
  const failed = await desk([], path => path.startsWith('admin/dispatch/jobs?') ? refuse(500) : undefined);
  assert.match(failed.screen.words(), /refused/); assert.doesNotMatch(failed.screen.words(), none, 'nobody knows yet'); failed.screen.close();
  const empty = await desk([]); assert.match(empty.screen.words(), none); empty.screen.close();
});

it('an automatic offer shows no hour, one staff sent shows its end', async () => {
  const offers = [{ id: 'o1', riderId: 'one', state: 'OFFERED', expiresAt: new Date(Date.now() + 3650 * 86400000).toISOString() }];
  const { screen } = await desk([waitingJob('aaaaaa', { state: 'GROUP', offers })]); await screen.press('AAAAAA');
  assert.match(screen.words(), /بانتظار الرد/); assert.doesNotMatch(screen.words(), /لحد/);
  offers[0].expiresAt = new Date(Date.now() + 60000).toISOString(); await screen.press('AAAAAA'); assert.match(screen.words(), /لحد/);
  screen.close();
});

it('a Rider whose route cannot be read stays in the list with the others', async () => {
  const session = service(path => path === 'regions' ? [{ id: 'r1', name: 'Synthetic region' }] : path.endsWith('/route') ? refuse(429, 'too many') : [rider('one'), rider('two', { online: false })]);
  const screen = await open('app/operations/page.tsx', { session, stubs: { 'dispatch-desk': { default: () => null }, 'live-overdue': { default: () => null }, 'scheduled-upcoming': { default: () => null }, 'rider-map': { default: () => 'the map' }, 'authorized-map': { default: () => 'the route' } } });
  await screen.press('Synthetic one'); assert.match(screen.words(), /too many/);
  assert.match(screen.words(), /Synthetic one.*Synthetic two/); assert.doesNotMatch(screen.words(), /مفيش مندوبين في المنطقة دي/); assert.match(screen.words(), /the map/);
  screen.close();
});

/** A map library that only remembers: what was made, where, and whether it is still there. */
function library() {
  const made = { maps: [], pins: [] };
  class Pin { constructor(options) { this.options = options; made.pins.push(this); } setLngLat(at) { this.at = at; return this; } setPopup(popup) { this.popup = popup; return this; } addTo(map) { this.map = map; return this; } remove() { this.gone = true; return this; } }
  return { made, stub: { setWorkerUrl() {}, NavigationControl: class {}, AttributionControl: class {}, LngLatBounds: class { extend() { return this; } }, Marker: Pin, Popup: class { setText(text) { this.text = text; return this; } },
    Map: class { constructor({ container }) { this.container = container; this.fits = 0; made.maps.push(this); } addControl() {} fitBounds() { this.fits++; } remove() { this.gone = true; } } } };
}
const seen = (id, change = {}) => ({ riderId: id, name: `Synthetic ${id}`, vehicleType: 'MOTORCYCLE', lat: 27.5, lng: 30.8, ageSeconds: 10, activeOrders: 0, frozen: false, ...change });
const ridersMap = async (t, first) => {
  t.mock.timers.enable({ apis: ['setInterval'] }); globalThis.window = { location: { origin: '' } }; t.after(() => { delete globalThis.window; });
  let riders = first; const { made, stub } = library(), session = service(() => ({ riders, hiddenStaleOrNoConsent: 0 }));
  const screen = await open('app/operations/rider-map.tsx', { session, props: { regionId: 'r1', compact: true }, stubs: { 'maplibre-gl': stub } });
  return { made, screen, next: async list => { riders = list; t.mock.timers.tick(30000); await screen.settle(); }, box: () => screen.all().find(n => n.props.className === 'map-frame') };
};

it('the Rider map comes back with the first Rider after nobody was online', async t => {
  const { made, screen, next, box } = await ridersMap(t, [seen('one')]);
  assert.equal(made.maps.length, 1); assert.equal(made.maps[0].container, box());
  await next([]); assert.equal(box(), undefined); assert.equal(made.maps[0].gone, true);
  await next([seen('one')]);
  const live = made.maps.filter(map => !map.gone); assert.equal(live.length, 1); assert.equal(live[0].container, box(), 'in the box that is on the page');
  assert.deepEqual(made.pins.filter(pin => !pin.gone).map(pin => pin.map === live[0]), [true]);
  screen.close(); assert.equal(made.maps.every(map => map.gone), true);
});

it('another area does not show the Riders of the one before while its own are on their way', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] }); globalThis.window = { location: { origin: '' } }; t.after(() => { delete globalThis.window; });
  const { made, stub } = library(), waiting = answerLater();
  const session = service(path => path === 'regions' ? [{ id: 'r1', name: 'First' }, { id: 'r2', name: 'Second' }] : path === 'admin/regions/r1/riders/map' ? { riders: [seen('one')], hiddenStaleOrNoConsent: 0 } : path.endsWith('/riders/map') ? waiting.promise : []);
  const screen = await open('app/operations/page.tsx', { session, stubs: { 'maplibre-gl': stub, 'dispatch-desk': { default: () => null }, 'live-overdue': { default: () => null }, 'scheduled-upcoming': { default: () => null } } });
  assert.equal(made.pins.filter(pin => !pin.gone).length, 1);
  await screen.change({ region: 'r2' }); assert.equal(made.pins.filter(pin => !pin.gone).length, 0); assert.equal(made.maps[0].gone, true);
  waiting.done({ riders: [seen('two')], hiddenStaleOrNoConsent: 0 }); await screen.settle();
  assert.deepEqual(made.pins.filter(pin => !pin.gone).map(pin => pin.popup.text.includes('Synthetic two')), [true]);
  screen.close();
});

it('a refresh of the Rider map moves the markers and leaves the view the person chose', async t => {
  const { made, screen, next, box } = await ridersMap(t, [seen('one'), seen('two')]);
  assert.equal(made.maps[0].fits, 1); box().props.onPointerDownCapture?.();
  await next([seen('one', { lat: 27.6, ageSeconds: 3 }), seen('three')]);
  assert.equal(made.maps[0].fits, 1, 'the view stays');
  assert.equal(made.pins[0].gone, undefined, 'so does an open popup'); assert.deepEqual(made.pins[0].at, [30.8, 27.6]); assert.match(made.pins[0].popup.text, /3/);
  assert.deepEqual(made.pins.map(pin => !!pin.gone), [false, true, false], 'one Rider left, one came');
  await next([seen('one', { activeOrders: 1 })]); assert.deepEqual(made.pins.filter(pin => !pin.gone).map(pin => pin.options.color), ['#e60012'], 'a Rider who took an order gets the busy colour');
  screen.close();
});

it('the late shops come back after the service was closed for a moment', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let closed = true; const late = { id: 'v1', orderId: 'order1', order: { createdAt: '2026-12-20T10:00:00.000Z' }, branch: { label: 'Synthetic branch', vendor: { name: 'Synthetic shop' } } };
  const screen = await open('app/operations/live-overdue.tsx', { session: service(() => closed ? refuse(503) : [late]), props: { regionId: 'r1' } });
  assert.equal(screen.words(), ''); closed = false; t.mock.timers.tick(60000); await screen.settle();
  assert.match(screen.words(), /Synthetic shop/);
  screen.close();
});
