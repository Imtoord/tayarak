// Seeds one fresh, synthetic portal world for the browser end-to-end tests and prints it as JSON.
// Everything carries a random run prefix; nothing here is real (phones are +1998… test numbers, places are made up).
// It only ever writes to a loopback development database: never a _test database, never a remote one.
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const api = resolve(dirname(fileURLToPath(import.meta.url)), '../../api');
if (process.env.E2E_DATABASE_URL) process.env.DATABASE_URL = process.env.E2E_DATABASE_URL;
await import(pathToFileURL(resolve(api, 'dist/env.js')).href); // loads the worktree .env without overriding what is set
const url = new URL(process.env.DATABASE_URL ?? '');
const name = decodeURIComponent(url.pathname.slice(1));
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('E2E seeding writes only to a loopback database');
if (name.endsWith('_test')) throw new Error('E2E seeding uses the development database, not a _test one');

const require = createRequire(resolve(api, 'package.json'));
const { PrismaClient } = require('@prisma/client');
const { hashPassword } = require(resolve(api, 'dist/identity/password.js'));

const run = `e2e-${randomBytes(3).toString('hex')}`;
const phone = () => '+1998' + String(randomBytes(5).readUIntBE(0, 5)).padStart(10, '0').slice(-10);
const password = randomBytes(24).toString('base64url');
const db = new PrismaClient();
try {
  const passwordHash = await hashPassword(password);
  // Sign-in is limited to 10 tries a minute per address, and every portal sign-in comes from the same loopback
  // address. Forget this machine's earlier login counters so back-to-back local runs do not lock each other out.
  await db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'login:' } } });
  const region = await db.region.create({ data: { name: `منطقة تجريبية ${run}`, slug: run } });
  const vendor = await db.vendor.create({ data: { name: `بقالة تجريبية ${run}`, category: 'GROCERY' } });
  const branch = await db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: region.id, label: `فرع تجريبي ${run}`, addressText: 'عنوان مصطنع للاختبار', latitude: 28.1, longitude: 30.75 } });
  const product = await db.product.create({ data: { branchId: branch.id, name: `أرز تجريبي ${run}`, section: 'بقالة', pricePiasters: 2500, stockQuantity: 10, isApproved: true, weightGrams: 1000, volumeCm3: 1200, cargoClass: 'GENERAL' } });
  const user = (role, label, extra = {}) => db.user.create({ data: { phone: phone(), displayName: `${label} ${run}`, role, passwordHash, passwordSetAt: new Date(), ...extra } });
  const superAdmin = await user('SUPER_ADMIN', 'مدير تجريبي');
  const merchant = await user('MERCHANT', 'تاجر تجريبي', { branches: { create: { branchId: branch.id } } });
  const customer = await db.user.create({ data: { phone: phone(), displayName: `عميل تجريبي ${run}`, role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC' } });
  // One confirmed order per browser project, so each viewport's merchant can accept its own order.
  const order = viewport => db.order.create({ data: {
    customerId: customer.id, regionId: region.id, idempotencyKey: `${run}-${viewport}`, status: 'CONFIRMED',
    destinationText: 'عنوان عميل مصطنع', destinationLat: 28.11, destinationLng: 30.76, productsTotalPiasters: 5000,
    vendorOrders: { create: { branchId: branch.id, itemTotalPiasters: 5000, items: { create: { productId: product.id, productNameSnapshot: product.name, qty: 2, unitPricePiasters: 2500, totalPiasters: 5000 } } } },
  } });
  const orders = {};
  for (const viewport of ['desktop', 'mobile']) { const row = await order(viewport); orders[viewport] = { id: row.id, code: row.id.slice(-6).toUpperCase() }; }
  process.stdout.write(JSON.stringify({
    run, password, region: { id: region.id, name: region.name }, vendor: vendor.name, branch: branch.label, product: product.name,
    superAdmin: { phone: superAdmin.phone, name: superAdmin.displayName }, merchant: { phone: merchant.phone, name: merchant.displayName },
    orders,
  }));
} finally { await db.$disconnect(); }
