import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { ApiError, WebSession } from '../src/app/web-session.mjs';
import { actionForms, cancellationPlan, caseStates, eventLabels, followUp, parseCase, parsePage, reasonLabels, RecoveryCommands, recoveryFigures } from '../src/app/recovery.mjs';
import { later, open, service } from './screen.mjs';

const flags = { isSandbox: true, financialMovement: false, refundRecorded: false, refundPromised: false };
const row = (change = {}) => ({ id: 'c1', orderId: 'o1', vendorOrderId: 'v1', origin: 'CANCELLATION', reason: 'ORDER_CANCELLED', state: 'WITH_RIDER', version: 1, items: [{ name: 'x', qty: 1 }], goodsPiasters: 5, events: [{ version: 1, kind: 'OPENED', state: 'WITH_RIDER' }], actions: [], ...flags, ...change });
const fake = replies => { const calls = []; return { revision: 1, calls, request: async (path, options) => { calls.push({ path, ...options }); const next = replies.shift(); if (next instanceof Error) throw next; return next; } }; };

it('refuses malformed history and any response that claims money moved', () => {
  assert.equal(parseCase(row()).state, 'WITH_RIDER');
  for (const bad of [{ refundRecorded: true }, { financialMovement: true }, { isSandbox: false }, { state: 'PAID' }, { version: 2 }, { events: [] }, { goodsPiasters: -1 }, { id: '../x' }, { events: [{ version: 2, kind: 'OPENED', state: 'WITH_RIDER' }] }]) assert.throws(() => parseCase(row(bad)), ApiError, JSON.stringify(bad));
  assert.throws(() => parsePage({ items: [], nextBefore: null }, parseCase), ApiError);
  assert.deepEqual(parsePage({ items: [], nextBefore: null, ...flags }, parseCase), { items: [], nextBefore: null });
});
it('has Arabic wording for every state, reason and step the portal can show', () => {
  for (const map of [caseStates, reasonLabels, eventLabels, actionForms]) for (const value of Object.values(map)) assert.match(typeof value === 'string' ? value : value.label, /[؀-ۿ]/);
  for (const action of Object.keys(actionForms)) assert.ok(eventLabels[action], action);
  for (const form of Object.values(actionForms)) for (const reason of form.reasons ?? []) assert.ok(reasonLabels[reason]);
});
it('previews the exact branch effects before and after delivery', () => {
  const branches = ['PENDING', 'READY', 'PICKED_UP'].map(status => ({ status, returnCaseId: null }));
  assert.deepEqual(cancellationPlan({ orderStatus: 'CANCELLATION_REQUESTED', branches }), { delivered: false, collected: 1, stopped: 2, returns: 1 });
  assert.deepEqual(cancellationPlan({ orderStatus: 'CANCELLATION_REQUESTED', branches: [{ vendorOrderId: 'a', status: 'READY' }, { vendorOrderId: 'b', status: 'READY' }] }, { a: true, b: false }), { delivered: false, collected: 1, stopped: 1, returns: 1 });
  assert.equal(cancellationPlan({ orderStatus: 'DELIVERED', branches: [{ status: 'DELIVERED', returnCaseId: null }, { status: 'DELIVERED', returnCaseId: 'x' }] }).returns, 1);
});
it('keeps the same body and key while the outcome is unknown and never sends a second step', async () => {
  let keys = 0; const session = fake([new ApiError(0, 'offline'), new ApiError(503, 'withheld'), { id: 'c1', ...flags }]), commands = new RecoveryCommands(session, () => `key-${++keys}`);
  const body = { expectedVersion: 1 };
  await assert.rejects(commands.send('a/b', body)); body.expectedVersion = 9; await assert.rejects(commands.send('a/c', {}), /مش مؤكدة/); await assert.rejects(commands.retry()); await commands.retry();
  assert.equal(commands.pending, null); assert.equal(keys, 1); assert.equal(session.calls.length, 3); for (const call of session.calls) assert.deepEqual([call.path, call.key, call.body.expectedVersion], ['a/b', 'key-1', 1]);
});
it('drops a command only after a definite refusal or a changed session', async () => {
  for (const status of [400, 401, 403, 404, 409]) { const commands = new RecoveryCommands(fake([new ApiError(status, 'no')])); await assert.rejects(commands.send('a', {})); assert.equal(commands.pending, null); }
  const session = fake([new ApiError(0, 'offline')]), commands = new RecoveryCommands(session); await assert.rejects(commands.send('a', {})); session.revision++; await assert.rejects(commands.retry(), e => e.status === 401); assert.equal(commands.pending, null); assert.equal(session.calls.length, 1);
  assert.ok(new WebSession(() => {}));
});

