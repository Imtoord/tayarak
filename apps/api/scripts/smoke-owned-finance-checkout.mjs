import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const file = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.local/owned-finance-lab.json');
const meta = JSON.parse(await readFile(file, 'utf8')), origin = new URL(meta.apiOrigin);
assert.equal(meta.mode, 'SYNTHETIC_OWNED_FINANCE_SCHEMA_ONLY');
assert.equal(meta.providerSending, false);
assert.equal(origin.protocol, 'http:'); assert.equal(origin.hostname, '127.0.0.1'); assert.equal(origin.origin, meta.apiOrigin);
assert.match(meta.schema, /^tayarak_finance_demo_[a-f0-9]{24}$/); assert.match(meta.runId, /^[a-f0-9-]{36}$/);
let checks = 0;
const status = await fetch(origin.origin + '/__owned-finance-lab/status', { headers: { 'x-demo-control': meta.runId }, signal: AbortSignal.timeout(3000) });
assert.equal(status.status, 200); const ready = await status.json(); assert.equal(ready.runId, meta.runId); assert.equal(ready.schema, meta.schema); assert.equal(ready.ready, true); assert.equal(ready.providerSending, false); checks++;
async function request(token, path, method = 'GET', body, key = randomUUID(), expected = 200) {
  const r = await fetch(origin.origin + '/api/' + path, { method, headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json', 'Idempotency-Key': key,
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) });
  assert.equal(r.status, expected, `Owned checkout smoke rejected ${method} ${path.split('?')[0]}`); checks++;
  return r.json();
}
async function login(kind) { return (await request(null, 'auth/login', 'POST', meta.credentials[kind])).accessToken; }
const customer = await login('customer'), merchant = await login('merchant'), finance = await login('finance');
const cart = await request(customer, 'cart'); assert.equal(cart.items.length, 2);
const capabilities = await request(customer, 'customer/sandbox-journey/capabilities'); assert.equal(capabilities.quoteEnabled, true); assert.equal(capabilities.checkoutEnabled, false); assert.equal(capabilities.sandboxCheckoutEnabled, true); assert.equal(capabilities.configuredVehicles.length, 4);
const quote = await request(customer, 'customer/sandbox-journey/quotes', 'POST', {
  cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'نقطة تجريبية أ • عنوان مصطنع للتجربة فقط', destinationLat: 27.008, destinationLng: 31.008, locationConsent: true,
}, undefined, 201);
const reviewPath = `customer/sandbox-journey/checkout-review?quoteId=${quote.id}`;
const review = await request(customer, reviewPath); assert.equal(review.branches.length, 2); assert.equal(review.realCheckoutEnabled, false); assert.equal(review.verifiedFunds, false);
assert.equal(review.quote.grandTotalPiasters, quote.grandTotalPiasters);
await request(null, reviewPath, 'GET', undefined, undefined, 401);
await request(merchant, reviewPath, 'GET', undefined, undefined, 403);
const body = { cartVersion: cart.version, quoteId: quote.id, reviewVersion: review.reviewVersion, termsVersion: review.termsVersion, consent: true,
  branches: review.branches.map((b, i) => ({ branchId: b.branchId, mode: review.options[i].mode, rail: review.options[i].rail, expectedGoodsPiasters: b.goodsPiasters })) };
const key = randomUUID();
await request(customer, 'customer/sandbox-journey/checkout', 'POST', { ...body, grandTotalPiasters: 1 }, key, 400);
await request(customer, 'customer/sandbox-journey/checkout', 'POST', { ...body, branches: body.branches.slice(1) }, key, 409);
const order = await request(customer, 'customer/sandbox-journey/checkout', 'POST', body, key, 201);
assert.equal(order.sandboxOrderCreated, true); assert.equal(order.isSandbox, true); assert.equal(order.fundingConsents.length, 2);
assert.equal(order.providerRequestSent, false); assert.equal(order.verifiedFunds, false); assert.equal(order.realCheckoutEnabled, false);
assert.equal(order.deliveryQuote.grandTotalPiasters, quote.grandTotalPiasters);
assert.deepEqual(await request(customer, 'customer/sandbox-journey/checkout', 'POST', body, key, 201), order);
const alternate = review.options[3];
await request(customer, 'customer/sandbox-journey/checkout', 'POST', { ...body, branches: body.branches.map((b, i) => i ? b : { ...b, mode: alternate.mode, rail: alternate.rail }) }, key, 409);
await request(customer, 'customer/sandbox-journey/checkout', 'POST', body, undefined, 409);
assert.equal((await request(customer, 'orders?limit=20')).items.length, 2);
for (const consent of order.fundingConsents) {
  const arrangement = await request(customer, `vendor-orders/${consent.vendorOrderId}/funding-arrangement`);
  assert.equal(arrangement.intent.id, consent.intentId); assert.equal(arrangement.intent.consent.rail, consent.rail);
  assert.equal(arrangement.transfersEnabled, false);
  const ledger = await request(finance, `finance/arrangements/${consent.intentId}`);
  assert.deepEqual(ledger.journals, []); assert.equal(ledger.intent.transferCount, 0);
  assert.equal(ledger.intent.financiallyComplete, false); assert.equal(ledger.intent.feeSettlement, 'NOT_IMPLEMENTED');
}
console.log(`PASS: ${checks} running owned-finance checkout checks; two branch consents, exact retry, no transfer/journal or live checkout. Stop only this lab with stop-owned-finance-lab.mjs.`);
