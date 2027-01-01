import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Every route the server registers, read from the running application, so a new route is covered the day it is added.
// A route that answers without a session must be named here on purpose. (auth/refresh is open too; it answers 401 to an
// unknown refresh token.)
const open = `
GET /api/auth/google/options
GET /api/auth/rider/sign-up/options
GET /api/banner-images/:id
GET /api/clinic-images/:id
GET /api/health
GET /api/join/regions
GET /api/map/glyphs/:font/:range
GET /api/map/sprites/v4/:name
GET /api/map/tiles/:z/:x/:file
GET /api/product-images/:id
GET /api/ready
GET /api/shop-images/:id
POST /api/auth/account/deletion-by-password
POST /api/auth/activate
POST /api/auth/code/verify
POST /api/auth/customer/sign-up
POST /api/auth/customer/sign-up/code
POST /api/auth/email/recovery
POST /api/auth/email/recovery/code
POST /api/auth/email/verify
POST /api/auth/google
POST /api/auth/google/code
POST /api/auth/google/verify
POST /api/auth/login
POST /api/auth/login/second-step
POST /api/auth/recovery
POST /api/auth/recovery/code
POST /api/auth/rider/sign-up
POST /api/auth/rider/sign-up/code
POST /api/client-errors
POST /api/join
`.trim().split('\n');
let L, base, routes;

function registered(app) {
  const server = app.getHttpAdapter().getInstance(), found = [];
  for (const layer of (server.router ?? server._router).stack) if (layer.route) for (const method of Object.keys(layer.route.methods)) for (const path of [layer.route.path].flat()) if (path.startsWith('/api')) found.push(`${method.toUpperCase()} ${path}`);
  return [...new Set(found)].sort();
}
const url = path => base + path.replace(/:\w+/g, 'no-such-id').replace(/\*\w*/g, 'x');
const every = async (list, width, run) => { let i = 0; await Promise.all(Array.from({ length: width }, async () => { while (i < list.length) await run(list[i++]); })); };

describe('Who may call which route', { concurrency: false }, () => {
  before(async () => { L = await openRecoveryLab({ vendors: 1 }); base = await L.app.getUrl(); routes = registered(L.app); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });

  it('answers 401 without a session on every route that is not listed as open', async () => {
    assert.ok(routes.length > 400, `only ${routes.length} routes found`);
    const answered = [];
    await every(routes, 8, async route => {
      const [method, path] = route.split(' ');
      const r = await fetch(url(path), { method, headers: { 'Content-Type': 'application/json' }, ...(method === 'GET' ? {} : { body: '{}' }) }); await r.arrayBuffer();
      if (r.status !== 401) answered.push(route);
    });
    assert.deepEqual(answered.sort(), open.sort());
  });

  it('never lets a customer, a Rider or a shop read a staff route', async () => {
    const people = [await L.user('CUSTOMER'), await L.user('RIDER'), L.merchants[0]], read = [];
    const staff = routes.filter(r => r.startsWith('GET /api/admin') || r.startsWith('GET /api/support/'));
    assert.ok(staff.length > 40, `only ${staff.length} staff reads found`);
    for (const person of people) await every(staff, 8, async route => {
      const path = route.split(' ')[1].replace(/^\/api/, '').replace(/region\w*\/:\w+/, m => m.replace(/:\w+/, L.region.id)).replace(/:\w+/g, 'no-such-id');
      const r = await L.api(person, `${path}?regionId=${L.region.id}`); if (r.status < 400) read.push(`${person.role} ${route} ${r.status}`);
    });
    assert.deepEqual(read.sort(), []);
  });
});
