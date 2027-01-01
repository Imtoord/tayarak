import { ApiError } from './web-session.mjs';
import { fill } from '../l10n/text.mjs';
import { cairoInstant, cairoLocal } from './promotions.mjs';
import { inboxLabels } from './inbox.mjs';

export const vehicleKinds = { MOTORCYCLE: 'موتوسيكل', BICYCLE: 'عجلة', TUKTUK: 'توك توك', CAR: 'عربية' };
export const vendorCategories = { RESTAURANT: 'مطعم', GROCERY: 'بقالة', BAKERY: 'مخبز', PHARMACY: 'صيدلية', OTHER: 'محل تاني' };
export const riderStates = {
  ACTIVE: { label: 'شغال', tone: 'success' },
  INACTIVE: { label: 'متوقف', tone: 'neutral' },
  SUSPENDED: { label: 'موقوف من الإدارة', tone: 'danger' },
};
export const orderStates = {
  DRAFT: { label: 'مسودة', tone: 'neutral' },
  PENDING_CONFIRMATION: { label: 'مستني تأكيد المحلات', tone: 'warning' },
  CONFIRMED: { label: 'اتأكد', tone: 'info' },
  PICKING_UP: { label: 'المندوب بيجمع', tone: 'info' },
  OUT_FOR_DELIVERY: { label: 'في الطريق للعميل', tone: 'info' },
  DELIVERED: { label: 'اتسلم', tone: 'success' },
  CANCELLATION_REQUESTED: { label: 'العميل طلب إلغاء', tone: 'danger' },
  CANCELLED: { label: 'اتلغى', tone: 'neutral' },
  DISPUTED: { label: 'نزاع', tone: 'danger' },
};
export const paymentLabels = { CASH_ON_DELIVERY: 'كاش عند الاستلام', INSTAPAY: 'إنستا باي', VODAFONE_CASH: 'فودافون كاش' };

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const optional = value => value === null ? null : count(value);
const list = (rows, parse) => Array.isArray(rows) ? rows.map(parse) : bad();
const known = (value, labels) => Object.hasOwn(labels, value) ? value : bad();

