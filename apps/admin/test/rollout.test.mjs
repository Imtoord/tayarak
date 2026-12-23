import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { it } from 'node:test';
import ts from 'typescript';
import { canPause, closedReasons, closedText, parseRollout, serviceLabels, serviceOrder, stateLabel, switchAction } from '../src/app/rollout.mjs';
import { ApiError } from '../src/app/web-session.mjs';

const service = (name, extra = {}) => ({ service: name, open: false, closedBy: 'NOT_IN_SERVER_SETTINGS', serverOpen: false, switch: { enabled: true, reason: null, version: 0, updatedAt: null, updatedBy: null }, ...extra });
const body = () => ({ canSwitch: true, cacheSeconds: 5, regions: [{ id: 'r1', name: 'المنيا', slug: 'minya', isActive: true, paused: false, services: serviceOrder.map(s => service(s)) }] });

it('reads the rollout and refuses a broken answer', () => {
  const ok = body();
  ok.regions[0].services[0] = service('SHOP_ORDERS', { open: true, closedBy: null, serverOpen: true });
  ok.regions[0].services[2] = service('PARCELS', { closedBy: 'STAFF_SWITCH', serverOpen: true, switch: { enabled: false, reason: 'زحمة', version: 2, updatedAt: '2026-12-12T10:00:00.000Z', updatedBy: 'المدير' } });
  const parsed = parseRollout(ok);
  assert.equal(parsed.canSwitch, true); assert.equal(parsed.regions[0].services[0].open, true); assert.equal(parsed.regions[0].services[2].switch.reason, 'زحمة');
  const broken = [b => { b.canSwitch = 'yes'; }, b => { b.regions[0].services.pop(); }, b => { b.regions[0].services[0].service = 'TELEPORT'; }, b => { b.regions[0].services[0].closedBy = 'MADE_UP'; },
    b => { b.regions[0].services[0].open = true; }, b => { b.regions[0].services[0].switch.version = -1; }, b => { b.regions[0].services.reverse(); }, b => { delete b.cacheSeconds; }];
  for (const [n, mutate] of broken.entries()) { const b = body(); mutate(b); assert.throws(() => parseRollout(b), ApiError, String(n)); }
  assert.throws(() => parseRollout(null), ApiError);
});

it('can only close a service or lift its own lock, and says the settings still decide', () => {
  const on = parseRollout(body()).regions[0].services[0];
  assert.deepEqual([switchAction(on).enabled, switchAction(on).label], [false, 'اقفلها في المنطقة دي']);
  const locked = { ...on, switch: { ...on.switch, enabled: false, version: 1 } };
  assert.equal(switchAction(locked).enabled, true); assert.match(switchAction(locked).prompt, /إعدادات السيرفر/);
  assert.doesNotMatch(switchAction({ ...locked, serverOpen: true }).prompt, /إعدادات السيرفر/);
});

it('opens shop pickup from here, since it starts closed in every region', () => {
  const b = body();
  b.regions[0].services[5] = service('SHOP_PICKUP', { closedBy: 'STAFF_SWITCH', serverOpen: true, closedByDefault: true, switch: { enabled: false, reason: null, version: 0, updatedAt: null, updatedBy: null } });
  const row = parseRollout(b).regions[0].services[5];
  assert.equal(row.closedByDefault, true);
  assert.deepEqual([switchAction(row).enabled, switchAction(row).label], [true, 'افتحها في المنطقة دي']);
  assert.equal(closedText(row), 'مقفولة لحد ما المدير العام يفتحها من هنا.');
  const opened = { ...row, open: true, closedBy: null, switch: { ...row.switch, enabled: true, version: 1 } };
  assert.deepEqual([switchAction(opened).enabled, switchAction(opened).label], [false, 'اقفلها في المنطقة دي']);
  const closedAgain = { ...row, switch: { ...row.switch, version: 2 } };
  assert.equal(closedText(closedAgain), closedReasons.STAFF_SWITCH, 'closed again by staff reads like any other switch');
  assert.equal(parseRollout(body()).regions[0].services[0].closedByDefault, false);
  const broken = body(); broken.regions[0].services[5].closedByDefault = 'yes';
  assert.throws(() => parseRollout(broken), ApiError);
});

it('opens pharmacy chat from here too: closed by default, behind the chat setting', () => {
  const b = body();
  b.regions[0].services[6] = service('PHARMACY_CHAT', { closedBy: 'STAFF_SWITCH', serverOpen: true, closedByDefault: true, switch: { enabled: false, reason: null, version: 0, updatedAt: null, updatedBy: null } });
  const row = parseRollout(b).regions[0].services[6];
  assert.equal(row.service, 'PHARMACY_CHAT'); assert.equal(row.closedByDefault, true);
  assert.deepEqual([switchAction(row).enabled, switchAction(row).label], [true, 'افتحها في المنطقة دي']);
  assert.equal(closedText(row), 'مقفولة لحد ما المدير العام يفتحها من هنا.');
});

