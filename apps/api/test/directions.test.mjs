import 'reflect-metadata';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { GraphHopperDirections, DirectionsRouting, validateGeometry } from '../dist/logistics/directions.js';

const originalFetch = globalThis.fetch;
const names = ['ROUTE_GEOMETRY_ENABLED', 'ROUTES_PROVIDER', 'GRAPHHOPPER_API_KEY', 'GRAPHHOPPER_VERIFIED_PROFILES', 'GRAPHHOPPER_ROUTE_BLOCK', 'NODE_ENV', 'DATABASE_URL'];
let saved;
const points = Array.from({ length: 31 }, (_, i) => ({ lat: 27 + i * .0001, lng: 31 }));
const geometry = input => ({ coordinates: input.map(p => [p.lng, p.lat]), snappedWaypoints: input.map(p => [p.lng, p.lat]), meters: 500, seconds: 100, provider: 'SYNTHETIC_DIRECTIONS_TEST', profile: 'bike', obtainedAt: Date.now(), isMock: true });
beforeEach(() => {
  saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  Object.assign(process.env, { ROUTE_GEOMETRY_ENABLED: 'true', ROUTES_PROVIDER: 'graphhopper', GRAPHHOPPER_API_KEY: 'synthetic-provider-test-key', GRAPHHOPPER_VERIFIED_PROFILES: '{"BICYCLE":"bike"}', GRAPHHOPPER_ROUTE_BLOCK: '4', NODE_ENV: 'test', DATABASE_URL: 'postgresql://localhost/directions_unit_test' });
});
afterEach(() => { globalThis.fetch = originalFetch; for (const name of names) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; } });

test('GraphHopper ordered geometry batches 30 stops with overlap and explicit profile', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body); calls.push(body);
    assert.ok(String(url).startsWith('https://graphhopper.com/api/1/route?key='));
    assert.equal(options.method, 'POST'); assert.ok(options.signal instanceof AbortSignal);
    assert.equal(body.profile, 'bike'); assert.equal(body.points_encoded, false); assert.equal(body.instructions, false); assert.equal(body.calc_points, true);
    return Response.json({ paths: [{ distance: 500.1, time: 100100, points_encoded: false, points: { type: 'LineString', coordinates: body.points }, snapped_waypoints: { type: 'LineString', coordinates: body.points } }] });
  };
  const result = await new GraphHopperDirections().directions(points, 'BICYCLE');
  assert.equal(calls.length, 10); assert.deepEqual(result.coordinates, points.map(p => [p.lng, p.lat]));
  assert.deepEqual(result.snappedWaypoints, result.coordinates); assert.equal(result.meters, 5010); assert.equal(result.seconds, 1010); assert.equal(result.isMock, false);
  for (let i = 1; i < calls.length; i++) assert.deepEqual(calls[i].points[0], calls[i - 1].points.at(-1));
});
test('missing opt-in, secret, unsupported vehicle or invalid budget never calls provider', async () => {
  let calls = 0; globalThis.fetch = async () => { calls++; throw new Error('must not call'); };
  const provider = new GraphHopperDirections();
  await assert.rejects(provider.directions(points, 'MOTORCYCLE'));
  for (const [name, value] of [['ROUTE_GEOMETRY_ENABLED', 'false'], ['GRAPHHOPPER_API_KEY', ''], ['GRAPHHOPPER_ROUTE_BLOCK', '1']]) {
    const previous = process.env[name]; process.env[name] = value; await assert.rejects(provider.directions(points, 'BICYCLE')); process.env[name] = previous;
  }
  assert.equal(calls, 0);
});
test('failed, unreachable, incomplete or encoded geometry rejects the whole request', async () => {
  const provider = new GraphHopperDirections();
  for (const payload of [{ paths: [] }, { paths: [{ points_encoded: true }] }, { paths: [{ distance: -1, time: 1, points: { type: 'LineString', coordinates: [] } }] }]) {
    globalThis.fetch = async () => Response.json(payload); await assert.rejects(provider.directions(points, 'BICYCLE'), error => !error.message.includes('synthetic-provider-test-key'));
  }
  globalThis.fetch = async () => new Response('', { status: 503 }); await assert.rejects(provider.directions(points, 'BICYCLE'));
  globalThis.fetch = async () => { throw new DOMException('timeout', 'AbortError'); }; await assert.rejects(provider.directions(points, 'BICYCLE'));
});
test('validation rejects missing/reordered stops, excessive snap, stale metadata and unsafe amounts', () => {
  const short = points.slice(0, 3); validateGeometry(geometry(short), short);
  const variants = [
    { coordinates: geometry(short).coordinates.toReversed() },
    { coordinates: [geometry(short).coordinates[0], geometry(short).coordinates[2]] },
    { snappedWaypoints: [[32, 28], ...geometry(short).snappedWaypoints.slice(1)] },
    { obtainedAt: Date.now() - 16000 }, { meters: -1 }, { seconds: 0 }, { meters: 2147483648 },
  ];
  for (const variant of variants) assert.throws(() => validateGeometry({ ...geometry(short), ...variant }, short));
});
test('directions enforce quoted profile/mock boundary and never allow mocks in production', async () => {
  const short = points.slice(0, 3);
  const routing = new DirectionsRouting({ directions: async input => geometry(input) });
  assert.equal((await routing.directions(short, 'BICYCLE', 'bike', true)).isMock, true);
  await assert.rejects(routing.directions(short, 'BICYCLE', 'car', true));
  await assert.rejects(routing.directions(short, 'BICYCLE', 'bike', false));
  process.env.NODE_ENV = 'production'; await assert.rejects(routing.directions(short, 'BICYCLE', 'bike', true));
});
test('separate route batches cannot join across different snapped endpoints', async () => {
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body); calls++;
    if (calls > 1) body.points[0][0] += .0001;
    return Response.json({ paths: [{ distance: 500, time: 100000, points: { type: 'LineString', coordinates: body.points }, snapped_waypoints: { type: 'LineString', coordinates: body.points } }] });
  };
  await assert.rejects(new GraphHopperDirections().directions(points, 'BICYCLE'));
});