const instant = value => value === null || value === undefined || Number.isFinite(Date.parse(value)) ? value ?? null : bad();
export const parseProducts = rows => list(rows, row => { id(row.id); count(row.pricePiasters); optional(row.wasPricePiasters ?? null); instant(row.offerEndsAt); count(row.stockQuantity); count(row.version); optional(row.weightGrams); optional(row.volumeCm3); if (typeof row.name !== 'string' || typeof row.isAvailable !== 'boolean' || typeof row.isApproved !== 'boolean') bad(); picture(row.imageId); picture(row.pendingImageId); link(row.imageUrl); link(row.thumbUrl); return row; });
const picture = value => value === null || value === undefined ? null : id(value);
const shopState = value => { if (!value || typeof value !== 'object') bad(); picture(value.pendingImageId); if (value.shown !== null) { id(value.shown?.imageId); link(value.shown.imageUrl); link(value.shown.thumbUrl); } if (value.refusedBecause !== null && typeof value.refusedBecause !== 'string') bad(); return value; };
const link = value => value === null || value === undefined || typeof value === 'string' && value.length <= 300 ? value : bad();
export const parseWaiting = page => ({ items: parseProducts(page?.items).map(row => typeof row.vendorName === 'string' && typeof row.branchLabel === 'string' ? row : bad()), nextAfter: page.nextAfter ?? null });
/** A branch takes orders now: its own switch is on, and neither its hours nor a holiday keep it shut. Answers without the hours go by the switch. */
export const takesOrders = branch => branch.isActive && branch.openNow !== false;
export const parseVendors = rows => list(rows, row => { id(row.id); known(row.category, vendorCategories); if (row.kind) { id(row.kind.id); for (const key of ['nameAr', 'nameEn', 'emoji']) if (typeof row.kind[key] !== 'string') bad(); } list(row.branches, branch => { id(branch.id); id(branch.regionId); optional(branch.readyInSeconds); if (typeof branch.isActive !== 'boolean' || !['boolean', 'undefined'].includes(typeof branch.openNow)) bad(); instant(branch.nextOpensAt); return branch; }); if (row.pictures !== undefined) for (const kind of ['logo', 'cover']) shopState(row.pictures?.[kind]); return row; });
/** Every rider of the region, read in pages of 100. */
export async function readRiders(session, region) {
  const rows = [];
  for (let after = ''; ;) {
    const page = await session.request(`admin/riders?regionId=${encodeURIComponent(region)}${after ? `&after=${encodeURIComponent(after)}` : ''}`);
    if (!Array.isArray(page)) bad();
    rows.push(...page);
    if (page.length < 100 || rows.length >= 5000) return rows;
    after = page[page.length - 1].id;
  }
}
export const parseRiders = rows => list(rows, row => { id(row.id); id(row.userId); id(row.regionId); known(row.status, riderStates); known(row.vehicleType, vehicleKinds); count(row.operationVersion); count(row.activeMasterOrderCount); for (const key of ['capacityWeightGrams', 'capacityVolumeCm3', 'cashLimitPiasters', 'maxOrdersOverride']) optional(row[key]); if (!Array.isArray(row.cargoClasses) || !['WEEKLY', 'MONTHLY'].includes(row.settlementCycle)) bad(); return row; });
export function parseLogistics(value) {
  if (!value) bad();
  return { policies: list(value.policies, row => { known(row.vehicleType, vehicleKinds); count(row.version); for (const field of policyFields) count(row[field.name]); return row; }),
    tariffs: list(value.tariffs, row => { known(row.vehicleType, vehicleKinds); for (const key of ['version', 'basePiasters', 'perStartedKmPiasters', 'extraPickupPiasters', 'minPiasters', 'commissionBps']) count(row[key]); return row; }) };
}
export function parseOrders(page) {
  if (!page?.pageInfo) bad();
  return { items: list(page.items, row => { id(row.id); known(row.status, orderStates); count(row.vendorOrderCount); count(row.productsTotalPiasters); return { ...row, goodsPiasters: count(row.goodsPiasters ?? row.productsTotalPiasters) }; }), nextCursor: page.pageInfo.nextCursor ?? null };
}

/** One order in the search results: what it is, its state in words, and the page that shows its kind. A parcel and a ride have no /orders panel. */
export function foundOrder(row) {
  const at = { PARCEL: { kind: 'طرد', href: '/parcels' }, RIDE: { kind: 'مشوار', href: '/rides' } }[row.kind] ?? { kind: 'طلب', href: `/orders?id=${encodeURIComponent(row.id)}` };
  return { ...at, state: orderStates[row.status] ?? { label: 'الحالة محتاجة تحديث', tone: 'neutral' } };
}

