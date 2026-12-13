import 'reflect-metadata';
import '../dist/env.js';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppModule } from '../dist/app.module.js';
import { DispatchService } from '../dist/logistics/dispatch.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { DirectionsRouting } from '../dist/logistics/directions.js';
import { hashPassword, hashToken } from '../dist/identity/password.js';
import { clientOrigins } from '../dist/client-origins.js';
import { financeLabTarget, openOwnedFinanceSchema } from './owned-finance-schema.mjs';
import { ownedScenarioOptions } from './owned-scenario-options.mjs';

const {pickupScenario,deliveryScenario,vendors:scenarioVendorCount,vehicle:scenarioVehicle,freeRider}=ownedScenarioOptions(process.argv.slice(2));
const options = { allow: process.env.ALLOW_SYNTHETIC_FINANCE_LAB === 'true', developmentUrl: process.env.DATABASE_URL, testUrl: process.env.TEST_DATABASE_URL };
financeLabTarget(options); // No filesystem/database side effect before explicit gates.
const port = Number(process.env.FINANCE_LAB_PORT ?? 3003);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid finance lab port');
// Local demo video only. DEMO_MAP_ORIGIN="lat,lng" moves every synthetic point (default 27,31 as before).
// DEMO_OSRM_URL uses that OSRM server for real road times and the drawn road line instead of the synthetic matrix.
const [originLat, originLng] = (process.env.DEMO_MAP_ORIGIN ?? '27,31').split(',').map(Number);
if (![originLat, originLng].every(Number.isFinite) || Math.abs(originLat) > 90 || Math.abs(originLng) > 180) throw new Error('Invalid DEMO_MAP_ORIGIN');
const at = (dLat, dLng) => ({ lat: Math.round((originLat + dLat) * 1e6) / 1e6, lng: Math.round((originLng + dLng) * 1e6) / 1e6 });
const demoOsrm = process.env.DEMO_OSRM_URL ? new URL(process.env.DEMO_OSRM_URL).origin : null;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const file = resolve(root, '.local/owned-finance-lab.json'), runId = randomUUID();
let lab, db, app, cleanupPromise, markerOwned = false, ready = false, setupStage='owned-context';
const credentials = {}, tokens = new Map();
function cleanup() {
  // Every concurrent stop awaits the same cleanup before any process.exit.
  return cleanupPromise ??= (async () => {
    ready = false;
    if (app) await app.close();
    if (db) await db.$disconnect();
    if (lab) await lab.close();
    if (markerOwned) {
      const marker = JSON.parse(await readFile(file, 'utf8'));
      if (marker.runId !== runId) throw new Error('Finance lab marker changed; preserved for review');
      await unlink(file);
    }
  })();
}
async function actor(label, role, credentialName) {
  const password = randomBytes(24).toString('hex');
  const phone = '+1999' + String(BigInt('0x' + randomBytes(5).toString('hex'))).padStart(10, '0').slice(-10);
  const row = await db.user.create({ data: { phone, passwordHash: await hashPassword(password), passwordSetAt: new Date(), displayName: `${label} • تجريبي`, role } });
  credentials[credentialName] = { phone, password };
  const token = randomBytes(32).toString('base64url'); tokens.set(row.id, token);
  await db.authSession.create({ data: { userId: row.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } });
  return row;
}
async function api(actor, path, method = 'GET', body) {
  const result = await fetch(`http://127.0.0.1:${port}/api${path}`, { method,
    headers: { Authorization: `Bearer ${tokens.get(actor.id)}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(12000) });
  if (!result.ok) throw new Error(`Owned finance lab seed rejected (${result.status})`);
  return result.json();
}
try {
  await mkdir(resolve(root, '.local'), { recursive: true });
  await writeFile(file, JSON.stringify({ runId, mode: 'STARTING_OWNED_FINANCE_LAB' }), { flag: 'wx', mode: 0o600 }); markerOwned = true;
  lab = await openOwnedFinanceSchema(options);
  process.env.DATABASE_URL = lab.databaseUrl;
  process.env.NODE_ENV = 'test';
  for (const name of ['PHASE2_TEST_CHECKOUT', 'FINANCE_SANDBOX_ENABLED', 'FINANCE_SANDBOX_WRITES_ENABLED', 'CUSTOMER_SANDBOX_JOURNEY_ENABLED', 'CUSTOMER_SANDBOX_CHECKOUT_ENABLED']) process.env[name] = 'true';
  for (const name of ['FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED', 'FINANCE_SANDBOX_OUTGOING_ENABLED', 'DISPATCH_WORKER_ENABLED', 'LOGISTICS_DISPATCH_ENABLED', 'ROUTE_GEOMETRY_ENABLED']) process.env[name] = 'false';
  for (const name of ['SANDBOX_CUSTODY_HISTORY_ENABLED','SANDBOX_CUSTODY_DECLARATIONS_ENABLED','SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED']) process.env[name]=String(pickupScenario);
  for (const name of ['SANDBOX_DELIVERY_STATEMENTS_ENABLED','SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED','SANDBOX_DELIVERY_COMPLETION_ENABLED','SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED','SANDBOX_SETTLEMENTS_ENABLED','SANDBOX_SETTLEMENTS_WRITES_ENABLED'])process.env[name]=String(deliveryScenario);
  for (const name of ['SANDBOX_RECOVERY_ENABLED','SANDBOX_RECOVERY_WRITES_ENABLED','CHAT_SANDBOX_ENABLED']) process.env[name]=String(pickupScenario);
  process.env.SUPPORT_DESK_ENABLED = 'true';
  process.env.IDENTITY_SANDBOX_SMS_ENABLED = 'true';
  process.env.IDENTITY_MFA_KEY = randomBytes(32).toString('hex');
  process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY = '';
  process.env.GRAPHHOPPER_API_KEY = '';
  process.env.ROUTES_PROVIDER = 'disabled';
  db = new PrismaClient();
  app = await NestFactory.create(AppModule, { logger: false });
  app.get(RoadRouting).provider = { matrix: async (points, vehicle) => {
    const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 60));
    return { seconds, meters: seconds.map(row => row.map(n => n * 5)), provider: 'SYNTHETIC_FINANCE_LAB_NOT_ROADS', profile: `lab-${vehicle}`, isMock: true, obtainedAt: Date.now() };
  } };
  if (demoOsrm) {
    // Local demo video only: the drawn line follows real streets from OSRM between the synthetic points.
    // Times, prices and dispatch stay on the synthetic matrix above (ROUTES_PROVIDER stays disabled), so it is still marked mock.
    process.env.ROUTE_GEOMETRY_ENABLED = 'true';
    app.get(DirectionsRouting).provider = { directions: async (points, vehicle) => {
      const path = points.map(p => `${p.lng},${p.lat}`).join(';');
      const response = await fetch(`${demoOsrm}/route/v1/driving/${path}?overview=full&geometries=geojson&steps=false`, { signal: AbortSignal.timeout(10000), redirect: 'error' });
      const data = response.ok ? await response.json() : null;
      const route = data?.code === 'Ok' ? data.routes?.[0] : null;
      if (!route) throw new Error('demo line unavailable');
      return { coordinates: route.geometry.coordinates, snappedWaypoints: data.waypoints.map(w => w.location), meters: Math.max(1, Math.round(route.distance)), seconds: Math.max(1, Math.round(route.duration)), provider: 'OSRM_DEMO_LINE_SYNTHETIC_TIMES', profile: `lab-${vehicle}`, isMock: true, obtainedAt: Date.now() };
    } };
  }
  app.enableCors({ origin: clientOrigins('http://127.0.0.1:3000,http://localhost:3000,http://127.0.0.1:3002,http://localhost:3002,http://127.0.0.1:3100,http://localhost:3100'), credentials: false, allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'], exposedHeaders: ['Date'] });
  app.set('trust proxy', 'loopback');
  const server = app.getHttpAdapter().getInstance();
  server.get('/__owned-finance-lab/status', (request, response) => {
    if (request.headers['x-demo-control'] !== runId) return response.status(403).end();
    return response.json({ runId, schema: lab.schema, ready, mode: 'SYNTHETIC_OWNED_FINANCE_SCHEMA_ONLY', providerSending: false });
  });
  server.post('/__owned-finance-lab/stop', (request, response) => {
    if (request.headers['x-demo-control'] !== runId) return response.status(403).end();
    response.status(202).end();
    setTimeout(() => void cleanup().then(() => process.exit(0)).catch(() => { console.error('Finance lab cleanup requires ownership review; no broad reset attempted.'); process.exit(1); }), 50);
  });
  await app.listen(port, '127.0.0.1');
  const region = await db.region.create({ data: { name: 'مختبر مالي مصطنع • ليست خدمة حقيقية', slug: `owned-finance-${runId}` } });
  const admin = await actor('إدارة المختبر', 'ADMIN', 'admin'), customer = await actor('عميل المختبر', 'CUSTOMER', 'customer');
  const merchant = await actor('محل المختبر', 'MERCHANT', 'merchant');
  const finance = await actor('مراجع مالي', 'FINANCE', 'finance'), reviewer = await actor('مراجع مالي مستقل', 'FINANCE', 'independentFinance');
  const support = await actor('خدمة عملاء المختبر', 'SUPPORT', 'support'); await actor('إدارة عامة', 'SUPER_ADMIN', 'superAdmin');
  for (const row of [admin, finance, reviewer, support]) await db.regionMembership.create({ data: { userId: row.id, regionId: region.id } });
  setupStage='catalog-policy';
  const products = [];
  for (let i = 0; i < scenarioVendorCount; i++) {
    const vendor = await db.vendor.create({ data: { name: `محل مصطنع ${i + 1}`, category: 'GROCERY' } });
    const branch = await db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: region.id, label: vendor.name, addressText: 'عنوان مصطنع فقط', latitude: at(.002 + i * .002, 0).lat, longitude: at(0, .002 + i * .002).lng, readyInSeconds: 0 } });
    await db.branchMembership.create({ data: { userId: merchant.id, branchId: branch.id } });
    products.push(await db.product.create({ data: { branchId: branch.id, name: `منتج مصطنع ${i + 1} • مش للبيع`, pricePiasters: 101 + i * 100, stockQuantity: 100, isApproved: true, weightGrams: 100, volumeCm3: 100, cargoClass: 'GENERAL' } }));
  }
  // Original drawings made for this demo, so that the shop windows look like shop windows.
  for (const [i, product] of products.entries()) {
    const picture = await readFile(resolve(root, 'apps/api/scripts/demo-pictures', `${['bread', 'milk', 'vegetables', 'box'][i % 4]}.jpg`));
    const sent = await fetch(`http://127.0.0.1:${port}/api/products/${product.id}/image`, { method: 'POST', headers: { Authorization: `Bearer ${tokens.get(admin.id)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body: picture, signal: AbortSignal.timeout(12000) });
    if (!sent.ok) throw new Error(`Owned finance lab seed rejected (${sent.status})`);
  }
  // A demo town's worth of shops, so the storefronts and the basket can be judged on something that looks
  // like Dairut rather than «محل مصطنع 1». Pictures come from scripts/demo-catalogue-photos.py, which caches
  // them and records each Commons file page and licence; a shop without a picture is still seeded.
  let photoManifest = {};
  try { photoManifest = JSON.parse(await readFile(resolve(root, '.local/demo-catalogue-photos.json'), 'utf8')); } catch { photoManifest = {}; }
  const dairut = [
    { name: 'سوبر ماركت النور', category: 'GROCERY', products: [['أرز مصري ١ كجم', 4200, 'أرز', 'GROCERY-أرز-مصري-١-كجم'], ['سكر ١ كجم', 3800, 'بقالة', 'GROCERY-سكر-١-كجم'], ['زيت عباد الشمس ١ لتر', 9500, 'زيوت', 'GROCERY-زيت-عافية-١-لتر'], ['شاي ١٠٠ فتلة', 6500, 'مشروبات', 'GROCERY-شاي-لا-صورة'], ['لبن ١ لتر', 3400, 'ألبان', 'GROCERY-لبن-جهينة-١-لتر'], ['مكرونة إيتالية ٤٠٠ جم', 1800, 'بقالة', 'GROCERY-مكرونة-إيتالية-٤٠٠-جم']] },
    { name: 'كشري التحرير', category: 'RESTAURANT', hours: [14 * 60, 23 * 60], products: [['طبق كشري وسط', 4500, 'أطباق', 'RESTAURANT-طبق-كشري-وسط'], ['طبق كشري كبير', 6000, 'أطباق', 'RESTAURANT-طبق-كشري-كبير'], ['فول مدمس', 2500, 'أطباق', 'RESTAURANT-فول-مدمس'], ['طعمية ٤ حبات', 1500, 'مقبلات', 'RESTAURANT-طعمية-٤-حبات'], ['مكرونة بالبشاميل', 5500, 'أطباق', 'RESTAURANT-مكرونة-بالبشاميل'], ['عصير ليمون', 1200, 'مشروبات', 'RESTAURANT-عصير-ليمون']] },
    { name: 'صيدلية الجامعة', category: 'PHARMACY', products: [['باراسيتامول ٢٤ قرص', 4500, 'مسكنات', 'PHARMACY-بنادول-إكسترا-٢٤-قرص'], ['فيتامين سي ١٠٠٠ مجم', 8500, 'فيتامينات', 'PHARMACY-فيتامين-سي-١٠٠٠-مجم'], ['محلول ملح ٥٠٠ مل', 2000, 'مستلزمات', 'PHARMACY-محلول-ملح-٥٠٠-مل'], ['كمامات طبية ٥٠', 3500, 'مستلزمات', 'PHARMACY-كمامات-طبية-٥٠'], ['مطهر جروح ١٠٠ مل', 3000, 'مستلزمات', 'PHARMACY-مطهر-جروح-١٠٠-مل'], ['شاش طبي معقم', 1500, 'مستلزمات', 'PHARMACY-شاش-طبي-معقم']] },
    { name: 'مخبز أبو خالد', category: 'BAKERY', products: [['عيش بلدي ١٠ أرغفة', 1000, 'عيش', 'BAKERY-عيش-بلدي-١٠-أرغفة'], ['عيش فينو ٥ قطع', 1500, 'عيش', 'BAKERY-عيش-فينو-٥-قطع'], ['كرواسون بالشوكولاتة', 1200, 'حلويات', 'BAKERY-كرواسون-بالشوكولاتة'], ['كيك إسفنجي', 4000, 'حلويات', 'BAKERY-كيك-إسفنجي'], ['بيتزا صغيرة', 3500, 'معجنات', 'BAKERY-بيتزا-صغيرة'], ['فطيرة جبنة', 2500, 'معجنات', 'BAKERY-فطيرة-جبنة']] },
    { name: 'خضار وفاكهة ديروط', category: 'OTHER', products: [['طماطم ١ كجم', 1500, 'خضار', 'OTHER-طماطم-١-كجم'], ['بطاطس ١ كجم', 1200, 'خضار', 'OTHER-بطاطس-١-كجم'], ['بصل ١ كجم', 1000, 'خضار', 'OTHER-بصل-١-كجم'], ['برتقال ١ كجم', 1800, 'فاكهة', 'OTHER-برتقال-١-كجم'], ['مانجو ١ كجم', 4500, 'فاكهة', 'OTHER-مانجو-١-كجم'], ['موز ١ كجم', 2200, 'فاكهة', 'OTHER-موز-١-كجم']] },
  ];
  for (const [index, shop] of dairut.entries()) {
    const vendor = await db.vendor.create({ data: { name: shop.name, category: shop.category } });
    const branch = await db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: region.id, label: 'الفرع الرئيسي', addressText: 'شارع الجمهورية، ديروط', latitude: at(.004 + index * .001, 0).lat, longitude: at(0, .004 + index * .001).lng, readyInSeconds: 900 } });
    // One shop opens in the afternoon, so a morning run shows the header's closed line instead of only ever
    // proving the open case. Hours are Cairo wall-clock minutes, weekday 0 = Sunday.
    if (shop.hours) for (let weekday = 0; weekday < 7; weekday++) {
      await db.branchHours.create({ data: { branchId: branch.id, weekday, openMinute: shop.hours[0], closeMinute: shop.hours[1] } });
    }
    await db.branchMembership.create({ data: { userId: merchant.id, branchId: branch.id } });
    for (const [name, price, section, photoKey] of shop.products) {
      // The tea is seeded sold out, so the unavailable card and its disabled button are reachable in the lab.
      const soldOut = name === 'شاي ١٠٠ فتلة';
      const product = await db.product.create({ data: { branchId: branch.id, name, pricePiasters: price, section, stockQuantity: soldOut ? 0 : 25, isApproved: true, weightGrams: 500, volumeCm3: 500, cargoClass: 'GENERAL' } });
      const photo = photoManifest[photoKey];
      if (!photo) continue;
      try {
        const bytes = await readFile(resolve(root, photo.file));
        const sent = await fetch(`http://127.0.0.1:${port}/api/products/${product.id}/image`, { method: 'POST', headers: { Authorization: `Bearer ${tokens.get(admin.id)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body: bytes, signal: AbortSignal.timeout(12000) });
        if (!sent.ok) throw new Error(String(sent.status));
      } catch { /* a missing picture is not a reason to fail the lab */ }
    }
  }
  const policy = { expectedVersion: 0, maxOrders: 3, maxWeightGrams: 10000, maxVolumeCm3: 10000, cargoClasses: ['GENERAL'], incompatibleCargoPairs: [], maxCashPiasters: 100000, maxDetourSeconds: 3600, maxDetourBps: 10000, maxReadyWaitSeconds: 300, maxDeliverySeconds: 7200, offerTtlSeconds: 300, groupSize: 2, quoteTtlSeconds: 300, locationMaxAgeSeconds: 300, routeMaxAgeSeconds: 300, reason: 'Synthetic lab policy only' };
  for (const vehicle of ['BICYCLE', 'MOTORCYCLE', 'TUKTUK', 'CAR']) {
    await api(admin, `/admin/regions/${region.id}/vehicles/${vehicle}/policy`, 'PUT', policy);
    await api(admin, `/admin/regions/${region.id}/vehicles/${vehicle}/tariffs`, 'POST', { basePiasters: 1000, perStartedKmPiasters: 100, extraPickupPiasters: 100, minPiasters: 1000, commissionBps: 2000, reason: 'Synthetic lab prices only' });
  }
  if (pickupScenario) await api(admin, `/admin/regions/${region.id}/return-policy`, 'PUT', { expectedVersion: 0, windowHours: 48, changedMindCategories: ['GROCERY'], reason: 'Synthetic lab policy only' });
  let cart = await api(customer, '/cart', 'POST', { regionId: region.id });
  for (const p of products) cart = await api(customer, `/cart/items/${p.id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
  const destination = { destinationText: 'نقطة تجريبية أ • عنوان مصطنع للتجربة فقط', destinationLat: at(.008, 0).lat, destinationLng: at(0, .008).lng };
  setupStage='quote';
  const quote = freeRider ? null : await api(customer, '/customer/sandbox-journey/quotes', 'POST', { cartVersion: cart.version, vehicleType: scenarioVehicle, ...destination, locationConsent: true });
  let order=null;
  if(freeRider){}
  else if(deliveryScenario){
    setupStage='checkout-review';
    const review=await api(customer,`/customer/sandbox-journey/checkout-review?quoteId=${quote.id}`);
    setupStage='checkout';
    const created=await api(customer,'/customer/sandbox-journey/checkout','POST',{cartVersion:cart.version,quoteId:quote.id,reviewVersion:review.reviewVersion,termsVersion:review.termsVersion,consent:true,branches:review.branches.map(branch=>({branchId:branch.branchId,mode:'CUSTOMER_DIRECT',rail:'SANDBOX_MANUAL',expectedGoodsPiasters:branch.goodsPiasters}))});
    order=created; // Retain the exact checkout version snapshots for preparation.
  }else order=await api(customer,'/orders','POST',{cartVersion:cart.version,quoteId:quote.id,...destination});
  if(pickupScenario){
    // Every consent, preparation, assignment, acknowledgement and signed mock
    // confirmation uses the existing authenticated API and native DB guards.
    // No custody event is seeded: the two UI actors must record it themselves.
    setupStage='preparation';
    const rider=await actor('مندوب الاستلام المصطنع','RIDER','rider');
    const profile=await api(admin,'/admin/riders','PUT',{userId:rider.id,regionId:region.id,vehicleType:scenarioVehicle,status:'ACTIVE',capacityWeightGrams:10000,capacityVolumeCm3:10000,cargoClasses:['GENERAL'],maxOrdersOverride:null,cashLimitPiasters:100000,expectedVersion:0,reason:'Synthetic owned pickup scenario'});
    const links=[];
    if(freeRider){
      // Online at the synthetic origin with no trip: the first order placed from the app is the only one offered.
      await api(rider,'/rider/availability','POST',{online:true,locationConsent:true});
      await api(rider,'/rider/location','POST',{latitude:at(0,0).lat,longitude:at(0,0).lng});
      process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED='true';process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY=randomBytes(32).toString('hex');
    }
    for(const vendor of freeRider?[]:order.vendorOrders){
      if(deliveryScenario){const link=order.fundingConsents.find(value=>value.vendorOrderId===vendor.id);if(!link)throw new Error('Full delivery checkout consent coverage required');links.push(link);}
      else{
      const arrangement=await api(customer,`/vendor-orders/${vendor.id}/funding-arrangement`);
      const intent=await api(customer,`/vendor-orders/${vendor.id}/funding-arrangement`,'POST',{mode:'CUSTOMER_DIRECT',rail:'SANDBOX_MANUAL',expectedOrderVersion:arrangement.snapshot.orderVersion,expectedGoodsPiasters:arrangement.snapshot.goodsPiasters,termsVersion:arrangement.termsVersion,consent:true});
      links.push({intentId:intent.id,vendorOrderId:vendor.id,branchId:vendor.branchId,goodsPiasters:arrangement.snapshot.goodsPiasters});
      }
      setupStage='vendor-preparation';
      let version=vendor.version;for(const status of ['ACCEPTED','PREPARING','READY']){
        const prepared=await api(merchant,`/vendor-orders/${vendor.id}/status`,'PATCH',{status,expectedVersion:version,reason:'Synthetic owned pickup preparation'});version=prepared.version;
      }
    }
    if(!freeRider){
    setupStage='dispatch';
    await api(rider,'/rider/availability','POST',{online:true,locationConsent:true});
    await api(rider,'/rider/location','POST',{latitude:at(0,0).lat,longitude:at(0,0).lng}); // fictional fixture, never device GPS
    const job=await api(admin,`/admin/dispatch/orders/${order.id}/match`,'POST',{reason:'Synthetic owned pickup matching'});
    const offer=job.offers.find(value=>value.riderId===profile.id&&value.state==='OFFERED');if(!offer)throw new Error('Synthetic original Rider offer required');
    await api(rider,`/dispatch/offers/${offer.id}/accept`,'POST',{});
    setupStage='mock-funding';
    const mockKey=randomBytes(32).toString('hex');
    process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED='true';process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY=mockKey;
    try{
      for(const link of links){
        const claim=await api(customer,`/finance/arrangements/${link.intentId}/claims`,'POST',{flow:'CUSTOMER_TO_MERCHANT',amountPiasters:link.goodsPiasters,evidenceToken:'sandbox_'+randomUUID()});
        await api(merchant,`/finance/claims/${claim.id}/acknowledgement`,'POST',{expectedVersion:claim.version,amountPiasters:link.goodsPiasters,acknowledge:true});
        const eventBody=JSON.stringify({version:1,provider:'TAYARAK_SIGNED_MOCK_V1',eventId:'sandbox_event_'+randomBytes(12).toString('hex'),intentId:link.intentId,claimId:claim.id,purpose:'GOODS_PRINCIPAL',flow:'CUSTOMER_TO_MERCHANT',amountPiasters:link.goodsPiasters,currency:'EGP',payerKind:'CUSTOMER',payerId:customer.id,payeeKind:'MERCHANT_BRANCH',payeeId:link.branchId,outcome:'CONFIRMED',occurredAt:new Date().toISOString(),isSandbox:true});
        const signature='v1='+createHmac('sha256',Buffer.from(mockKey,'hex')).update(eventBody).digest('hex');
        await api(admin,`/finance/claims/${claim.id}/sandbox-confirmation`,'POST',{expectedVersion:claim.version,eventBody,signature});
      }
    }finally{
      // The full demo keeps its simulated payment company, so that new orders can be finished from the screens.
      if(!deliveryScenario){process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED='false';process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY='';}
    }
    }
  }
  cart = await api(customer, '/cart');
  for (const p of products) cart = await api(customer, `/cart/items/${p.id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
  await writeFile(file, JSON.stringify({ runId, schema: lab.schema, regionId: region.id, orderId: order?.id ?? null, apiOrigin: `http://127.0.0.1:${port}`, mode: 'SYNTHETIC_OWNED_FINANCE_SCHEMA_ONLY', providerSending: false, pickupScenario, deliveryScenario, scenarioVendorCount, scenarioVehicle, credentials }, null, 2), { mode: 0o600 });
  if (deliveryScenario) app.get(DispatchService).startWorker();
  ready = true;
  console.log(`OWNED SYNTHETIC FINANCE LAB ready on loopback port ${port}; fixture logins in .local/owned-finance-lab.json. ${deliveryScenario?'Explicit synthetic delivery scenario; authenticated independent custody/delivery still require consent.':pickupScenario?'Synthetic canonically funded ready branches and original accepted Rider; no handover seeded.':'Consent/unverified claims only.'} Bank proof, sending and real money disabled. Stop removes only this nonce-owned schema.`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void cleanup().then(() => process.exit(0)).catch(() => { console.error('Finance lab cleanup requires ownership review; no broad reset attempted.'); process.exit(1); }));
} catch(error) {
  const code=/^Owned finance lab seed rejected \((\d{3})\)$/.exec(String(error?.message))?.[1]??(/^P[0-9]{4}$/.test(String(error?.code))?error.code:'UNEXPECTED');
  console.error(`Owned finance lab setup failed (stage=${setupStage}, code=${code}); no external provider was called.`);
  try { await cleanup(); } catch { console.error('Finance lab recovery required; preserve its marker and do not reset public data.'); }
  process.exitCode = 1;
}
