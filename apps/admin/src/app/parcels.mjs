// Parcel delivery in the portal (docs/production/PARCELS.md): the region's parcels, what needs staff, and the money.
import { ApiError } from './web-session.mjs';

export const parcelStages = {
  AWAITING_RIDER: { label: 'بيدوّر على مندوب', tone: 'warning' },
  RIDER_ASSIGNED: { label: 'المندوب رايح يستلم', tone: 'info' },
  PICKED_UP: { label: 'في الطريق للمستلم', tone: 'info' },
  DELIVERED: { label: 'اتسلّم', tone: 'success' },
  RETURNING: { label: 'راجع للراسل', tone: 'warning' },
  RETURNED: { label: 'رجع للراسل', tone: 'neutral' },
  CANCELLED: { label: 'اتلغى', tone: 'neutral' },
};
export const parcelSizes = { SMALL: 'صغير', MEDIUM: 'متوسط', LARGE: 'كبير' };
export const parcelPayers = { SENDER: 'الراسل عند الاستلام', RECIPIENT: 'المستلم عند التسليم' };
/** Why a Rider refused a parcel at pickup (sending rules, D17). */
export const parcelRefusals = { PROHIBITED: 'فيه حاجة ممنوعة', NOT_SEALED: 'مش مقفول كويس', TOO_BIG: 'أكبر من الحجم المختار', SENDER_ABSENT: 'الراسل مش موجود' };
/** When a parcel photo was taken: the Rider's at each step, or the sender's with a damage report. */
export const parcelPhotoStages = { PICKUP: 'وقت الاستلام', HANDOVER: 'وقت التسليم', RETURN: 'وقت الرجوع', CLAIM: 'صورة الراسل للمشكلة' };
export const parcelFilters ={ ACTIVE: 'شغالة', ATTENTION: 'محتاجة تدخل', DONE: 'خلصت', ALL: 'الكل' };

const active = ['AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKED_UP', 'RETURNING'];
const bad = () => { throw new ApiError(502, 'بيانات طرد غير صالحة من الخدمة'); };
const piasters = value => Number.isSafeInteger(value) && value >= 0 && value <= 2147483647 ? value : bad();
const words = (value, max = 500) => typeof value === 'string' && value.trim() && value.length <= max ? value : bad();
const maybe = value => value === null || value === undefined ? null : words(value);
const photo = f => f && typeof f === 'object' && parcelPhotoStages[f.stage] ? { id: words(f.id, 64), stage: f.stage, uploadedAt: words(f.uploadedAt, 40), deletedAt: maybe(f.deletedAt) } : bad();
const photos = list => list === undefined ? [] : Array.isArray(list) && list.length <= 12 ? list.map(photo) : bad();

/** One row of GET /api/parcels/staff, checked. */
export function parseParcel(row) {
  if (!row || typeof row !== 'object') bad();
  if (!parcelStages[row.stage] || !parcelSizes[row.size] || !parcelPayers[row.feePayer]) bad();
  return {
    id: words(row.id, 64), stage: row.stage, status: words(row.status, 40), createdAt: words(row.createdAt, 40),
    sender: words(row.sender, 120), pickupText: words(row.pickupText), dropoffText: words(row.dropoffText),
    size: row.size, feePayer: row.feePayer, deliveryFeePiasters: piasters(row.deliveryFeePiasters), commissionPiasters: piasters(row.commissionPiasters),
    feeCollected: row.feeCollected === true, riderName: maybe(row.riderName), codeLocked: row.codeLocked === true,
    codeAttempts: Number.isSafeInteger(row.codeAttempts) && row.codeAttempts >= 0 && row.codeAttempts <= 5 ? row.codeAttempts : bad(),
    returnReason: maybe(row.returnReason), refusedReason: row.refusedReason == null ? null : parcelRefusals[row.refusedReason] ? row.refusedReason : bad(),
    collectedPiasters: piasters(row.collectedPiasters), commissionAccruedPiasters: piasters(row.commissionAccruedPiasters), returnFeePiasters: piasters(row.returnFeePiasters),
    photos: photos(row.photos),
  };
}
export function parseParcels(rows) { return Array.isArray(rows) ? rows.map(parseParcel) : bad(); }

/** Needs staff now: a locked code, a parcel coming back, or no Rider found yet. */
export function needsAttention(p) { return p.codeLocked || p.stage === 'RETURNING' || p.stage === 'AWAITING_RIDER'; }

export function filterParcels(rows, filter) {
  if (filter === 'ACTIVE') return rows.filter(p => active.includes(p.stage));
  if (filter === 'ATTENTION') return rows.filter(needsAttention);
  if (filter === 'DONE') return rows.filter(p => !active.includes(p.stage));
  return rows;
}

/**
 * Counts and money of the rows shown, from the cash ledger as it stands: the cash Riders recorded (never a promise,
 * and with the trip back for a returned parcel) and the commission accrued, which only finished parcels have.
 */
export function parcelSummary(rows) {
  let collected = 0, commission = 0;
  for (const p of rows) {
    collected += p.collectedPiasters;
    commission += p.commissionAccruedPiasters;
  }
  return {
    active: rows.filter(p => active.includes(p.stage)).length,
    attention: rows.filter(needsAttention).length,
    delivered: rows.filter(p => p.stage === 'DELIVERED').length,
    returned: rows.filter(p => p.stage === 'RETURNED').length,
    collectedPiasters: collected, commissionPiasters: commission,
  };
}

/** Staff may cancel only before the Rider has the parcel. */
export function staffCanCancel(p) { return p.stage === 'AWAITING_RIDER' || p.stage === 'RIDER_ASSIGNED'; }
export function canUnlock(p) { return p.codeLocked || p.codeAttempts > 0; }