it('a busy server drops a command that was never lost, and keeps one whose earlier answer was', async () => {
  const busy = () => new ApiError(429, 'busy', true); let keys = 0;
  const first = new RecoveryCommands(fake([busy(), { id: 'c1', ...flags }]), () => `key-${++keys}`);
  await assert.rejects(first.send('a', {}), /busy/); assert.equal(first.pending, null); await first.send('a', {}); assert.equal(keys, 2, 'the next press is a step of its own');
  const session = fake([new ApiError(0, 'offline'), busy(), { id: 'c1', ...flags }]), lost = new RecoveryCommands(session, () => 'key');
  await assert.rejects(lost.send('a', {})); await assert.rejects(lost.retry(), error => error.status === 429 && /أكّد نفس الخطوة/.test(error.message) && !/مفيش حاجة اتسجلت/.test(error.message)); assert.ok(lost.pending);
  await lost.retry(); assert.equal(lost.pending, null); assert.deepEqual(session.calls.map(call => call.key), ['key', 'key', 'key']);
});
it('empties a form only once its step was recorded, and reads the rows again either way', async () => {
  const seen = [], after = { done: () => seen.push('done'), reload: async () => { seen.push('reload'); } };
  await followUp(after, true); assert.deepEqual(seen.splice(0), ['done', 'reload']);
  await followUp(after, false); assert.deepEqual(seen.splice(0), ['reload'], 'a refusal keeps what was typed');
  await followUp(after.reload, true); await followUp(after.reload, false); assert.deepEqual(seen, ['reload', 'reload']);
  await followUp(null, true); await followUp(null, false);
  // The refusal's own reason must stay on the screen, so a failed read after it says nothing; after a success it does.
  const offline = async () => { throw new ApiError(0, 'offline'); };
  await followUp(offline, false); await assert.rejects(followUp(offline, true), /offline/);
});
it('keeps a help request and a reply that were refused', () => {
  for (const [file, clears] of [['merchant/help/page.tsx', 'setWriting(false)'], ['support-thread.tsx', "setDraft('')"]]) {
    const source = readFileSync(new URL(`../src/app/${file}`, import.meta.url), 'utf8'), after = source.slice(source.indexOf('{ done: '), source.indexOf('reload: '));
    assert.ok(after.includes(clears), file);
  }
});

it('keeps a refused form for a new account, shop, branch, region, promotion or invitation campaign, and says why it was refused', async () => {
  const seen = [], after = { done: async () => { await null; seen.push('closed'); } };
  await followUp(after, false); assert.deepEqual(seen, []); await followUp(after, true); assert.deepEqual(seen, ['closed'], 'waited for');
  // Reading the list closes the open form, so for a new thing it belongs to a recorded step only.
  for (const [file, path] of [['accounts/page.tsx', "'admin/users'"], ['vendors/page.tsx', "'vendors'"], ['vendors/page.tsx', '`vendors/${vendor.id}/branches`'], ['regions/regions-services.tsx', "'regions'"], ['promotions/page.tsx', "'admin/promotions'"], ['referrals/page.tsx', "'admin/referral-campaigns'"]]) {
    const calls = readFileSync(new URL(`../src/app/${file}`, import.meta.url), 'utf8').split('desk.send(').slice(1).filter(call => call.startsWith(`${path},`));
    assert.equal(calls.length, 1, file); assert.match(calls[0].slice(0, 450), /\{ done: (\(\) => load\(\)|load) \}\)/, `${file} ${path}`);
  }
  for (const [file, message, text] of [['management/mutations.ts', 'Resource already exists', /متسجلة قبل كده/], ['identity/administration.ts', 'This email is already on another account', /على حساب تاني/], ['management/management.ts', 'Branch location is outside the region boundary', /بره حدود المنطقة/], ['promotions/promotions.ts', 'This code already exists in this region', /اختار كود تاني/]]) {
    assert.ok(readFileSync(new URL(`../../api/src/${file}`, import.meta.url), 'utf8').includes(`'${message}'`), message);
    await assert.rejects(new WebSession(async () => Response.json({ message }, { status: 409 })).request('admin/users', { method: 'POST', body: {}, public: true }), error => error.status === 409 && text.test(error.message), message);
  }
});

