// Seeds one fresh, synthetic portal world for the browser end-to-end tests and prints it as JSON.
// Everything carries a random run prefix; nothing here is real (phones are +1998… test numbers, places are made up).
// It only ever writes to the database named by E2E_DATABASE_URL (global-setup.ts passes the worktree's development
// DATABASE_URL explicitly), and only when that is a loopback database whose name ends in _dev or _e2e, outside
// production and staging: never a _test database, never a remote one, never the ambient DATABASE_URL by accident.
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const api = resolve(dirname(fileURLToPath(import.meta.url)), '../../api');
const refuseEnvironment = () => {
  if (process.env.NODE_ENV === 'production') throw new Error('E2E seeding never runs with NODE_ENV=production');
  if (['staging', 'production'].includes(String(process.env.TAYARAK_ENVIRONMENT ?? '').trim().toLowerCase())) throw new Error('E2E seeding never runs in staging or production');
};
refuseEnvironment();
if (!process.env.E2E_DATABASE_URL) throw new Error('Set E2E_DATABASE_URL (corepack pnpm e2e passes the worktree development database)');
process.env.DATABASE_URL = process.env.E2E_DATABASE_URL;
await import(pathToFileURL(resolve(api, 'dist/env.js')).href); // loads the worktree .env without overriding what is set
refuseEnvironment(); // again, now that the .env may have added settings
const url = new URL(process.env.DATABASE_URL);
const name = decodeURIComponent(url.pathname.slice(1));
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('E2E seeding writes only to a loopback database');
if (!/_(dev|e2e)$/.test(name)) throw new Error('E2E seeding writes only to a database whose name ends in _dev or _e2e');

const require = createRequire(resolve(api, 'package.json'));
const { PrismaClient } = require('@prisma/client');
const { hashPassword } = require(resolve(api, 'dist/identity/password.js'));
const { clinicDay } = require(resolve(api, 'dist/domain/clinic.js'));