/** What each audited action means to the person reading the log. */
export const activityLabels = { VENDOR_CREATED: 'ضاف محل', BRANCH_CREATED: 'ضاف فرع', BRANCH_UPDATED: 'عدّل فرع', BRANCH_OPENED: 'فتح فرع', BRANCH_CLOSED: 'قفل فرع', BRANCH_PLACE_SET: 'غيّر مكان فرع', VENDOR_KIND_SET: 'حدد نوع محل', MENU_SECTION_SET: 'عدّل قسم في منيو', PRODUCT_CREATED: 'ضاف منتج', PRODUCT_UPDATED: 'عدّل منتج', PRODUCT_IMAGE_UPLOADED: 'ضاف صورة لمنتج', PRODUCT_IMAGE_APPROVED: 'وافق على صورة منتج', PRODUCT_IMAGE_REJECTED: 'رفض صورة منتج', PRODUCT_IMAGE_REMOVED: 'شال صورة منتج', VEHICLE_POLICY_SET: 'غيّر حدود التشغيل', TARIFF_VERSION_CREATED: 'حط سعر جديد', RIDE_TARIFF_VERSION_CREATED: 'حط أجرة مشوار جديدة', SHOP_COMMISSION_SET: 'غيّر نسبة محل', RIDER_SETTINGS_SET: 'عدّل ملف مندوب', RIDER_STOPPED: 'وقف مندوب', ACCOUNT_CREATED: 'عمل حساب', ACCOUNT_UPDATED: 'عدّل حساب', ACCOUNT_DISABLED: 'قفل حساب', ACCOUNT_ENABLED: 'فتح حساب', ACCOUNT_SETUP_CODE_ISSUED: 'عمل كود تفعيل', ACCOUNT_MFA_RESET: 'لغى الخطوة التانية لحساب', SANDBOX_RETURN_POLICY_SET: 'غيّر سياسة المرتجعات', REGION_SERVICE_SET: 'قفل أو فتح خدمة في المنطقة',
  CLINIC_CREATED: 'ضاف عيادة', CLINIC_EDITED: 'عدّل بيانات عيادة', CLINIC_SWITCHED_ON: 'شغّل عيادة', CLINIC_SWITCHED_OFF: 'وقف عيادة', CLINIC_IMAGE_UPLOADED: 'ضاف صورة لعيادة', CLINIC_IMAGE_REMOVED: 'شال صورة عيادة', CLINIC_PATIENT_REVEALED: 'فتح بيانات مريض في شكوى', CLINIC_COMPLAINT_ANSWERED: 'رد على شكوى من عيادة',
  // The service lists these too (api management/overview.ts actions); without them one such row failed the whole log.
  SHOP_IMAGE_UPLOADED: 'ضاف صورة لمحل', SHOP_IMAGE_APPROVED: 'وافق على صورة محل', SHOP_IMAGE_REJECTED: 'رفض صورة محل', SHOP_IMAGE_REMOVED: 'شال صورة محل', BANNER_CREATED: 'ضاف بانر', BANNER_EDITED: 'عدّل بانر', BANNER_REMOVED: 'شال بانر', RIDER_PHOTO_TAKEN: 'صوّر مندوب', RIDER_PHOTO_SUBMITTED: 'بعت صورة مندوب', RIDER_PHOTO_APPROVED: 'وافق على صورة مندوب', RIDER_PHOTO_REJECTED: 'رفض صورة مندوب', RIDER_PHOTO_REMOVED: 'شال صورة مندوب' };
/** Each number opens the screen where somebody can act on it: everything the bell counts (inbox.mjs), and orders a shop has not answered. */
export const attention = [
  { key: 'needsDispatch', label: inboxLabels.needsDispatch, href: '/operations' },
  { key: 'waitingMerchant', label: 'طلبات فروع مستنية رد المحل', href: '/orders' },
  { key: 'cancellations', label: inboxLabels.cancellations, href: '/recovery' },
  { key: 'liveReturns', label: inboxLabels.liveReturns, href: '/recovery' },
  { key: 'supportOpen', label: inboxLabels.supportOpen, href: '/support' },
  { key: 'chatReports', label: inboxLabels.chatReports, href: '/support/reports' },
  { key: 'joinRequests', label: inboxLabels.joinRequests, href: '/join-requests' },
  { key: 'riderPhotos', label: inboxLabels.riderPhotos, href: '/riders' },
  { key: 'shopImages', label: inboxLabels.shopImages, href: '/vendors' },
  { key: 'productsToReview', label: inboxLabels.productsToReview, href: '/catalog' },
  { key: 'reviewAppeals', label: inboxLabels.reviewAppeals, href: '/support/reviews' },
  { key: 'clinicComplaints', label: inboxLabels.clinicComplaints, href: '/clinics/complaints' },
];
const overviewKeys = ['newToday', 'deliveredToday', 'activeOrders', 'ridersOnline', 'ridersActive', 'branchesClosed', ...attention.map(row => row.key)];
export function parseOverview(row) { if (!row) bad(); for (const key of overviewKeys) count(row[key]); return row; }
export function parseActivity(page) {
  if (!page) bad();
  return { items: list(page.items, row => { id(row.id); known(row.action, activityLabels); if (typeof row.subject !== 'string' || !Number.isFinite(Date.parse(row.createdAt))) bad(); return { ...row, subject: vehicleKinds[row.subject] ?? row.subject }; }), nextBefore: page.nextBefore ?? null };
}