it('counts the tiles from the open rows: what waits for this reader and goods still with a Rider', () => {
  const requests = [{ canProcess: true }, { canProcess: false }];
  const cases = [{ state: 'WITH_RIDER', actions: [] }, { state: 'DISPUTED', actions: ['ADMIN_RESOLVED_RETURNED'] }, { state: 'AWAITING_MERCHANT', actions: [] }];
  assert.deepEqual(recoveryFigures(requests, cases), { cancellations: 2, cases: 3, mine: 2, withRider: 1 });
  assert.deepEqual(recoveryFigures([], []), { cancellations: 0, cases: 0, mine: 0, withRider: 0 });
});

const shops = ['main', 'river'].map((label, i) => ({ id: `v${i}`, category: 'GROCERY', name: 'Synthetic shop', branches: [{ id: `b${i}`, regionId: 'r1', label, readyInSeconds: null, isActive: true }] }));
const fails = (status, words) => () => { throw new ApiError(status, words); };

it('brings the answer of a refused or lost step into view, and never the failure of a read', async () => {
  let answer; const session = service((_path, { method }) => method === 'GET' ? shops : answer(), 'MERCHANT'), page = await open('app/merchant/opening.tsx', { session });
  assert.deepEqual(page.shown(), []);
  answer = fails(400, 'synthetic refusal'); await page.press('اقفل فرع main');
  assert.equal(page.shown().length, 1, 'refused'); assert.match(page.shown()[0], /synthetic refusal/);
  answer = fails(0, 'no signal'); await page.press('اقفل فرع main');
  assert.equal(page.shown().length, 2, 'lost'); assert.match(page.shown()[1], /no signal .*تأكيد نفس الخطوة/);
  await page.press('تأكيد نفس الخطوة'); assert.equal(page.shown().length, 3, 'lost again');
  answer = () => ({}); await page.press('تأكيد نفس الخطوة'); assert.equal(page.shown().length, 3, 'recorded');
  answer = fails(400, 'synthetic refusal'); await page.press('اقفل فرع main'); assert.equal(page.shown().length, 4);
  // The list is read again without anybody pressing anything, and fails.
  await page.change({ props: { session: service(fails(0, 'a read that failed'), 'MERCHANT') } });
  assert.match(page.words(), /a read that failed/); assert.equal(page.shown().length, 4, 'the page stays where the person is'); page.close();
});
it('a step that was recorded stays recorded on the page when the read after it fails', async () => {
  let reads = 0; const session = service((_path, { method }) => method === 'GET' && ++reads > 1 ? fails(0, 'a read that failed')() : method === 'GET' ? shops : {}, 'MERCHANT'), page = await open('app/merchant/opening.tsx', { session });
  await page.press('اقفل فرع main'); assert.match(page.words(), /الفرع قفل، ومش هتيجي طلبات جديدة/); assert.match(page.words(), /a read that failed/); assert.doesNotMatch(page.words(), /مش متأكدين/); page.close();
});
it('a step that does not start changes nothing: the running one keeps its words and its follow-up', async () => {
  const slow = later(), session = service((_path, { method }) => method === 'GET' ? shops : slow.promise, 'MERCHANT'), page = await open('app/merchant/opening.tsx', { session });
  // Two presses before the screen is drawn again: the time to prepare on one branch, then closing the other.
  await page.press('وقت تجهيز main'); await page.type('وقت التجهيز بالدقايق', '20'); const close = page.button('اقفل فرع river').props.onClick;
  const save = page.press('حفظ'); close(); await save;
  assert.deepEqual(session.calls.filter(call => call.method === 'PATCH').map(call => call.path), ['branches/b0/opening']);
  slow.done({}); await page.settle(); assert.match(page.words(), /وقت التجهيز اتحفظ/); assert.doesNotMatch(page.words(), /الفرع قفل/); page.close();
});
it('a step pressed while another one is not confirmed does not take its words', async () => {
  let answer = fails(0, 'no signal'); const session = service((_path, { method }) => method === 'GET' ? shops : answer(), 'MERCHANT'), page = await open('app/merchant/opening.tsx', { session });
  await page.press('وقت تجهيز main'); await page.type('وقت التجهيز بالدقايق', '20'); const close = page.button('اقفل فرع river').props.onClick; await page.press('حفظ');
  close(); await page.settle(); assert.equal(session.calls.filter(call => call.method === 'PATCH').length, 1); assert.match(page.words(), /أكدها الأول/);
  answer = () => ({}); await page.press('تأكيد نفس الخطوة'); assert.match(page.words(), /وقت التجهيز اتحفظ/); page.close();
});
