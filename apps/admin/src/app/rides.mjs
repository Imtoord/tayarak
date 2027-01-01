import { fill } from '../l10n/text.mjs';
import { scaled } from './management.mjs';
import { ApiError, egp } from './web-session.mjs';

/**
 * Personal rides (مشوار شخصي) for staff: the ride list, one ride's history, and the ride tariff.
 * See docs/production/PERSONAL_RIDE.md. The service decides everything; these only read and shape its answers.
 */
export const rideStages = {
  SEARCHING: { label: 'بيدوّر على مندوب', tone: 'warning' },
  ASSIGNED: { label: 'المندوب رايح للعميل', tone: 'info' },
  ARRIVED: { label: 'المندوب وصل', tone: 'info' },
  STARTED: { label: 'في الطريق', tone: 'info' },
  COMPLETED: { label: 'خلص', tone: 'success' },
  CANCELLED: { label: 'اتلغى', tone: 'neutral' },
};
export const rideFilters = [
  { value: 'OPEN', label: 'الشغالة' },
  { value: 'SEARCHING', label: 'بتدوّر على مندوب' },
  { value: 'COMPLETED', label: 'خلصت' },
  { value: 'CANCELLED', label: 'اتلغت' },
];
export const cancelledBy = { CUSTOMER: 'العميل', RIDER: 'المندوب (العميل مجاش)', STAFF: 'الإدارة', SYSTEM: 'النظام (مفيش مندوب في الوقت المحدد)' };
export const offerStates = { OFFERED: 'معروض دلوقتي', ACCEPTED: 'قبل', REJECTED: 'رفضه', EXPIRED: 'وقته خلص', REVOKED: 'اتسحب', RELEASED: 'قبل واعتذر بعدها' };
export const rideEvents = {
  REQUESTED: 'العميل طلب المشوار',
  OFFERS_CREATED: 'اتعرض على مندوبين',
  OFFERS_EXPIRED: 'وقت العروض خلص',
  OFFER_REJECTED: 'مندوب رفض',
  STAFF_NEEDED: 'محتاج تدخل الإدارة: مفيش مندوب فاضي',
  STAFF_OFFER_CREATED: 'الإدارة عرضته على مندوب',
  RIDER_ACCEPTED: 'مندوب قبل',
  RIDER_ARRIVED: 'المندوب وصل لنقطة الركوب',
  PRICE_PROPOSED: 'مندوب اقترح سعر',
  FARE_RAISED: 'العميل زوّد السعر',
  CUSTOMER_CHOSE_RIDER: 'العميل وافق على سعر مندوب',
  TRIP_STARTED: 'المشوار بدأ',
  TRIP_COMPLETED: 'المشوار خلص والأجرة اتسجلت',
  RIDER_RELEASED: 'المندوب اعتذر والمشوار رجع يدوّر',
  CANCELLED: 'المشوار اتلغى',
};

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const known = (value, labels) => typeof value === 'string' && Object.hasOwn(labels, value) ? value : bad();
const time = value => value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value))) ? value : bad();
const words = value => typeof value === 'string' ? value : bad();
const place = value => { if (!value || typeof value !== 'object' || typeof value.text !== 'string' || typeof value.lat !== 'number' || typeof value.lng !== 'number') bad(); return value; };