const run = `e2e-${randomBytes(3).toString('hex')}`;
const phone = () => '+1998' + String(randomBytes(5).readUIntBE(0, 5)).padStart(10, '0').slice(-10);
/** A blank sheet, 300 by 400. */
const paper = (() => {
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(300); head.writeUInt32BE(400, 4); head.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(400).fill(Buffer.concat([Buffer.from([0]), Buffer.alloc(300, 235)]))))), chunk('IEND', Buffer.alloc(0))]);
})();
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
  // Staff of one role each, on the first region.
  const staff = {};
  for (const [key, role, label] of [['support', 'SUPPORT', 'دعم تجريبي'], ['finance', 'FINANCE', 'مالية تجريبية']]) { const row = await user(role, label, { regions: { create: { regionId: region.id } } }); staff[key] = { phone: row.phone, name: row.displayName }; }
  const merchant = await user('MERCHANT', 'تاجر تجريبي', { branches: { create: { branchId: branch.id } } });
  // A shop that turns two-step sign-in on in its journey (roles.spec.ts); staff sign in with the password alone.
  const second = await user('MERCHANT', 'تاجر بخطوتين', { branches: { create: { branchId: branch.id } } });
  staff.twoStep = { phone: second.phone, name: second.displayName };
  const customer = await db.user.create({ data: { phone: phone(), displayName: `عميل تجريبي ${run}`, role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC' } });
  // One confirmed order per browser project, so each viewport's merchant can accept its own order.
  const order = viewport => db.order.create({ data: {
    customerId: customer.id, regionId: region.id, idempotencyKey: `${run}-${viewport}`, status: 'CONFIRMED',
    destinationText: 'عنوان عميل مصطنع', destinationLat: 28.11, destinationLng: 30.76, productsTotalPiasters: 5000,
    vendorOrders: { create: { branchId: branch.id, itemTotalPiasters: 5000, items: { create: { productId: product.id, productNameSnapshot: product.name, qty: 2, unitPricePiasters: 2500, totalPiasters: 5000 } } } },
  } });
  const orders = {};
  for (const viewport of ['desktop', 'mobile']) { const row = await order(viewport); orders[viewport] = { id: row.id, code: row.id.slice(-6).toUpperCase() }; }
  // A pharmacy's message that its customer reported, one for each browser's support to decide.
  const pharmacy = await db.vendor.create({ data: { name: `صيدلية تجريبية ${run}`, category: 'PHARMACY' } });
  const pharmacist = await user('MERCHANT', 'صيدلي تجريبي'), reports = {};
  for (const viewport of ['desktop', 'mobile']) {
    const counter = await db.vendorBranch.create({ data: { vendorId: pharmacy.id, regionId: region.id, label: `فرع البلاغ ${viewport} ${run}`, addressText: 'عنوان مصطنع للاختبار', latitude: 28.1, longitude: 30.75, members: { create: { userId: pharmacist.id } } } });
    const asker = await db.user.create({ data: { phone: phone(), displayName: `عميل بلاغ ${viewport} ${run}`, role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC' } });
    const talk = await db.pharmacyConversation.create({ data: { customerId: asker.id, branchId: counter.id } });
    const said = await db.pharmacyChatMessage.create({ data: { conversationId: talk.id, senderId: pharmacist.id, senderRole: 'MERCHANT', clientKey: `${run}-${viewport}-reported`, body: `رسالة مزعجة تجريبية ${viewport}` } });
    const row = await db.pharmacyChatReport.create({ data: { conversationId: talk.id, messageId: said.id, reporterId: asker.id, reason: `كلام مش مناسب ${viewport}` } });
    reports[viewport] = { id: row.id, shop: pharmacy.name, branch: counter.label, body: said.body, reason: row.reason };
  }
  // A second region where the run opens real orders (global-setup.ts), with its own shop: one order a shop is preparing,
  // and one the old cancellation left waiting. No money row: nobody paid anything.
  const liveRegion = await db.region.create({ data: { name: `منطقة حقيقية تجريبية ${run}`, slug: `${run}-live` } });
  const liveBranch = await db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: liveRegion.id, label: `فرع حقيقي تجريبي ${run}`, addressText: 'عنوان مصطنع للاختبار', latitude: 28.2, longitude: 30.8 } });
  const liveProduct = await db.product.create({ data: { branchId: liveBranch.id, name: `سكر تجريبي ${run}`, section: 'بقالة', pricePiasters: 2500, stockQuantity: 10, isApproved: true, weightGrams: 1000, volumeCm3: 1200, cargoClass: 'GENERAL' } });
  const liveMerchant = await user('MERCHANT', 'تاجر حقيقي تجريبي', { branches: { create: { branchId: liveBranch.id } } });
  const liveOrder = async (key, status, shop) => {
    const row = await db.order.create({ data: {
      customerId: customer.id, regionId: liveRegion.id, idempotencyKey: `${run}-live-${key}`, status, isSandbox: false, deliveryFeePiasters: 1500,
      destinationText: 'عنوان عميل مصطنع', destinationLat: 28.21, destinationLng: 30.81, productsTotalPiasters: 5000,
      vendorOrders: { create: { branchId: liveBranch.id, status: shop, itemTotalPiasters: 5000, items: { create: { productId: liveProduct.id, productNameSnapshot: liveProduct.name, qty: 2, unitPricePiasters: 2500, totalPiasters: 5000 } } } },
      ...(status === 'CANCELLATION_REQUESTED' ? { cancellations: { create: { reason: 'Synthetic', requestedById: customer.id, statusBefore: 'PENDING_CONFIRMATION', snapshot: {}, idempotencyKey: `${run}-live-${key}-request` } } } : {}),
    } });
    return { id: row.id, code: row.id.slice(-6).toUpperCase() };
  };
  const live = { regionId: liveRegion.id, merchant: { phone: liveMerchant.phone, name: liveMerchant.displayName }, open: {}, stuck: {} };
  for (const viewport of ['desktop', 'mobile']) { live.open[viewport] = await liveOrder(`open-${viewport}`, 'CONFIRMED', 'ACCEPTED'); live.stuck[viewport] = await liveOrder(`stuck-${viewport}`, 'CANCELLATION_REQUESTED', 'PENDING'); }
  // A region with a boundary, and for each browser a shop that opened today: no products yet, and no orders.
  const box = { minLng: 30.65, minLat: 28, maxLng: 30.85, maxLat: 28.2 };
  const shopsRegion = await db.region.create({ data: { name: `منطقة محلات تجريبية ${run}`, slug: `${run}-shops`, boundaryVersion: 1, boundaryMinLng: box.minLng, boundaryMinLat: box.minLat, boundaryMaxLng: box.maxLng, boundaryMaxLat: box.maxLat,
    boundary: { type: 'Polygon', coordinates: [[[box.minLng, box.minLat], [box.maxLng, box.minLat], [box.maxLng, box.maxLat], [box.minLng, box.maxLat], [box.minLng, box.minLat]]] } } });
  const shops = { region: { id: shopsRegion.id, name: shopsRegion.name } };
  for (const viewport of ['desktop', 'mobile']) {
    const shop = await db.vendor.create({ data: { name: `مطعم جديد ${run}-${viewport}`, category: 'RESTAURANT' } });
    const place = await db.vendorBranch.create({ data: { vendorId: shop.id, regionId: shopsRegion.id, label: `فرع جديد ${run}-${viewport}`, addressText: 'عنوان مصطنع للاختبار', latitude: 28.1, longitude: 30.75 } });
    const owner = await user('MERCHANT', `صاحب مطعم ${viewport}`, { branches: { create: { branchId: place.id } } });
    shops[viewport] = { phone: owner.phone, name: owner.displayName, vendor: shop.name, branch: place.label };
  }
  // «العمولة»: a region with a price for the motorcycle, its accountant, and for each browser a shop at 10 % whose one
  // delivered order (500 pounds of goods) left it owing 50 pounds.
  const commissionRegion = await db.region.create({ data: { name: `منطقة عمولة تجريبية ${run}`, slug: `${run}-commission` } });
  await db.pricingRule.create({ data: { regionId: commissionRegion.id, vehicleType: 'MOTORCYCLE', version: 1, effectiveFrom: new Date(), basePiasters: 1000, perStartedKmPiasters: 200, extraPickupPiasters: 300, minPiasters: 1500, commissionBps: 2000 } });
  const accountant = await user('FINANCE', 'محاسب العمولة', { regions: { create: { regionId: commissionRegion.id } } }), commission = { regionId: commissionRegion.id, accountant: { phone: accountant.phone, name: accountant.displayName } };
  for (const viewport of ['desktop', 'mobile']) {
    const shop = await db.vendor.create({ data: { name: `مخبز العمولة ${run}-${viewport}`, category: 'BAKERY' } });
    const place = await db.vendorBranch.create({ data: { vendorId: shop.id, regionId: commissionRegion.id, label: 'الفرع الرئيسي', addressText: 'عنوان مصطنع للاختبار', latitude: 28.1, longitude: 30.75 } });
    const owner = await user('MERCHANT', `صاحب مخبز ${viewport}`, { branches: { create: { branchId: place.id } } });
    await db.shopCommissionRate.create({ data: { branchId: place.id, version: 1, commissionBps: 1000, reason: 'Synthetic', setById: superAdmin.id } });
    const sold = await db.order.create({ include: { vendorOrders: true }, data: { customerId: customer.id, regionId: commissionRegion.id, idempotencyKey: `${run}-commission-${viewport}`, status: 'OUT_FOR_DELIVERY', isSandbox: false, deliveryFeePiasters: 1500, destinationText: 'عنوان عميل مصطنع', destinationLat: 28.11, destinationLng: 30.76, productsTotalPiasters: 50000,
      vendorOrders: { create: { branchId: place.id, status: 'READY', itemTotalPiasters: 50000, commissionBpsSnapshot: 1000 } } } });
    await db.vendorOrder.update({ where: { id: sold.vendorOrders[0].id }, data: { status: 'DELIVERED' } }); await db.order.update({ where: { id: sold.id }, data: { status: 'DELIVERED' } });
    await db.shopCommissionEntry.create({ data: { branchId: place.id, kind: 'ACCRUAL', amountPiasters: 5000, goodsPiasters: 50000, commissionBps: 1000, vendorOrderId: sold.vendorOrders[0].id, actorId: superAdmin.id, actorRole: 'SUPER_ADMIN', occurredAt: new Date(), idempotencyKey: `${run}-commission-${viewport}` } });
    commission[viewport] = { vendor: shop.name, merchant: { phone: owner.phone, name: owner.displayName } };
  }
  // A region where shop chat is open, and for each browser a shop whose customer asked it something before ordering.
  const chatRegion = await db.region.create({ data: { name: `منطقة محادثات تجريبية ${run}`, slug: `${run}-chats` } }), chats = {};
  await db.regionServiceSwitch.create({ data: { regionId: chatRegion.id, service: 'SHOP_CHAT', enabled: true, reason: 'Synthetic', updatedById: superAdmin.id } });
  for (const viewport of ['desktop', 'mobile']) {
    const shop = await db.vendor.create({ data: { name: `مطعم المحادثات ${run}-${viewport}`, category: 'RESTAURANT' } });
    const place = await db.vendorBranch.create({ data: { vendorId: shop.id, regionId: chatRegion.id, label: `فرع المحادثات ${viewport}`, addressText: 'عنوان مصطنع للاختبار', latitude: 28.1, longitude: 30.75 } });
    const owner = await user('MERCHANT', `صاحب مطعم المحادثات ${viewport}`, { branches: { create: { branchId: place.id } } });
    const asker = await db.user.create({ data: { phone: phone(), displayName: `عميل بيسأل ${viewport} ${run}`, role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC' } });
    const talk = await db.pharmacyConversation.create({ data: { customerId: asker.id, branchId: place.id, lastMessageAt: new Date() } });
    await db.pharmacyChatMessage.create({ data: { conversationId: talk.id, senderId: asker.id, senderRole: 'CUSTOMER', clientKey: `${run}-${viewport}-asked`, body: 'لما الأكل يجهز رن على 010 1234 5678' } });
    chats[viewport] = { phone: owner.phone, name: owner.displayName, customer: asker.displayName };
  }
  // A region where clinics are open, and for each browser a clinic with today's queue: one inside, two waiting, two on
  // their way, two finished and one who did not come. The family's phone has a mother examined five days ago and her son.
  const clinicRegion = await db.region.create({ data: { name: `منطقة عيادات تجريبية ${run}`, slug: `${run}-clinics` } }), clinics = {};
  await db.regionServiceSwitch.create({ data: { regionId: clinicRegion.id, service: 'CLINICS', enabled: true, reason: 'Synthetic', updatedById: superAdmin.id } });
  // Open the whole of today, so the journey runs at any hour; evenings on the other days, and Friday off.
  const openDay = new Date(`${clinicDay(new Date())}T00:00:00Z`).getUTCDay(), clinicWeek = [0, 1, 2, 3, 4, 5, 6].filter(day => day === openDay || day !== 5).map(weekday => weekday === openDay ? { weekday, openMinute: 240, closeMinute: 1680 } : { weekday, openMinute: 1020, closeMinute: weekday === 6 ? 1500 : 1320 });
  for (const viewport of ['desktop', 'mobile']) {
    const doctor = await user('MERCHANT', `دكتور تجريبي ${viewport}`), reception = await user('MERCHANT', `استقبال تجريبي ${viewport}`), family = phone();
    const clinic = await db.clinic.create({ data: { regionId: clinicRegion.id, name: `عيادة تجريبية ${run}-${viewport}`, doctorName: `د. تجريبي ${viewport}`, specialty: 'PEDIATRICS', title: 'أخصائي تجريبي', phone: phone(), latitude: 28.1, longitude: 30.75, readyAt: new Date(), addressText: 'عنوان مصطنع للاختبار', examPricePiasters: 15000, followUpPricePiasters: 7500,
      hours: { create: clinicWeek }, members: { create: [{ userId: doctor.id, role: 'DOCTOR' }, { userId: reception.id, role: 'RECEPTION' }] } } });
    const today = new Date(`${clinicDay(new Date())}T00:00:00Z`), before = days => new Date(today.getTime() - days * 86_400_000), ago = minutes => new Date(Date.now() - minutes * 60_000);
    const visit = async (turnNumber, name, status, extra = {}, owner = {}) => { const patient = await db.clinicPatient.create({ data: { clinicId: clinic.id, name, phone: phone(), ...owner } });
      const came = ['ARRIVED', 'IN_PROGRESS', 'COMPLETED'].includes(status);
      return db.clinicAppointment.create({ data: { clinicId: clinic.id, patientId: patient.id, day: today, turnNumber, visitType: 'EXAM', pricePiasters: 15000, source: 'PHONE', status, ...(came ? { arrivedAt: ago(60 - turnNumber) } : {}), ...(['IN_PROGRESS', 'COMPLETED'].includes(status) ? { startedAt: ago(40 - turnNumber * 5) } : {}), ...(status === 'COMPLETED' ? { finishedAt: ago(35 - turnNumber * 5) } : {}), ...extra } }); };
    await visit(1, 'محمود السيد', 'COMPLETED'); await visit(2, 'نهى فتحي', 'COMPLETED', { source: 'APP' }); await visit(3, 'رضا حسن', 'NO_SHOW'); await visit(4, 'أمينة عبد الله', 'IN_PROGRESS');
    await visit(5, 'هدى مصطفى', 'ARRIVED', { source: 'WALK_IN' }); await visit(6, 'كريم عادل', 'ARRIVED'); await visit(7, 'سعاد إبراهيم', 'CONFIRMED', { source: 'APP' }); await visit(8, 'ياسين طارق', 'CONFIRMED');
    await visit(1, 'مروة علي', 'COMPLETED', { day: before(5), arrivedAt: null, startedAt: null, finishedAt: null }, { phone: family, birthYear: 1990 });
    // Whose follow-up the doctor books from the patients' page.
    await visit(2, 'رانيا فوزي', 'COMPLETED', { day: before(5), arrivedAt: null, startedAt: null, finishedAt: null }, { birthYear: 1985 });
    await db.clinicPatient.create({ data: { clinicId: clinic.id, name: 'عمر علي', phone: family, birthYear: 2018 } });
    await db.clinicDay.create({ data: { clinicId: clinic.id, day: today, lastTurn: 8 } });
    // The next working day has somebody who waits for an answer, and somebody the desk booked.
    const next = [1, 2].find(days => clinicWeek.some(row => row.weekday === before(-days).getUTCDay())), ahead = before(-next);
    await visit(1, 'ليلى سمير', 'REQUESTED', { day: ahead, source: 'APP' }); await visit(2, 'طارق فؤاد', 'CONFIRMED', { day: ahead }); await db.clinicDay.create({ data: { clinicId: clinic.id, day: ahead, lastTurn: 2 } });
    // A visit of yesterday that its customer complained about.
    const waited = await visit(6, 'مريض الشكوى', 'COMPLETED', { day: before(1), source: 'APP', arrivedAt: null, startedAt: null, finishedAt: null });
    for (const [action, toStatus, actorId, minutes] of [['book', 'CONFIRMED', customer.id, 300], ['arrive', 'ARRIVED', reception.id, 180], ['start', 'IN_PROGRESS', reception.id, 90], ['finish', 'COMPLETED', doctor.id, 80]]) await db.clinicAppointmentEvent.create({ data: { appointmentId: waited.id, action, toStatus, actorId, createdAt: new Date(Date.now() - 86_400_000 - minutes * 60_000) } });
    await db.clinicComplaint.create({ data: { clinicId: clinic.id, appointmentId: waited.id, customerId: customer.id, reason: 'LONG_WAIT', body: `وصلنا في ميعادنا واستنينا ساعة ونص ${viewport}` } });
    clinics[viewport] = { name: clinic.name, doctorName: clinic.doctorName, doctor: doctor.phone, reception: reception.phone, family, ahead: ahead.toISOString().slice(0, 10), complaint: waited.id.slice(-6).toUpperCase(), newDoctor: phone(), newStaff: phone() };
  }
  // A clinic on a messy day: yesterday was never finished, three is the full number, one booked as an examination may
  // have a follow-up, and somebody is booked on a day that the doctor is about to stop working on.
  for (const viewport of ['desktop', 'mobile']) {
    const doctor = await user('MERCHANT', `دكتور زحمة ${viewport}`), reception = await user('MERCHANT', `استقبال زحمة ${viewport}`), today = new Date(`${clinicDay(new Date())}T00:00:00Z`), at = days => new Date(today.getTime() + days * 86_400_000), ago = minutes => new Date(Date.now() - minutes * 60_000);
    const clinic = await db.clinic.create({ data: { regionId: clinicRegion.id, name: `عيادة زحمة ${run}-${viewport}`, doctorName: `د. زحمة ${viewport}`, specialty: 'PEDIATRICS', phone: phone(), latitude: 28.1, longitude: 30.75, readyAt: new Date(), addressText: 'عنوان مصطنع للاختبار', examPricePiasters: 15000, followUpPricePiasters: 7500, dailyCapacity: 3,
      hours: { create: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute: 240, closeMinute: 1680 })) }, members: { create: [{ userId: doctor.id, role: 'DOCTOR' }, { userId: reception.id, role: 'RECEPTION' }] } } });
    const person = name => db.clinicPatient.create({ data: { clinicId: clinic.id, name, phone: phone() } }), visit = (patient, day, turnNumber, status, extra = {}) => db.clinicAppointment.create({ data: { clinicId: clinic.id, patientId: patient.id, day: at(day), turnNumber, visitType: 'EXAM', pricePiasters: 15000, source: 'PHONE', status, ...extra } });
    const back = await person('كريم راجع'); await visit(back, -5, 1, 'COMPLETED'); await visit(await person('شيماء امبارح'), -1, 1, 'ARRIVED', { arrivedAt: ago(1500) }); await visit(await person('وليد امبارح'), -1, 2, 'CONFIRMED');
    await visit(await person('أمينة جوه'), 0, 1, 'IN_PROGRESS', { arrivedAt: ago(50), startedAt: ago(20) }); await visit(back, 0, 2, 'ARRIVED', { arrivedAt: ago(40) }); await visit(await person('سالم بعدين'), 2, 1, 'CONFIRMED');
    for (const [day, lastTurn] of [[-5, 1], [-1, 2], [0, 2], [2, 1]]) await db.clinicDay.create({ data: { clinicId: clinic.id, day: at(day), lastTurn } });
    clinics[viewport].busy = { doctor: doctor.phone, reception: reception.phone, weekday: at(2).getUTCDay() };
  }
  // A clinic that has been switched on for weeks and never used the queue.
  const quietClinic = await db.clinic.create({ data: { regionId: clinicRegion.id, name: 'د. تجريبي هادي', doctorName: 'د. تجريبي هادي', specialty: 'DENTAL', phone: phone(), latitude: 28.11, longitude: 30.76, readyAt: new Date(), createdAt: new Date(Date.now() - 20 * 86_400_000), addressText: 'عنوان مصطنع للاختبار', examPricePiasters: 20000, followUpPricePiasters: 0, hours: { create: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute: 1020, closeMinute: 1320 })) } } });
  clinics.region = clinicRegion.id; clinics.quiet = quietClinic.doctorName;
  // Pharmacy invoices, open in the real-order region: for each browser a pharmacy whose customer sent a prescription, and an
  // invoice that was ordered and is being prepared (docs/production/PHARMACY_INVOICES.md).
  const prescriptions = {};
  for (const service of ['PHARMACY_CHAT', 'PHARMACY_INVOICES']) await db.regionServiceSwitch.create({ data: { regionId: liveRegion.id, service, enabled: true, reason: 'Synthetic', updatedById: superAdmin.id } });
  for (const viewport of ['desktop', 'mobile']) {
    const shop = await db.vendor.create({ data: { name: `صيدلية الروشتات ${run}-${viewport}`, category: 'PHARMACY' } });
    const place = await db.vendorBranch.create({ data: { vendorId: shop.id, regionId: liveRegion.id, label: `فرع الروشتات ${viewport}`, addressText: 'عنوان مصطنع للاختبار', latitude: 28.1, longitude: 30.75 } });
    const owner = await user('MERCHANT', `صيدلي الروشتات ${viewport}`, { branches: { create: { branchId: place.id } } });
    const ill = await db.user.create({ data: { phone: phone(), displayName: `عميل بروشتة ${viewport} ${run}`, role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC' } });
    const talk = await db.pharmacyConversation.create({ data: { customerId: ill.id, branchId: place.id, lastMessageAt: new Date() } }), said = { conversationId: talk.id };
    // The browser reads the picture from its bytes, so a small PNG stands in for the photo a phone would send.
    await db.pharmacyChatMessage.create({ data: { ...said, senderId: ill.id, senderRole: 'CUSTOMER', kind: 'PHOTO', clientKey: `${run}-${viewport}-photo`, body: 'صورة', photo: { create: { bytes: paper, width: 300, height: 400, sha256: 'a'.repeat(64) } } } });
    const sent = await db.pharmacyChatMessage.create({ data: { ...said, senderId: owner.id, senderRole: 'MERCHANT', kind: 'INVOICE', clientKey: `${run}-${viewport}-old`, body: 'فاتورة' } });
    const number = `RX-${100000 + randomBytes(2).readUInt16BE() + (viewport === 'mobile' ? 100000 : 0)}`;
    const old = await db.pharmacyInvoice.create({ data: { number, conversationId: talk.id, messageId: sent.id, customerId: ill.id, branchId: place.id, issuedById: owner.id, totalPiasters: 9000, lines: { create: [{ position: 0, name: 'دوا تجريبي قديم', qty: 2, unitPricePiasters: 4500 }] } } });
    const basket = await db.cart.create({ data: { customerId: ill.id, regionId: liveRegion.id } });
    await db.pharmacyInvoice.update({ where: { id: old.id }, data: { cartId: basket.id } });
    const ordered = await db.order.create({ include: { vendorOrders: { include: { items: true } } }, data: { customerId: ill.id, regionId: liveRegion.id, idempotencyKey: `${run}-rx-${viewport}`, status: 'CONFIRMED', isSandbox: false, deliveryFeePiasters: 1500, destinationText: 'عنوان عميل مصطنع', destinationLat: 28.11, destinationLng: 30.76, productsTotalPiasters: 9000,
      vendorOrders: { create: { branchId: place.id, status: 'PREPARING', itemTotalPiasters: 9000, items: { create: { productNameSnapshot: `طلب صيدلية ${number}`, qty: 1, unitPricePiasters: 9000, totalPiasters: 9000 } } } } } });
    await db.pharmacyInvoice.update({ where: { id: old.id }, data: { status: 'ORDERED', cartId: null, closedAt: new Date(), orderItemId: ordered.vendorOrders[0].items[0].id, version: 1 } });
    prescriptions[viewport] = { phone: owner.phone, name: owner.displayName, customer: ill.displayName, ordered: number };
  }
  process.stdout.write(JSON.stringify({
    run, password, region: { id: region.id, name: region.name }, vendor: vendor.name, branch: branch.label, product: product.name,
    superAdmin: { phone: superAdmin.phone, name: superAdmin.displayName }, merchant: { phone: merchant.phone, name: merchant.displayName },
    staff, orders, live, shops, reports, commission, chats, clinics, prescriptions,
  }));
} finally { await db.$disconnect(); }
