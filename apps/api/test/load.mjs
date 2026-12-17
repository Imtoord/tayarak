// Not part of the test run: `node test/load.mjs` after a build. It fills its own temporary schema with a busy
// region, measures the everyday screens under concurrent use, then lets 60 customers fight for 25 pieces.
import assert from 'node:assert/strict';
import { openRecoveryLab } from './recovery-fixture.mjs';

const size = { shops: 300, productsPerShop: 200, customers: 3000, orders: 30000, riders: 150, tickets: 3000 }, concurrency = Number(process.env.LOAD_CONCURRENCY ?? 25), rounds = Number(process.env.LOAD_REQUESTS ?? 250);
process.env.SANDBOX_SETTLEMENTS_ENABLED = 'true';
const L = await openRecoveryLab({ vendors: 4 }), region = L.region.id, run = (sql, ...values) => L.db.$executeRawUnsafe(sql, ...values);
const ms = started => Number(process.hrtime.bigint() - started) / 1e6;
let failed = false;
try {
  await run(`INSERT INTO "Vendor"(id,name,category) SELECT 'load-v'||i,'محل حمل '||i,(ARRAY['GROCERY','RESTAURANT','BAKERY','OTHER'])[1+i%4]::"VendorCategory" FROM generate_series(1,${size.shops}) i`);
  await run(`INSERT INTO "VendorBranch"(id,"vendorId","regionId",label,"addressText",latitude,longitude,"readyInSeconds") SELECT 'load-b'||i,'load-v'||i,$1,'فرع '||i,'عنوان مصطنع '||i,27+i*0.0001,31+i*0.0001,600 FROM generate_series(1,${size.shops}) i`, region);
  await run(`INSERT INTO "Product"(id,"branchId",name,"pricePiasters","stockQuantity","isApproved","weightGrams","volumeCm3","cargoClass") SELECT 'load-p'||b||'-'||i,'load-b'||b,(ARRAY['قهوة','عيش','لبن','جبنة','أرز','سكر','شاي','زيت','مكرونة','عصير'])[1+i%10]||' نوع '||b||'-'||i,100+i,1000,true,100,100,'GENERAL' FROM generate_series(1,${size.shops}) b, generate_series(1,${size.productsPerShop}) i`);
  await run(`INSERT INTO "User"(id,phone,"displayName",role,"passwordHash","updatedAt") SELECT 'load-c'||i,'+1996'||lpad(i::text,10,'0'),'عميل حمل '||i,'CUSTOMER','NO_LOGIN_SYNTHETIC',now() FROM generate_series(1,${size.customers}) i`);
  await run(`INSERT INTO "User"(id,phone,"displayName",role,"passwordHash","updatedAt") SELECT 'load-r'||i,'+1995'||lpad(i::text,10,'0'),'مندوب حمل '||i,'RIDER','NO_LOGIN_SYNTHETIC',now() FROM generate_series(1,${size.riders}) i`);
  await run(`INSERT INTO "Rider"(id,"userId","regionId","vehicleType",status) SELECT 'load-rider'||i,'load-r'||i,$1,'MOTORCYCLE','ACTIVE' FROM generate_series(1,${size.riders}) i`, region);
  // Orders and their shop parts in one transaction: the database checks at commit that each order's goods total
  // equals its shop parts (deferred constraint trigger, migration 20261206001000).
  await L.db.$transaction(async tx => { await tx.$executeRawUnsafe(`INSERT INTO "Order"(id,"customerId","regionId",status,"isSandbox","destinationText","destinationLat","destinationLng","productsTotalPiasters","idempotencyKey","createdAt","updatedAt") SELECT 'load-o'||lpad(i::text,8,'0'),'load-c'||(1+i%${size.customers}),$1,(CASE WHEN i%20=0 THEN 'CONFIRMED' ELSE 'CANCELLED' END)::"OrderStatus",true,'عنوان مصطنع',27.01,31.01,2000,'load-'||i,now()-i*interval '3 minutes',now() FROM generate_series(1,${size.orders}) i`, region); await tx.$executeRawUnsafe(`INSERT INTO "VendorOrder"(id,"orderId","branchId",status,"itemTotalPiasters") SELECT 'load-vo'||i||'-'||k,'load-o'||lpad(i::text,8,'0'),'load-b'||(1+(i*7+k)%${size.shops}),(CASE WHEN i%20=0 THEN 'PREPARING' ELSE 'CANCELLED' END)::"VendorOrderStatus",1000 FROM generate_series(1,${size.orders}) i, generate_series(1,2) k`); }, { timeout: 600_000 });
  await run(`INSERT INTO "OrderItem"(id,"vendorOrderId","productNameSnapshot",qty,"unitPricePiasters","totalPiasters") SELECT 'load-i'||i||'-'||k,'load-vo'||i||'-'||k,'منتج',1,1000,1000 FROM generate_series(1,${size.orders}) i, generate_series(1,2) k`);
  await run(`INSERT INTO "SupportTicket"(id,"regionId","openedById","orderId",topic,status,"lastMessageAt") SELECT 'load-t'||i,$1,'load-c'||(1+i%${size.customers}),'load-o'||lpad(i::text,8,'0'),'LATE',(ARRAY['OPEN','WAITING','RESOLVED','RESOLVED'])[1+i%4]::"SupportStatus",now()-i*interval '1 minute' FROM generate_series(1,${size.tickets}) i`, region);
  await run(`INSERT INTO "SupportMessage"(id,"ticketId","authorId","fromStaff",body) SELECT 'load-m'||i,'load-t'||i,'load-c'||(1+i%${size.customers}),false,'رسالة مصطنعة' FROM generate_series(1,${size.tickets}) i`);
  await run('ANALYZE');
  const customers = []; for (let i = 1; i <= 60; i++) { const row = { id: `load-c${i}` }; await L.signIn(row); customers.push(row); await L.ok(row, '/cart', 'POST', { regionId: region }); }
  const merchant = await L.user('MERCHANT', 'load shop'), finance = await L.user('FINANCE', 'load finance'), rider = await L.rider();
  await L.db.regionMembership.create({ data: { userId: finance.id, regionId: region } });
  await run(`INSERT INTO "BranchMembership"("userId","branchId") SELECT $1,'load-b'||i FROM generate_series(1,5) i`, merchant.id);

  const any = rows => rows[Math.floor(Math.random() * rows.length)], words = ['قهوه', 'عيش', 'لبن', 'نوع 12', 'حمل 7', 'مكرونه'], q = encodeURIComponent;
  const screens = {
    'customer: shops': () => [any(customers), `/catalog/branches?regionId=${region}`], 'customer: products of a shop': () => [any(customers), `/branches/load-b${1 + Math.floor(Math.random() * size.shops)}/products`],
    'customer: search': () => [any(customers), `/catalog/search?regionId=${region}&q=${q(any(words))}`], 'customer: cart': () => [any(customers), '/cart'], 'customer: my orders': () => [any(customers), '/orders?limit=20'],
    'customer: notifications': () => [any(customers), '/notifications'], 'customer: help requests': () => [any(customers), '/support/tickets'],
    'shop: orders to prepare': () => [merchant, '/vendor-orders?limit=100&status=PREPARING'], 'shop: all orders': () => [merchant, '/vendor-orders?limit=20'], 'shop: notifications': () => [merchant, '/notifications'],
    'Rider: home': () => [rider, '/rider/self'], 'Rider: route': () => [rider, '/rider/route'],
    'staff: overview': () => [L.admin, `/admin/regions/${region}/overview`], 'staff: orders': () => [L.admin, '/orders?limit=20'], 'staff: riders': () => [L.admin, `/admin/riders?regionId=${region}`], 'staff: dispatch jobs': () => [L.admin, `/admin/dispatch/jobs?regionId=${region}`], 'staff: accounts search': () => [L.admin, `/admin/users?regionId=${region}&search=${q('حمل 29')}`],
    'support: desk': () => [L.support, `/support/desk?regionId=${region}`], 'support: order by number': () => [L.support, `/support/orders?regionId=${region}&search=${String(1 + Math.floor(Math.random() * size.orders)).padStart(6, '0')}`],
    'finance: payments': () => [finance, `/finance/claims?regionId=${region}`], 'finance: settlements': () => [finance, `/finance/settlements?regionId=${region}`],
  };
  console.log(`${size.shops} shops, ${size.shops * size.productsPerShop} products, ${size.orders} orders, ${size.tickets} help requests; ${concurrency} requests at a time, ${rounds} per screen. API, database and clients share this computer.`);
  const report = [];
  for (const [name, next] of Object.entries(screens)) {
    const times = [], statuses = {}; let left = rounds; const started = process.hrtime.bigint();
    await Promise.all(Array.from({ length: concurrency }, async () => { while (left-- > 0) { const from = process.hrtime.bigint(), [actor, path] = next(), { status } = await L.api(actor, path); times.push(ms(from)); statuses[status] = (statuses[status] ?? 0) + 1; } }));
    times.sort((a, b) => a - b); const at = part => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * part))]);
    if (Object.keys(statuses).some(status => status !== '200')) failed = true;
    report.push({ screen: name, 'p50 ms': at(.5), 'p95 ms': at(.95), 'max ms': at(1), 'per second': Math.round(times.length / ms(started) * 1000), statuses: JSON.stringify(statuses) });
  }
  console.table(report);

  // 60 customers, 25 pieces: nobody gets what is not there, and nobody pays for it.
  const product = L.products[0]; await L.db.product.update({ where: { id: product.id }, data: { stockQuantity: 25 } });
  const before = await L.db.order.count(), started = process.hrtime.bigint();
  const reasons = {}, refuse = ({ status, body }) => { reasons[body.message] = (reasons[body.message] ?? 0) + 1; return status; };
  const buy = async customer => {
    const cart = await L.ok(customer, '/cart'), filled = await L.api(customer, `/cart/items/${product.id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    if (filled.status !== 200) return refuse(filled);
    const place = { destinationText: 'عنوان مصطنع', destinationLat: 27.01, destinationLng: 31.01 }, quote = await L.api(customer, '/quotes', 'POST', { cartVersion: filled.body.version, vehicleType: 'MOTORCYCLE', ...place, locationConsent: true });
    if (quote.status !== 201) return refuse(quote);
    const order = await L.api(customer, '/orders', 'POST', { cartVersion: filled.body.version, quoteId: quote.body.id, ...place });
    return order.status === 201 ? 201 : refuse(order);
  };
  const results = await Promise.all(customers.map(buy)), count = results.reduce((all, status) => ({ ...all, [status]: (all[status] ?? 0) + 1 }), {});
  const left = (await L.db.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity, created = await L.db.order.count() - before;
  console.log(`60 customers for 25 pieces in ${Math.round(ms(started))} ms:`, count, `left ${left}, orders ${created}`, reasons);
  assert.equal(created, count[201] ?? 0); assert.equal(left, 25 - created); assert.equal(left, 0, 'every piece finds a buyer'); assert.ok(results.every(status => [201, 409].includes(status)));
} finally { await L.close(); }
if (failed) { console.error('A screen answered with an error.'); process.exitCode = 1; }