/** Reads a typed decimal as an exact integer: 1.5 kg at scale 1000 is 1500. */
export function scaled(input, scale, label, { min = 0, max = 2147483647 } = {}) {
  const places = String(scale).length - 1;
  const value = String(input ?? '').trim().replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0)).replace(/\u066b/, '.');
  const match = /^(\d{1,10})(?:\.(\d+))?$/.exec(value);
  if (!match || (match[2] ?? '').length > places) throw new ApiError(400, places ? fill('{label}: اكتب رقم صحيح أو كسر لحد {places} خانات.', { label, places }) : fill('{label}: اكتب رقم صحيح.', { label }));
  const result = Number(BigInt(match[1]) * BigInt(scale) + BigInt((match[2] ?? '').padEnd(places, '0') || '0'));
  if (result < min || result > max) throw new ApiError(400, fill('{label}: الرقم خارج الحدود المسموحة.', { label }));
  return result;
}
export const unscaled = (value, scale) => value === null || value === undefined ? '' : String(value / scale);

/** Only what changed, so two people editing different fields still conflict on version. */
export function productChanges(product, form, reason, canReview) {
  const next = { name: String(form.name).trim(), section: String(form.section ?? '').trim() || null, description: String(form.description ?? '').trim() || null, pricePiasters: scaled(form.price, 100, 'السعر', { min: 1 }), stockQuantity: scaled(form.stock, 1, 'الكمية'), isAvailable: form.isAvailable === true };
  if (String(form.weight ?? '').trim()) next.weightGrams = scaled(form.weight, 1000, 'الوزن', { min: 1 });
  if (String(form.volume ?? '').trim()) next.volumeCm3 = scaled(form.volume, 1000, 'الحجم', { min: 1 });
  if (form.cargoClass) next.cargoClass = form.cargoClass;
  // «عروض» (docs/production/OFFERS.md): the price before the offer is shown struck out; the customer pays the price.
  const was = String(form.wasPrice ?? '').trim(), until = String(form.offerEndsAt ?? '').trim();
  next.wasPricePiasters = was ? scaled(was, 100, 'السعر قبل العرض', { min: 1 }) : null;
  if (next.wasPricePiasters !== null && next.wasPricePiasters <= next.pricePiasters) throw new ApiError(400, 'السعر قبل العرض لازم يكون أكبر من السعر.');
  // An unchanged end keeps its exact stored time; an end without an offer is dropped.
  next.offerEndsAt = !was || !until ? null : product?.offerEndsAt && cairoLocal(product.offerEndsAt) === until ? product.offerEndsAt : cairoInstant(until);
  if (canReview) next.isApproved = form.isApproved === true;
  if (!product) return { ...next, reason };
  // An older answer without a field means it is empty (null).
  const changed = Object.fromEntries(Object.entries(next).filter(([key, value]) => (product[key] ?? null) !== value));
  if (!Object.keys(changed).length) throw new ApiError(400, 'مفيش تغيير علشان يتحفظ.');
  return { ...changed, expectedVersion: product.version, reason };
}
/**
 * The quick "add a product" form (owner, 17 December 2026: one product at a time, by name, price and details, simple).
 * A size band stands in for the weight and volume delivery needs, so nobody types litres; the product shows to
 * customers at once, a shop's too (owner, 1 January 2027); only a pharmacy's waits for staff.
 */
