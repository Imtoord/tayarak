// Pure helpers for the per-region rollout page (roadmap F13.8, docs/production/REGION_ROLLOUT.md). No DOM, no network.
import { ApiError } from './web-session.mjs';

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
export const serviceOrder = ['SHOP_ORDERS', 'ANYTHING_ORDERS', 'PARCELS', 'RIDES', 'CHAT', 'SHOP_PICKUP', 'PHARMACY_CHAT', 'SHOP_CHAT', 'CLINICS', 'PHARMACY_INVOICES'];
export const serviceLabels = {
  SHOP_ORDERS: { label: 'طلبات المحلات', setting: 'LIVE_COD_REGIONS' },
  ANYTHING_ORDERS: { label: 'اطلب أي حاجة', setting: 'ANYTHING_ORDERS_REGIONS' },
  PARCELS: { label: 'توصيل طرد', setting: 'PARCEL_REGIONS' },
  RIDES: { label: 'مشوار شخصي', setting: 'LIVE_RIDE_REGIONS' },
  CHAT: { label: 'المحادثة في الطلبات الحقيقية', setting: 'LIVE_CHAT_ENABLED' },
  // Closed by default: it opens only from here, inside real shop orders (docs/production/SHOP_PICKUP.md).
  SHOP_PICKUP: { label: 'استلام من المحل', setting: 'LIVE_COD_REGIONS' },
  // Closed by default too: a customer's questions to a pharmacy without an order (docs/production/PHARMACY_CHAT.md).
  PHARMACY_CHAT: { label: 'محادثة الصيدليات (من غير طلب)', setting: 'LIVE_CHAT_ENABLED' },
  // Closed by default too: a customer's questions and photos to any other shop before ordering (docs/production/SHOP_CHAT.md).
  SHOP_CHAT: { label: 'محادثة المحلات قبل الطلب', setting: 'LIVE_CHAT_ENABLED' },
  // Closed by default too: booking at a clinic and its queue (docs/production/CLINICS.md).
  CLINICS: { label: 'الدكاترة والعيادات', setting: 'CLINICS_ENABLED' },
  // Closed by default too: a pharmacy's priced invoice, ordered from the cart (docs/production/PHARMACY_INVOICES.md).
  PHARMACY_INVOICES: { label: 'فواتير الصيدليات', setting: 'PHARMACY_INVOICES_ENABLED' },
};
/** Why a service is closed, in words staff act on. */
export const closedReasons = {
  NOT_IN_SERVER_SETTINGS: 'مقفولة من إعدادات السيرفر. فتحها محتاج قرار المالك وتعديل الإعداد، مش من هنا.',
  SERVER_RULES_MISSING: 'المنطقة في إعدادات السيرفر بس ناقصها قواعد الفلوس، فهي مقفولة لحد ما تتظبط.',
  REGION_INACTIVE: 'المنطقة نفسها مقفولة.',
  STAFF_SWITCH: 'اتقفلت من هنا.',
  PARENT_CLOSED: 'الخدمة اللي بتشتغل جواها مقفولة في المنطقة دي.',
  REGION_PAUSED: 'الطلبات الجديدة في المنطقة موقوفة مؤقتًا من صفحة المناطق.',
};
/** Services that work only inside another one, and what to open first. */
const parentClosed = {
  SHOP_PICKUP: 'محتاجة «طلبات المحلات» تبقى مفتوحة الأول، وهي مقفولة هنا.',
  PHARMACY_CHAT: 'محتاجة «المحادثة في الطلبات الحقيقية» تبقى مفتوحة الأول، وهي مقفولة هنا.',
  SHOP_CHAT: 'محتاجة «المحادثة في الطلبات الحقيقية» تبقى مفتوحة الأول، وهي مقفولة هنا.',
  PHARMACY_INVOICES: 'محتاجة «طلبات المحلات» و«محادثة الصيدليات (من غير طلب)» يبقوا مفتوحين الأول، وفي منهم مقفول هنا.',
};
/** What a region's pause stops (docs/production/runbooks/disable-region.md): everything new but chat. */
const pausable = ['SHOP_ORDERS', 'ANYTHING_ORDERS', 'PARCELS', 'RIDES', 'SHOP_PICKUP', 'PHARMACY_INVOICES'];
/** Whether to offer the pause: to lift one, or to stop anything the server settings let run here, whichever services staff switched off. */
export const canPause = region => region.paused || region.services.some(row => row.serverOpen && pausable.includes(row.service));
/** Whether anything new really comes in here now: staff may have switched every one of them off without a pause. */
export const takesOrders = region => region.services.some(row => row.open && pausable.includes(row.service));
const text = value => typeof value === 'string' ? value : bad();
const maybe = value => value === null ? null : text(value);
export function parseRollout(body) {
  if (!body || typeof body !== 'object' || typeof body.canSwitch !== 'boolean' || !Array.isArray(body.regions) || !Number.isFinite(body.cacheSeconds)) bad();
  return {
    canSwitch: body.canSwitch, cacheSeconds: body.cacheSeconds,
    regions: body.regions.map(region => {
      if (!region || typeof region.isActive !== 'boolean' || typeof region.paused !== 'boolean' || !Array.isArray(region.services)) bad();
      const services = region.services.map(row => {
        if (!row || !serviceOrder.includes(row.service) || typeof row.open !== 'boolean' || typeof row.serverOpen !== 'boolean') bad();
        if (row.closedBy !== null && !(row.closedBy in closedReasons)) bad();
        if (row.open !== (row.closedBy === null)) bad();
        const sw = row.switch;
        if (!sw || typeof sw.enabled !== 'boolean' || !Number.isInteger(sw.version) || sw.version < 0) bad();
        if (row.closedByDefault !== undefined && typeof row.closedByDefault !== 'boolean') bad();
        return { service: row.service, open: row.open, closedBy: row.closedBy, serverOpen: row.serverOpen, closedByDefault: row.closedByDefault === true, switch: { enabled: sw.enabled, reason: maybe(sw.reason), version: sw.version, updatedAt: maybe(sw.updatedAt), updatedBy: maybe(sw.updatedBy) } };
      });
      if (services.map(s => s.service).join() !== serviceOrder.join()) bad();
      return { id: text(region.id), name: text(region.name), slug: text(region.slug), isActive: region.isActive, paused: region.paused, services };
    }),
  };
}
/** What the switch button does and says. A switch can only close; it never opens what the server settings keep closed. */
export function switchAction(row) {
  // A service closed by default is opened from here (still only where the server settings allow it).
  if (row.closedByDefault) return row.switch.enabled ? { enabled: false, label: 'اقفلها في المنطقة دي', prompt: 'ليه هتقفل الخدمة دي في المنطقة؟ الطلبات المفتوحة هتكمل عادي.' }
    : { enabled: true, label: 'افتحها في المنطقة دي', prompt: row.serverOpen ? 'ليه هتفتح الخدمة دي في المنطقة؟' : 'ليه هتفتحها؟ الخدمة هتفضل مقفولة من إعدادات السيرفر.' };
  if (row.switch.enabled) return { enabled: false, label: 'اقفلها في المنطقة دي', prompt: 'ليه هتقفل الخدمة دي في المنطقة؟ الطلبات المفتوحة هتكمل عادي.' };
  return { enabled: true, label: 'شيل القفل', prompt: row.serverOpen ? 'ليه هترجّع الخدمة دي؟' : 'ليه هتشيل القفل؟ الخدمة هتفضل مقفولة من إعدادات السيرفر.' };
}
/** Why it is closed; a service closed by default that nobody opened yet says so instead of "closed from here". */
export function closedText(row) {
  if (!row.closedBy) return '';
  if (row.closedBy === 'PARENT_CLOSED' && parentClosed[row.service]) return parentClosed[row.service];
  return row.closedBy === 'STAFF_SWITCH' && row.closedByDefault && row.switch.version === 0 ? 'مقفولة لحد ما المدير العام يفتحها من هنا.' : closedReasons[row.closedBy];
}
export function stateLabel(row) {
  return row.open ? { text: 'شغالة', tone: 'success' } : row.closedBy === 'REGION_PAUSED' ? { text: 'موقوفة مؤقتًا', tone: 'warning' } : { text: 'مقفولة', tone: row.closedBy === 'STAFF_SWITCH' ? 'danger' : 'neutral' };
}