export function parseRide(row) {
  if (!row || typeof row !== 'object') bad();
  id(row.id); known(row.stage, rideStages); count(row.version); count(row.farePiasters); count(row.commissionPiasters);
  place(row.pickup); place(row.destination); words(row.customerName); time(row.createdAt);
  if (row.suggestedFarePiasters !== undefined) count(row.suggestedFarePiasters);
  if (row.riderId !== null) id(row.riderId);
  if (row.cancelledBy !== null && row.cancelledBy !== undefined) known(row.cancelledBy, cancelledBy);
  if (typeof row.needsStaff !== 'boolean') bad();
  if (row.commissionPiasters > row.farePiasters) bad();
  return row;
}
export function parseRides(page) {
  if (!page || !Array.isArray(page.items) || typeof page.open !== 'boolean' || typeof page.dispatchEnabled !== 'boolean' || !page.counts) bad();
  for (const key of ['searching', 'needsStaff', 'inHand']) count(page.counts[key]);
  return { items: page.items.map(parseRide), open: page.open, dispatchEnabled: page.dispatchEnabled, counts: page.counts, nextBefore: page.nextBefore === null ? null : id(page.nextBefore) };
}
export function parseRideDetail(row) {
  parseRide(row);
  if (!Array.isArray(row.offers) || !Array.isArray(row.events)) bad();
  for (const o of row.offers) { id(o.id); id(o.riderId); known(o.state, offerStates); count(o.pickupMeters); count(o.pickupSeconds); time(o.createdAt); if (o.proposedPiasters !== null && o.proposedPiasters !== undefined) count(o.proposedPiasters); }
  for (const e of row.events) { id(e.id); words(e.action); time(e.createdAt); }
  return row;
}

/** What a stage means for staff, in one line. */
export function rideLine(ride) {
  if (ride.stage === 'SEARCHING') return ride.needsStaff ? 'مفيش مندوب فاضي قبل المشوار. اعرضه على مندوب بإيدك أو اسأل العميل.' : 'بيتعرض على أقرب مندوبين.';
  if (ride.stage === 'CANCELLED') {
    const by = cancelledBy[ride.cancelledBy] ?? '—';
    return ride.cancelReason ? fill('لغاه: {by} • {reason}', { by, reason: ride.cancelReason }) : fill('لغاه: {by}', { by });
  }
  if (ride.stage === 'COMPLETED') return fill('العميل دفع {fare} كاش للمندوب، وعمولة طيارك {commission}.', { fare: egp(ride.farePiasters), commission: egp(ride.commissionPiasters) });
  return fill('مع {rider} • الأجرة {fare} كاش.', { rider: ride.riderName ?? 'مندوب', fare: egp(ride.farePiasters) });
}
export const eventLabel = action => rideEvents[action] ?? action;
/** The price a step of the bargain was about; null for every other step. */
export const eventFare = event => ['REQUESTED', 'PRICE_PROPOSED', 'FARE_RAISED', 'CUSTOMER_CHOSE_RIDER'].includes(event.action) && Number.isSafeInteger(event.detail?.farePiasters) ? event.detail.farePiasters : null;

/** The ride tariff form (pounds and percent) to the exact API body. Throws a 400 ApiError naming the field. */
export function rideTariffFrom(form, reason) {
  const body = { basePiasters: scaled(form.base, 100, 'فتح العداد'), perStartedKmPiasters: scaled(form.perKm, 100, 'الكيلو'), minPiasters: scaled(form.min, 100, 'أقل أجرة'), commissionBps: scaled(form.commission, 100, 'نسبة العمولة', { max: 10000 }), reason };
  if (body.basePiasters + body.perStartedKmPiasters + body.minPiasters === 0) throw new ApiError(400, 'الأجرة مينفعش تبقى صفر.');
  return body;
}
/** The same arithmetic as the service's rideFare (apps/api/src/rides/ride-quotes.ts); a test compares them. */
export function rideFareExample(tariff, meters) {
  const fare = Math.max(tariff.minPiasters, tariff.basePiasters + Math.ceil(meters / 1000) * tariff.perStartedKmPiasters);
  const commission = Number((BigInt(fare) * BigInt(tariff.commissionBps)) / 10000n);
  return { fare, commission, rider: fare - commission };
}
export function parseRideTariffs(page) {
  if (!page || !Array.isArray(page.tariffs) || typeof page.open !== 'boolean') bad();
  for (const t of page.tariffs) { id(t.id); known(t.vehicleType, { MOTORCYCLE: 1, BICYCLE: 1, TUKTUK: 1, CAR: 1 }); for (const key of ['version', 'basePiasters', 'perStartedKmPiasters', 'minPiasters', 'commissionBps']) count(t[key]); }
  return { open: page.open, tariffs: page.tariffs };
}