export const productSizes = {
  SMALL: { label: 'خفيف', hint: 'أكل أو حاجة صغيرة، لحد كيلو', weightGrams: 1000, volumeCm3: 1500 },
  MEDIUM: { label: 'متوسط', hint: 'لحد 5 كيلو', weightGrams: 5000, volumeCm3: 8000 },
  LARGE: { label: 'تقيل', hint: 'أكتر من 5 كيلو', weightGrams: 15000, volumeCm3: 25000 },
};
export function quickProduct(form, staff) {
  const name = String(form.name ?? '').trim();
  if (name.length < 2 || name.length > 200) throw new ApiError(400, 'اكتب اسم المنتج.');
  const size = productSizes[form.size] ?? productSizes.SMALL;
  const stock = String(form.stock ?? '').trim();
  return {
    name, section: String(form.section ?? '').trim() || null, description: String(form.description ?? '').trim() || null,
    pricePiasters: scaled(form.price, 100, 'السعر', { min: 1 }), stockQuantity: stock ? scaled(stock, 1, 'الكمية') : 100, isAvailable: true,
    weightGrams: size.weightGrams, volumeCm3: size.volumeCm3, cargoClass: 'GENERAL', reason: 'منتج جديد من لوحة التحكم', ...(staff ? { isApproved: true } : {}),
  };
}

/** A pharmacy's edit to any of these sends its product back for review. */
export const needsReview = changes => ['name', 'section', 'description', 'weightGrams', 'volumeCm3', 'cargoClass'].some(key => key in changes);

/** The server needs a preparation time before any customer can get a delivery price. */
export const preparationSeconds = value => scaled(value, 1, 'وقت التجهيز', { max: 1440 }) * 60;
export const parseNewRiders = rows => list(rows, row => { id(row.id); if (typeof row.displayName !== 'string') bad(); return row; });
export const newRider = (userId, regionId) => ({ userId, regionId, operationVersion: 0, cargoClasses: [] });

