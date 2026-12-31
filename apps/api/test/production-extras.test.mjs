import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { after, before, describe, it } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { loadConfig } from '../dist/config.js';
import { liveCodProblems, liveCodRegions } from '../dist/cod/live-config.js';
import { OsrmDirections, OsrmProvider, osrmProblems } from '../dist/logistics/osrm.js';
import { scrub } from '../dist/telemetry/client-errors.js';

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL required');

const region = 'c' + 'a'.repeat(24);
const base = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@db:5432/tayarak', CLIENT_ORIGINS: 'https://portal.example', IDENTITY_MFA_KEY: 'a'.repeat(64) };
const problems = env => { try { loadConfig(env); return []; } catch (e) { return e.problems ?? [String(e)]; } };

describe('Startup refuses half-configured real orders and routing (F3, F4a)', () => {
  it('real orders: empty means none; a listed region needs every money rule; values are validated', () => {
    assert.deepEqual(liveCodRegions({}), []);
    assert.deepEqual(liveCodProblems({ LIVE_COD_REGIONS: '' }), []);
    assert.match(liveCodProblems({ LIVE_COD_REGIONS: 'not a region' })[0], /comma-separated list/);
    const missing = liveCodProblems({ LIVE_COD_REGIONS: region, LIVE_COD_MAX_ORDER_PIASTERS: '50000' })[0];
    for (const name of ['LIVE_COD_MAX_OPEN_ORDERS', 'LIVE_COD_SHOP_ACCEPT_MINUTES', 'LIVE_COD_WEEK_START']) assert.ok(missing.includes(name), name);
    assert.ok(!missing.includes('LIVE_COD_MAX_ORDER_PIASTERS'));
    assert.ok(liveCodProblems({ LIVE_COD_REGIONS: region, LIVE_COD_MAX_ORDER_PIASTERS: '50000', LIVE_COD_MAX_OPEN_ORDERS: '2', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '7' })[0].includes('LIVE_COD_WEEK_START'));
    assert.deepEqual(liveCodProblems({ LIVE_COD_REGIONS: region, LIVE_COD_MAX_ORDER_PIASTERS: '50000', LIVE_COD_MAX_OPEN_ORDERS: '2', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' }), []);
    assert.ok(problems({ ...base, LIVE_COD_REGIONS: region }).some(p => p.startsWith('LIVE_COD_REGIONS is set')));
    assert.ok(!JSON.stringify(problems({ ...base, LIVE_COD_REGIONS: region })).includes(region), 'problems never echo values');
  });
  it('OSRM: needs a valid endpoint map, never credentials in it', () => {
    assert.deepEqual(osrmProblems({ ROUTES_PROVIDER: 'graphhopper' }), []);
    assert.match(osrmProblems({ ROUTES_PROVIDER: 'osrm' })[0], /needs OSRM_ENDPOINTS/);
    for (const bad of ['{"PLANE":"http://x:5000"}', '{"CAR":"ftp://x"}', '{"CAR":"http://user:pw@x:5000"}', '{"CAR":"http://x:5000?key=1"}', 'nope']) assert.match(osrmProblems({ ROUTES_PROVIDER: 'osrm', OSRM_ENDPOINTS: bad })[0], /OSRM_ENDPOINTS must be/, bad);
    assert.deepEqual(osrmProblems({ ROUTES_PROVIDER: 'osrm', OSRM_ENDPOINTS: '{"CAR":"http://osrm-car:5000"}' }), []);
    assert.match(osrmProblems({ ROUTES_PROVIDER: 'osrm', OSRM_ENDPOINTS: '{"CAR":"http://osrm-car:5000"}', OSRM_MATRIX_BLOCK: '1' })[0], /OSRM_MATRIX_BLOCK/);
    // Compose passes every setting, empty when the operator left it out: empty must mean "use the default".
    assert.deepEqual(osrmProblems({ ROUTES_PROVIDER: 'osrm', OSRM_ENDPOINTS: '{"CAR":"http://osrm-car:5000"}', OSRM_MATRIX_BLOCK: '' }), []);
    assert.ok(!problems({ ...base, ROUTES_PROVIDER: 'osrm', OSRM_ENDPOINTS: '{"CAR":"http://osrm-car:5000"}' }).some(p => /ROUTES_PROVIDER|OSRM/.test(p)));
    assert.ok(problems({ ...base, SHOP_MFA_REQUIRED: 'true', IDENTITY_MFA_KEY: '' }).some(p => p.startsWith('IDENTITY_MFA_KEY')));
  });
  it('LOG-01: a vehicle on the graph of another vehicle must say so, and is refused until approved', () => {
    const osrm = (endpoints, extra = {}) => osrmProblems({ ROUTES_PROVIDER: 'osrm', OSRM_ENDPOINTS: JSON.stringify(endpoints), ...extra });
    const hidden = 'http://secret-host:5000';
    const silent = osrm({ CAR: hidden, MOTORCYCLE: hidden, TUKTUK: hidden });
    assert.match(silent[0], /two different graphs/); assert.ok(!JSON.stringify(silent).includes('secret-host'), 'never echoes the address');
    assert.deepEqual(osrm({ CAR: hidden, MOTORCYCLE: { url: hidden, graph: 'CAR' }, TUKTUK: { url: hidden, graph: 'CAR' } }), []);
    for (const bad of [{ CAR: { url: hidden, graph: 'PLANE' } }, { CAR: { url: hidden } }, { CAR: { url: hidden, graph: 'CAR', extra: 1 } }, { CAR: { url: 'http://u:p@x', graph: 'CAR' } }]) assert.match(osrm(bad)[0], /OSRM_ENDPOINTS must be/, JSON.stringify(bad));
    assert.match(osrm({ CAR: hidden }, { OSRM_SHARED_GRAPH_APPROVED: 'MOTORCYCLE,PLANE' })[0], /OSRM_SHARED_GRAPH_APPROVED/);
    assert.deepEqual(osrm({ CAR: hidden }, { OSRM_SHARED_GRAPH_APPROVED: ' MOTORCYCLE , TUKTUK ' }), []);
  });
});

describe('OSRM adapter against a stand-in server (F4a)', () => {
  let server, second, url, motorcycle, requests = [];
  const saved = {};
  before(async () => {
    for (const k of ['ROUTES_PROVIDER', 'OSRM_ENDPOINTS', 'OSRM_MATRIX_BLOCK', 'ROUTE_GEOMETRY_ENABLED', 'OSRM_SHARED_GRAPH_APPROVED']) saved[k] = process.env[k];
    server = createServer((req, res) => {
      requests.push(req.url);
      const [, service, , , coords] = req.url.split('?')[0].split('/');
      const points = decodeURIComponent(coords).split(';').map(p => p.split(',').map(Number));
      res.setHeader('Content-Type', 'application/json');
      if (points.some(([lng]) => lng === 0)) return res.end(JSON.stringify({ code: 'NoRoute' }));
      if (service === 'table') {
        const q = new URLSearchParams(req.url.split('?')[1]), src = q.get('sources').split(';').map(Number), dst = q.get('destinations').split(';').map(Number);
        const d = (i, j) => points[i][0] === points[j][0] && points[i][1] === points[j][1] ? 0 : Math.round(1000 * Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]) * 111);
        const distances = src.map(i => dst.map(j => d(i, j))), durations = distances.map(r => r.map(m => m / 8));
        if (points.some(([, lat]) => lat === 1)) distances[0][dst.length - 1] = null;
        return res.end(JSON.stringify({ code: 'Ok', distances, durations }));
      }
      const coordinates = points.flatMap((p, i) => i ? [[(p[0] + points[i - 1][0]) / 2, (p[1] + points[i - 1][1]) / 2], p] : [p]);
      res.end(JSON.stringify({ code: 'Ok', routes: [{ distance: 1234.2, duration: 150.5, geometry: { type: 'LineString', coordinates } }], waypoints: points.map(p => ({ location: p })) }));
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${server.address().port}`;
    // A second address of the same stand-in, as a separate motorcycle graph would be.
    second = createServer((req, res) => server.emit('request', req, res));
    await new Promise(r => second.listen(0, '127.0.0.1', r));
    motorcycle = `http://127.0.0.1:${second.address().port}`;
    Object.assign(process.env, { ROUTES_PROVIDER: 'osrm', OSRM_ENDPOINTS: JSON.stringify({ CAR: url, MOTORCYCLE: motorcycle }), OSRM_MATRIX_BLOCK: '4', ROUTE_GEOMETRY_ENABLED: 'true' });
  });
  after(async () => { await new Promise(r => server.close(r)); await new Promise(r => second.close(r)); for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });

  it('builds a full matrix in blocks, labels it real, and refuses a vehicle without a server or a missing road', async () => {
    const points = [{ lat: 30.04, lng: 31.23 }, { lat: 30.05, lng: 31.24 }, { lat: 30.06, lng: 31.25 }, { lat: 30.07, lng: 31.26 }, { lat: 30.08, lng: 31.27 }];
    requests = [];
    const m = await new OsrmProvider().matrix(points, 'MOTORCYCLE');
    assert.equal(m.isMock, false); assert.equal(m.provider, 'osrm-table'); assert.equal(m.profile, 'osrm-motorcycle');
    assert.equal(m.meters.length, 5); assert.ok(m.meters.every((row, i) => row.length === 5 && row[i] === 0 && row.every(Number.isFinite)));
    assert.ok(requests.length > 1, 'split into blocks'); assert.ok(requests.every(r => r.startsWith('/table/v1/driving/')));
    await assert.rejects(new OsrmProvider().matrix(points, 'BICYCLE'), /unavailable/);
    const noRoad = await new OsrmProvider().matrix([{ lat: 30.04, lng: 31.23 }, { lat: 1, lng: 31.3 }], 'CAR');
    assert.ok(noRoad.meters.flat().some(Number.isNaN), 'a missing road is left unusable for RoadRouting to refuse');
  });
  it('an empty OSRM_MATRIX_BLOCK (as compose passes it) falls back to 50 instead of refusing every quote', async () => {
    const own = process.env.OSRM_MATRIX_BLOCK; process.env.OSRM_MATRIX_BLOCK = '';
    try {
      requests = [];
      const m = await new OsrmProvider().matrix([{ lat: 30.04, lng: 31.23 }, { lat: 30.05, lng: 31.24 }, { lat: 30.06, lng: 31.25 }], 'CAR');
      assert.equal(m.isMock, false); assert.equal(m.meters.length, 3); assert.equal(requests.length, 1, 'one block of up to 50 points');
    } finally { process.env.OSRM_MATRIX_BLOCK = own; }
  });
  it('LOG-01: refuses a motorcycle or tuk-tuk on the car graph until approved, then labels the graph it used', async () => {
    const points = [{ lat: 30.04, lng: 31.23 }, { lat: 30.05, lng: 31.24 }], own = process.env.OSRM_ENDPOINTS;
    process.env.OSRM_ENDPOINTS = JSON.stringify({ CAR: url, MOTORCYCLE: { url, graph: 'CAR' }, TUKTUK: { url, graph: 'CAR' } });
    try {
      delete process.env.OSRM_SHARED_GRAPH_APPROVED;
      for (const vehicle of ['MOTORCYCLE', 'TUKTUK']) {
        await assert.rejects(new OsrmProvider().matrix(points, vehicle), /unavailable/, vehicle);
        await assert.rejects(new OsrmDirections().directions(points, vehicle), /unavailable/, vehicle);
      }
      assert.equal((await new OsrmProvider().matrix(points, 'CAR')).profile, 'osrm-car', 'the car keeps its own graph');
      process.env.OSRM_SHARED_GRAPH_APPROVED = 'MOTORCYCLE';
      assert.equal((await new OsrmProvider().matrix(points, 'MOTORCYCLE')).profile, 'osrm-car-graph-for-motorcycle');
      assert.equal((await new OsrmDirections().directions(points, 'MOTORCYCLE')).profile, 'osrm-car-graph-for-motorcycle');
      await assert.rejects(new OsrmProvider().matrix(points, 'TUKTUK'), /unavailable/, 'approval is per vehicle');
    } finally { process.env.OSRM_ENDPOINTS = own; delete process.env.OSRM_SHARED_GRAPH_APPROVED; }
  });
  it('draws an ordered road line, and refuses when geometry is off or the server answers no route', async () => {
    const points = [{ lat: 30.04, lng: 31.23 }, { lat: 30.05, lng: 31.24 }];
    const g = await new OsrmDirections().directions(points, 'CAR');
    assert.equal(g.meters, 1235); assert.equal(g.seconds, 151); assert.equal(g.provider, 'osrm-route'); assert.equal(g.isMock, false);
    await assert.rejects(new OsrmDirections().directions([{ lat: 30, lng: 0 }, { lat: 30.1, lng: 31 }], 'CAR'));
    process.env.ROUTE_GEOMETRY_ENABLED = 'false';
    await assert.rejects(new OsrmDirections().directions(points, 'CAR'));
    process.env.ROUTE_GEOMETRY_ENABLED = 'true';
  });
});

describe('Crash reports keep no personal data (F6e)', () => {
  it('scrubs numbers, emails, tokens and coordinates', () => {
    const text = scrub('Failed for +201001234567 (ahmed@example.com) Bearer abc.def-ghi token AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA at 30.044412,31.235712');
    for (const secret of ['201001234567', 'ahmed@example.com', 'abc.def-ghi', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '30.044412', '31.235712']) assert.ok(!text.includes(secret), secret);
    assert.match(text, /\[number\].*\[email\].*Bearer \[token\]/);
  });
});

describe('Retention purge (F8)', () => {
  const db = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL, log: [] });
  after(() => db.$disconnect());
  const run = env => promisify(execFile)(process.execPath, ['scripts/retention.mjs', ...(env.DRY ? ['--dry-run'] : [])], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, ...env }, windowsHide: true });
  it('deletes nothing for an unset period, says so, and only counts in its output', async () => {
    const env = Object.fromEntries(['RETENTION_PHARMACY_INVOICE_DAYS', 'RETENTION_RIDER_LOCATION_HOURS', 'RETENTION_CHAT_DAYS', 'RETENTION_SUPPORT_DAYS', 'RETENTION_RECEIPTS_DAYS', 'RETENTION_CHALLENGES_DAYS', 'RETENTION_JOIN_REQUESTS_DAYS', 'RETENTION_ANYTHING_RECEIPTS_DAYS', 'RETENTION_PARCEL_PHOTOS_DAYS', 'RETENTION_ORDER_PHOTOS_DAYS', 'RETENTION_CLINIC_DAYS'].map(k => [k, '']));
    const { stdout } = await run(env);
    assert.equal(stdout.match(/not set, nothing deleted/g).length, 11);
    for (const name of ['RETENTION_PHARMACY_INVOICE_DAYS', 'RETENTION_ANYTHING_RECEIPTS_DAYS', 'RETENTION_PARCEL_PHOTOS_DAYS', 'RETENTION_ORDER_PHOTOS_DAYS', 'RETENTION_CLINIC_DAYS']) assert.match(stdout, new RegExp(`${name}: not set, nothing deleted`));
  });
  it('refuses a malformed period, and clears old challenges when asked', async () => {
    await assert.rejects(run({ RETENTION_CHAT_DAYS: 'forever' }), e => /RETENTION_CHAT_DAYS must be/.test(e.stderr));
    for (const bad of ['0', '90.5', '3651']) await assert.rejects(run({ RETENTION_ANYTHING_RECEIPTS_DAYS: bad }), e => /RETENTION_ANYTHING_RECEIPTS_DAYS must be a whole number from 1 to 3650/.test(e.stderr), bad);
    await assert.rejects(run({ RETENTION_PARCEL_PHOTOS_DAYS: 'ninety' }), e => /RETENTION_PARCEL_PHOTOS_DAYS must be/.test(e.stderr));
    const old = await db.identityChallenge.create({ data: { purpose: 'SIGN_UP', phone: '+201000000009', codeHash: 'a'.repeat(64), expiresAt: new Date(Date.now() - 39 * 86_400_000), createdAt: new Date(Date.now() - 40 * 86_400_000) } });
    const dry = await run({ RETENTION_CHALLENGES_DAYS: '30', DRY: '1' });
    assert.match(dry.stdout, /dry run/); assert.ok(await db.identityChallenge.findUnique({ where: { id: old.id } }));
    const { stdout } = await run({ RETENTION_CHALLENGES_DAYS: '30' });
    assert.match(stdout, /RETENTION_CHALLENGES_DAYS=30 days: \d+ rows/);
    assert.equal(await db.identityChallenge.findUnique({ where: { id: old.id } }), null);
    assert.ok(!stdout.includes('+2010'), 'no personal data in the output');
  });
  it('runs one purge at a time: a second run, while the first holds the lock, deletes nothing', async () => {
    const lock = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL, log: [] });
    try {
      await lock.$queryRaw`SELECT pg_advisory_lock(hashtextextended('tayarak:retention', 0))::text AS locked`;
      assert.match((await run({ RETENTION_CHALLENGES_DAYS: '30' })).stdout, /holds the lock; nothing deleted/);
    } finally { await lock.$disconnect(); }
    assert.match((await run({ RETENTION_CHALLENGES_DAYS: '30' })).stdout, /RETENTION_CHALLENGES_DAYS=30 days/);
  });
  it('tells the health page only about a complete purge: not a dry run, nor a run in which a category failed', async () => {
    const beat = () => db.serviceHeartbeat.findUnique({ where: { name: 'retention' } });
    await db.serviceHeartbeat.deleteMany({ where: { name: 'retention' } });
    await run({ RETENTION_CHALLENGES_DAYS: '30', DRY: '1' }); assert.equal(await beat(), null, 'a dry run deleted nothing');
    await assert.rejects(run({ RETENTION_CHALLENGES_DAYS: '30', RETENTION_CHAT_DAYS: 'thirty' }), e => e.code === 1); assert.equal(await beat(), null, 'chat was not purged');
    await run({ RETENTION_CHALLENGES_DAYS: '30' }); const done = await beat(); assert.ok(done);
    await assert.rejects(run({ RETENTION_CHAT_DAYS: 'thirty' })); assert.deepEqual((await beat()).at, done.at, 'the page keeps the time of the last complete one');
  });
});

describe('settings left empty by compose', () => {
});
