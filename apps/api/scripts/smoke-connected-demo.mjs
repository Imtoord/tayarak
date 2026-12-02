import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Only random synthetic local credentials, never an arbitrary target/account.
const meta = JSON.parse(await readFile(resolve(dirname(fileURLToPath(import.meta.url)), '../../../.local/connected-demo.json'), 'utf8'));
assert.equal(meta.mode, 'SYNTHETIC_TEST_DATABASE_ONLY');
const origin = new URL(meta.apiOrigin);
assert.equal(origin.protocol, 'http:'); assert.equal(origin.hostname, '127.0.0.1');
const target = 'http://127.0.0.1:3002'; // dedicated built Next smoke process
const status = await fetch(`${origin.origin}/__synthetic-demo/status`, { headers: { 'x-demo-control': meta.runId } });
assert.equal(status.status, 200); assert.equal((await status.json()).runId, meta.runId);
const tokens = new Map(); let checks = 0;
async function request(role, path, method = 'GET', body, key = randomUUID(), expected = 200) {
  const send = () => fetch(`${target}/api/${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(15000), headers: { ...(tokens.has(role) ? { Authorization: `Bearer ${tokens.get(role)}` } : {}), 'Content-Type': 'application/json', 'Idempotency-Key': key }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  let response = await send();
  // The synthetic consented location timer may change operationVersion between
  // the route's two authority checks. Only this exact safe GET conflict permits
  // one fresh read; money/mutations and other errors are never retried here.
  if (method === 'GET' && path === 'rider/route' && response.status === 409) {
    assert.equal((await response.json()).message, 'Route or permissions changed; reload'); checks++;
    response = await send();
  }
  assert.equal(response.status, expected, `${method} API returned unexpected status`); checks++;
  return response.status === 204 ? null : response.json();
}
try {
  for (const path of ['/', '/merchant', '/operations', '/support', '/finance']) { const page = await fetch(target + path); assert.equal(page.status, 200); assert.ok((await page.text()).includes('طيارك')); checks++; }
  await request(null, 'auth/me', 'GET', undefined, undefined, 401);
  for (const role of ['customer', 'rider', 'merchant', 'admin']) {
    const session = await request(role, 'auth/login', 'POST', meta.credentials[role]);
    tokens.set(role, session.accessToken);
    const me = await request(role, 'auth/me'); assert.equal(me.role, role.toUpperCase());
  }
  await request('admin',`finance/arrangements?regionId=${meta.regionId}`,'GET',undefined,undefined,503);
  for (const role of ['rider','merchant']) {
    assert.deepEqual(await request(role,'custody-capabilities'), {
      protocolVersion:1,isSandboxOnly:true,role:role.toUpperCase(),historyEnabled:false,
      merchantDeclarationEnabled:false,riderAcknowledgementEnabled:false,
      realCustodyEnabled:false,financialMovement:false,providerRequestSent:false,
    });
  }
  await request('customer','finance/arrangements/disabled-claims/claims','GET',undefined,undefined,503);
  await request('rider','finance/rider/arrangements','GET',undefined,undefined,503);
  await request('rider','rider/custody-history-targets','GET',undefined,undefined,503);
  await request('merchant','finance/claims/disabled-claim/acknowledgement','POST',{},undefined,503);
  await request('rider','finance/claims/disabled-claim/acknowledgement','POST',{},undefined,503);
  await request('admin','finance/claims/disabled-claim/acknowledgement','POST',{},undefined,503);
  await request('admin','finance/arrangements/disabled-intent/instructions','GET',undefined,undefined,503);
  await request('admin','finance/arrangements/disabled-intent/instructions','POST',{},undefined,503);
  await request('admin','finance/instructions/disabled-instruction/review','POST',{},undefined,503);
  await request('admin','finance/instructions/disabled-instruction/start-attempt','POST',{},undefined,503);
  await request('admin','finance/attempts/disabled-attempt/observations','GET',undefined,undefined,503);
  await request('admin','finance/attempts/disabled-attempt/observations','POST',{},undefined,503);
  await request('admin','finance/attempts/disabled-attempt/posting-assessment','GET',undefined,undefined,503);
  await request('admin','finance/attempts/disabled-attempt/sandbox-completion','POST',{},undefined,503);
  await request('admin','finance/arrangements/disabled-intent/review-history','GET',undefined,undefined,503);
  await request('admin','finance/arrangements/disabled-intent/review-history','POST',{},undefined,503);
  await request('merchant','finance/beneficiary/attempts?vendorOrderId=disabled-vendor','GET',undefined,undefined,503);
  await request('rider','finance/beneficiary/attempts','GET',undefined,undefined,503);
  await request('merchant','finance/beneficiary/attempts/disabled-attempt','GET',undefined,undefined,503);
  await request('rider','finance/beneficiary/attempts/disabled-attempt/acknowledgement','POST',{},undefined,503);
  await request('admin','finance/claims/disabled-claim/sandbox-confirmation','POST',{},undefined,503);
  await request('customer','finance/arrangements/disabled-claims/claims','POST',{},undefined,503);
  const orders = await request('customer', 'orders?limit=20'); assert.equal(orders.items.length, 1); const order = orders.items[0]; assert.equal(order.isSandbox, true);
  await request('rider',`rider/orders/${order.id}/sandbox-pickup-readiness`,'GET',undefined,undefined,503);
  await request('rider',`rider/orders/${order.id}/sandbox-delivery`,'GET',undefined,undefined,503);
  await request('customer',`customer/orders/${order.id}/sandbox-delivery`,'GET',undefined,undefined,503);
  await request('rider',`rider/orders/${order.id}/sandbox-delivery-declaration`,'POST',{},undefined,503);
  await request('customer',`customer/orders/${order.id}/sandbox-delivery-acknowledgement`,'POST',{},undefined,503);
  await request('rider',`rider/orders/${order.id}/sandbox-delivery-completion`,'GET',undefined,undefined,503);
  await request('customer',`customer/orders/${order.id}/sandbox-delivery-completion`,'GET',undefined,undefined,503);
  await request('customer',`customer/orders/${order.id}/sandbox-delivery-completion`,'POST',{},undefined,503);
  for (const role of ['customer','rider']) { const caps=await request(role,'delivery-capabilities');assert.equal(caps.historyEnabled,false);assert.equal(caps.completionHistoryEnabled,false);assert.equal(caps.riderDeclarationEnabled,false);assert.equal(caps.customerCompletionEnabled,false);assert.equal(caps.physicalDeliveryVerified,false);assert.equal(caps.financialMovement,false); }
  await request('rider','rider/delivery-history-targets','GET',undefined,undefined,503);
  const suborders = await request('merchant', 'vendor-orders?limit=20'); assert.equal(suborders.items.length, 1); const child = suborders.items[0];
  await request('rider',`rider/vendor-orders/${child.id}/sandbox-custody`,'GET',undefined,undefined,503);
  await request('merchant',`vendor-orders/${child.id}/sandbox-custody`,'GET',undefined,undefined,503);
  await request('rider',`rider/vendor-orders/${child.id}/sandbox-pickup-acknowledgement`,'GET',undefined,undefined,503);
  await request('rider',`rider/vendor-orders/${child.id}/sandbox-pickup-acknowledgement`,'POST',{},undefined,503);
  await request('merchant',`vendor-orders/${child.id}/sandbox-custody-declaration`,'GET',undefined,undefined,503);
  await request('merchant',`vendor-orders/${child.id}/sandbox-custody-declaration`,'POST',{},undefined,503);
  let previewCart=await request('customer','cart');const previewProducts=await request('customer',`branches/${child.branchId}/products`);assert.ok(previewCart.id&&previewProducts.length);
  previewCart=await request('customer',`cart/items/${previewProducts[0].id}`,'PUT',{qty:1,expectedVersion:previewCart.version});
  const capabilities=await request('customer','customer/sandbox-journey/capabilities');assert.equal(capabilities.isSandbox,true);assert.equal(capabilities.quoteEnabled,true);assert.equal(capabilities.checkoutEnabled,false);assert.equal(capabilities.sandboxCheckoutEnabled,false);assert.equal(capabilities.cartVersion,previewCart.version);assert.deepEqual(capabilities.configuredVehicles,['MOTORCYCLE']);
  const previewBody={cartVersion:previewCart.version,vehicleType:'MOTORCYCLE',destinationText:'نقطة مصطنعة لعرض السعر فقط',destinationLat:27.01,destinationLng:31.01,locationConsent:true},previewKey=randomUUID(),preview=await request('customer','customer/sandbox-journey/quotes','POST',previewBody,previewKey,201);
  assert.equal(preview.isMock,true);assert.equal(preview.isSandbox,true);assert.equal(preview.currency,'EGP');assert.equal(preview.grandTotalPiasters,preview.productsTotalPiasters+preview.deliveryFeePiasters);assert.equal(preview.checkoutEnabled,false);assert.equal(preview.finalCheckoutAvailable,false);
  assert.deepEqual(await request('customer','customer/sandbox-journey/quotes','POST',previewBody,previewKey,201),preview);
  await request('customer',`customer/sandbox-journey/checkout-review?quoteId=${preview.id}`,'GET',undefined,undefined,503);
  await request('customer','customer/sandbox-journey/checkout','POST',{},undefined,503);
  await request('customer','customer/sandbox-journey/quotes','POST',{...previewBody,grandTotalPiasters:1},undefined,400);await request('merchant','customer/sandbox-journey/capabilities','GET',undefined,undefined,403);assert.equal((await request('customer','orders?limit=20')).items.length,1);
  await request('merchant',`vendor-orders/${child.id}/funding-claims`,'GET',undefined,undefined,503);
  await request('customer',`vendor-orders/${child.id}/funding-arrangement`,'GET',undefined,undefined,503);
  await request('customer',`vendor-orders/${child.id}/funding-arrangement`,'POST',{},undefined,503);
  const route = await request('rider', 'rider/route'); assert.equal(route.route.mode, 'SANDBOX'); assert.equal(route.route.stops.length, 3);
  const chat = `orders/${order.id}/chat/rider`, key = randomUUID();
  const sent = await request('customer', chat, 'POST', { text: 'Synthetic customer test message' }, key, 201);
  const replay = await request('customer', chat, 'POST', { text: 'Synthetic customer test message' }, key, 201); assert.equal(replay.id, sent.id);
  await request('rider', chat, 'POST', { text: 'Synthetic rider reply' }, undefined, 201);
  const history = await request('customer', chat); assert.equal(history.items.length, 2); assert.equal(history.unreadCount, 1); assert.ok(history.items.every(item => item.senderId === undefined && typeof item.createdAtCairo === 'string'));
  const workNotices=await request('rider','notifications'); assert.ok(workNotices.items.some(n=>n.kind==='DISPATCH_OFFERED'&&n.resourceType==='RIDER_WORK')); const notices={items:workNotices.items.filter(n=>n.kind==='CHAT_MESSAGE')};assert.equal(notices.items.length,1);assert.equal(notices.items[0].body,undefined);assert.ok(workNotices.items.every(n=>!('destinationText' in n)&&!('latitude' in n)&&!('phone' in n)));
  const pendingWork=workNotices.items.find(n=>n.kind==='DISPATCH_OFFERED'&&n.orderId!==order.id);assert.ok(pendingWork);
  const own=(await request('rider','rider/self')).offers.find(offer=>offer.job.orderId===pendingWork.orderId);assert.ok(own);
  await request('rider',`dispatch/offers/${own.id}/reject`,'POST',{reason:'Synthetic admin assistance smoke'},undefined,201);
  const assistance=(await request('admin','notifications')).items.find(n=>n.kind==='ADMIN_ASSISTANCE'&&n.orderId===pendingWork.orderId);assert.ok(assistance);assert.equal(assistance.resourceType,'ADMIN_DISPATCH');assert.equal(assistance.regionId,meta.regionId);
  const dispatchJob=await request('admin',`admin/dispatch/jobs/${assistance.channel}`);assert.equal(dispatchJob.order.isSandbox,true);assert.equal(dispatchJob.events,undefined);assert.equal(dispatchJob.reason,undefined);
  await request('merchant',`admin/dispatch/jobs/${dispatchJob.id}`,'GET',undefined,undefined,403);
  const adminBody={riderId:'',expectedVersion:dispatchJob.version,reason:'Synthetic scoped manual offer'};
  // Route DTO deliberately does not expose rider IDs; resolve the admin-scoped list.
  const people=await request('admin',`admin/riders?regionId=${meta.regionId}`);assert.equal(people.length,1);adminBody.riderId=people[0].id;
  const offerKey=randomUUID(),manual=await request('admin',`admin/dispatch/jobs/${dispatchJob.id}/manual-assign`,'POST',adminBody,offerKey,201);assert.equal(manual.requiresRiderAcceptance,true);
  assert.deepEqual(await request('admin',`admin/dispatch/jobs/${dispatchJob.id}/manual-assign`,'POST',adminBody,offerKey,201),manual);
  await request('admin',`admin/dispatch/jobs/${dispatchJob.id}/manual-assign`,'POST',adminBody,undefined,409);
  assert.equal((await request('rider','rider/self')).activeMasterOrderCount,1);
  await request('merchant',`notifications/${notices.items[0].id}/read`,'POST',undefined,undefined,404);
  await request('rider',`notifications/${notices.items[0].id}/read`,'POST',undefined,undefined,201);
  await request('customer',`${chat}/block`,'POST',{blocked:true},undefined,201);
  await request('rider',chat,'POST',{text:'Synthetic blocked attempt'},undefined,409);
  await request('customer',`${chat}/block`,'POST',{blocked:false},undefined,201);
  const report=await request('rider',`${chat}/reports`,'POST',{messageId:sent.id,reason:'Synthetic report smoke check'},undefined,201);
  assert.equal((await request('admin',`chat-reports?regionId=${meta.regionId}`)).items[0].id,report.id);
  assert.equal((await request('admin',`chat-reports/${report.id}`)).message.body,'Synthetic customer test message');
  await request('admin',`chat-reports/${report.id}`,'POST',{status:'PAUSED',expectedVersion:0,reason:'Synthetic scoped pause'},undefined,201);
  await request('customer',chat,'POST',{text:'Synthetic moderated attempt'},undefined,409);
  await request('admin',`chat-reports/${report.id}`,'POST',{status:'DISMISSED',expectedVersion:1,reason:'Synthetic scoped resolution'},undefined,201);
  await request('customer', `${chat}/read`, 'POST', { sequence: history.items.at(-1).sequence }, undefined, 201);
  assert.equal((await request('customer', chat)).unreadCount, 0);
  for (const role of ['merchant', 'admin']) await request(role, chat, 'GET', undefined, undefined, 404);
  const vendorChat = `vendor-orders/${child.id}/chat`;
  await request('merchant', vendorChat, 'POST', { text: 'Synthetic branch message' }, undefined, 201);
  const merchantHistory = await request('customer', `orders/${order.id}/chat/${child.id}`); assert.equal(merchantHistory.items.length, 1); assert.equal(merchantHistory.items[0].senderRole, 'MERCHANT');
  await request('rider', vendorChat, 'GET', undefined, undefined, 404);
  await request('customer', `orders/${order.id}/cancellation-requests`, 'POST', { reason: 'Synthetic smoke full-order cancellation' }, undefined, 201);
  assert.equal((await request('rider', 'rider/route')).geometryState, 'FROZEN');
  assert.equal((await request('merchant', 'vendor-orders?limit=20')).items[0].cancellationRequested, true);
  assert.ok((await request('rider','notifications')).items.some(n=>n.kind==='ORDER_CANCELLATION'&&n.resourceType==='RIDER_ROUTE'));
  assert.ok((await request('merchant','notifications')).items.some(n=>n.kind==='ORDER_CANCELLATION'&&n.resourceType==='VENDOR_ORDER'));
  const customerNotices=await request('customer','notifications');assert.ok(customerNotices.items.some(n=>n.kind==='ORDER_CANCELLATION'&&n.resourceType==='ORDER'));assert.ok(customerNotices.items.some(n=>n.kind==='ORDER_ASSIGNED'));
  console.log(`PASS: ${checks} running Next/API checks; synthetic participant chat, retry, scope, unread and cancellation. No live funds/GPS/providers.`);
} finally {
  for (const role of tokens.keys()) await request(role, 'auth/logout', 'POST', undefined, undefined, 204);
}