export function riderChanges(rider, form, reason) {
  return { userId: rider.userId, regionId: rider.regionId, expectedVersion: rider.operationVersion, vehicleType: form.vehicleType, status: form.status, settlementCycle: form.settlementCycle,
    capacityWeightGrams: scaled(form.weight, 1000, 'أقصى وزن', { min: 1 }), capacityVolumeCm3: scaled(form.volume, 1000, 'أقصى حجم', { min: 1 }), cashLimitPiasters: scaled(form.cash, 100, 'حد الكاش'),
    maxOrdersOverride: String(form.maxOrders ?? '').trim() ? scaled(form.maxOrders, 1, 'عدد الطلبات', { min: 1 }) : null, cargoClasses: rider.cargoClasses.length ? rider.cargoClasses : ['GENERAL'], reason };
}
export function tariffFrom(form, reason) {
  return { basePiasters: scaled(form.base, 100, 'فتح العداد'), perStartedKmPiasters: scaled(form.perKm, 100, 'الكيلو'), extraPickupPiasters: scaled(form.extraPickup, 100, 'كل محل زيادة'), minPiasters: scaled(form.min, 100, 'أقل رسوم'), commissionBps: scaled(form.commission, 100, 'نسبة العمولة', { max: 10000 }), reason };
}
/** The same rule as the server's domain/pricing.mjs; a test compares both. */
export function tariffExample(tariff, vendors, km) {
  const fee = Math.max(tariff.minPiasters, tariff.basePiasters + Math.ceil(km) * tariff.perStartedKmPiasters + (vendors - 1) * tariff.extraPickupPiasters);
  const commission = Number((BigInt(fee) * BigInt(tariff.commissionBps)) / 10000n);
  return { fee, commission, rider: fee - commission };
}
/** The limits as staff think of them: what a Rider carries, joining orders on one trip, the offer, and the search circle. */
export const policyGroups = [{ key: 'LOAD', label: 'اللي المندوب يشيله' }, { key: 'JOIN', label: 'ضم الطلبات والوقت' }, { key: 'OFFER', label: 'العرض والصلاحية' }, { key: 'SEARCH', label: 'دايرة البحث عن مندوب' }];
export const policyFields = [
  { name: 'maxOrders', group: 'LOAD', label: 'أقصى طلبات مع المندوب', unit: 'طلبات', scale: 1, min: 1 },
  { name: 'maxWeightGrams', group: 'LOAD', label: 'أقصى وزن', unit: 'كجم', scale: 1000, min: 1 },
  { name: 'maxVolumeCm3', group: 'LOAD', label: 'أقصى حجم', unit: 'لتر', scale: 1000, min: 1 },
  { name: 'maxCashPiasters', group: 'LOAD', label: 'أقصى كاش مع المندوب', unit: 'ج.م', scale: 100 },
  { name: 'maxDetourSeconds', group: 'JOIN', label: 'أقصى زيادة وقت لضم طلب', unit: 'ثانية', scale: 1 },
  { name: 'maxDetourBps', group: 'JOIN', label: 'أقصى زيادة مسار لضم طلب', unit: '%', scale: 100, max: 10000 },
  { name: 'maxReadyWaitSeconds', group: 'JOIN', label: 'أقصى انتظار عند المحل', unit: 'ثانية', scale: 1 },
  { name: 'maxDeliverySeconds', group: 'JOIN', label: 'أقصى وقت للتوصيل', unit: 'ثانية', scale: 1, min: 1, max: 86400 },
  { name: 'offerTtlSeconds', group: 'OFFER', label: 'مهلة عرض الإدارة لمندوب بعينه', unit: 'ثانية', scale: 1, min: 1, max: 300 },
  { name: 'groupSize', group: 'OFFER', label: 'مندوبين في العرض الجماعي', unit: 'مندوبين', scale: 1, min: 1, max: 10 },
  { name: 'quoteTtlSeconds', group: 'OFFER', label: 'صلاحية السعر للعميل', unit: 'ثانية', scale: 1, min: 1, max: 300 },
  { name: 'locationMaxAgeSeconds', group: 'OFFER', label: 'أقدم موقع مقبول', unit: 'ثانية', scale: 1, min: 1, max: 300 },
  { name: 'routeMaxAgeSeconds', group: 'OFFER', label: 'أقدم مسار مقبول', unit: 'ثانية', scale: 1, min: 1, max: 300 },
  // Expanding search: the order goes to the Riders inside a circle around the shop (or the ride's pickup) that grows.
  { name: 'searchStartMeters', group: 'SEARCH', label: 'دايرة البحث في الأول', unit: 'متر', scale: 1, min: 100, max: 50000 },
  { name: 'searchStepMeters', group: 'SEARCH', label: 'الدايرة بتكبر كل مرة', unit: 'متر', scale: 1, min: 1, max: 50000 },
  { name: 'searchStepSeconds', group: 'SEARCH', label: 'الدايرة بتكبر كل', unit: 'ثانية', scale: 1, min: 1, max: 600 },
  { name: 'searchMaxMeters', group: 'SEARCH', label: 'أكبر دايرة بحث', unit: 'متر', scale: 1, min: 100, max: 50000 },
];
/** A saved limit in the unit people say: 1800 seconds are 30 minutes, 15000 metres are 15 km. The form still takes the unit it names. */
export function limitText(field, stored) {
  const plain = { value: unscaled(stored, field.scale), unit: field.unit };
  if (field.unit === 'ثانية' && stored >= 60 && stored % 60 === 0) return { value: String(stored / 60), unit: 'دقيقة' };
  if (field.unit === 'متر' && stored >= 1000 && stored % 100 === 0) return { value: String(stored / 1000), unit: 'كم' };
  return plain;
}
export function policyFrom(current, form, reason) {
  return { expectedVersion: current?.version ?? 0, ...Object.fromEntries(policyFields.map(field => [field.name, scaled(form[field.name], field.scale, field.label, field)])), cargoClasses: current?.cargoClasses?.length ? current.cargoClasses : ['GENERAL'], incompatibleCargoPairs: current?.incompatibleCargoPairs ?? [], reason };
}
/** Management answers carry the saved row, not the finance safety flags. */
export const accepted = row => row && typeof row === 'object' ? row : bad();