it('offers the pause of a region whenever there is something to stop or to resume, whatever happens to shop orders', () => {
  const region = change => { const b = body(); Object.assign(b.regions[0], { paused: change.paused ?? false }); for (const [i, name] of serviceOrder.entries()) if (change[name]) b.regions[0].services[i] = service(name, change[name]); return parseRollout(b).regions[0]; };
  const off = { closedBy: 'STAFF_SWITCH', serverOpen: true, switch: { enabled: false, reason: 'x', version: 1, updatedAt: null, updatedBy: null } }, held = { closedBy: 'REGION_PAUSED', serverOpen: true };
  assert.equal(canPause(region({ paused: true, SHOP_ORDERS: off, PARCELS: held })), true, 'paused, then shop orders switched off: it can still be resumed');
  assert.equal(canPause(region({ SHOP_ORDERS: off, PARCELS: { open: true, closedBy: null, serverOpen: true } })), true, 'parcels alone can be paused');
  assert.equal(canPause(region({})), false, 'the server settings open nothing here');
  assert.equal(canPause(region({ CHAT: { open: true, closedBy: null, serverOpen: true } })), false, 'a pause does not stop chat');
  assert.equal(canPause(region({ paused: true })), true, 'never a pause nobody can lift');
});

it('the pause button posts the change, then reads the services again in the same task', async t => {
  // One render of the real component with one-shot hooks: enough to press its button.
  const react = { useState: value => [value, () => {}], useRef: current => ({ current }), useCallback: f => f, useEffect: () => {} }, element = (type, props) => ({ type, props });
  const load = path => { const file = new URL(`../src/app/${path}`, import.meta.url), module = { exports: {} };
    new Function('require', 'module', 'exports', ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: 'commonjs', target: 'es2022', jsx: 'react-jsx' } }).outputText)(name => name === 'react' ? react : name === 'react/jsx-runtime' ? { jsx: element, jsxs: element }
      : name.endsWith('provider') ? { useT: () => text => text } : name.endsWith('ui') ? { Badge: 'badge' } : name.endsWith('portal-task') ? load('portal-task.ts') : createRequire(file)(name), module, module.exports);
    return module.exports; };
  const show = (region, extra) => load('regions/live-pause.tsx').default({ session: null, expired: () => {}, region, reload: async () => {}, ...extra }), parts = screen => [screen.props.children].flat(3);
  // The badge says whether anything new comes in, not only whether the region is paused.
  const says = change => { const b = body(); for (const [name, extra] of Object.entries(change)) b.regions[0].services[serviceOrder.indexOf(name)] = service(name, extra); return parts(show(parseRollout(b).regions[0])).find(node => node?.type === 'badge').props.children; };
  const off = { closedBy: 'STAFF_SWITCH', serverOpen: true, switch: { enabled: false, reason: 'x', version: 1, updatedAt: null, updatedBy: null } }, on = { open: true, closedBy: null, serverOpen: true };
  assert.deepEqual([says({ SHOP_ORDERS: off, CHAT: on }), says({ SHOP_ORDERS: off, PARCELS: on }), says({ SHOP_ORDERS: on })], ['مقفولة', 'شغالة', 'شغالة']);
  const b = body(); b.regions[0].paused = true;
  const calls = [], had = globalThis.window; globalThis.window = { prompt: () => ' خلصنا ' }; t.after(() => { if (had) globalThis.window = had; else delete globalThis.window; });
  const session = { request: async (path, { method, body: sent }) => { calls.push([method, path, sent]); } };
  const screen = show(parseRollout(b).regions[0], { session, expired: () => assert.fail(), reload: async () => { calls.push('reload'); } });
  assert.equal(parts(screen).find(node => node?.type === 'badge').props.children, 'موقوفة');
  const button = parts(screen).find(node => node?.type === 'button'); assert.equal(button.props.children, 'رجّع الطلبات الجديدة');
  button.props.onClick(); await new Promise(done => setImmediate(done));
  assert.deepEqual(calls, [['POST', 'live/regions/r1/pause', { paused: false, reason: 'خلصنا' }], 'reload']);
});

it('names the service another one depends on when that is what closed it', () => {
  for (const [name, parent] of [['SHOP_PICKUP', 'SHOP_ORDERS'], ['PHARMACY_CHAT', 'CHAT'], ['SHOP_CHAT', 'CHAT']]) {
    const b = body(), i = serviceOrder.indexOf(name);
    b.regions[0].services[i] = service(name, { closedBy: 'PARENT_CLOSED', serverOpen: true, closedByDefault: true });
    const row = parseRollout(b).regions[0].services[i];
    assert.ok(closedText(row).includes(`«${serviceLabels[parent].label}»`), closedText(row)); assert.equal(stateLabel(row).text, 'مقفولة');
  }
});

it('labels every state and closed reason', () => {
  assert.deepEqual(stateLabel({ open: true, closedBy: null }), { text: 'شغالة', tone: 'success' });
  assert.equal(stateLabel({ open: false, closedBy: 'STAFF_SWITCH' }).tone, 'danger');
  assert.equal(stateLabel({ open: false, closedBy: 'REGION_PAUSED' }).text, 'موقوفة مؤقتًا');
  for (const code of ['NOT_IN_SERVER_SETTINGS', 'SERVER_RULES_MISSING', 'REGION_INACTIVE', 'STAFF_SWITCH', 'PARENT_CLOSED', 'REGION_PAUSED']) assert.ok(closedReasons[code], code);
});
