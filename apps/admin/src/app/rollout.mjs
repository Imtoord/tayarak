// Pure helpers for the per-region rollout page (roadmap F13.8, docs/production/REGION_ROLLOUT.md). No DOM, no network.
import { ApiError } from './web-session.mjs';

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
export const serviceOrder = ['SHOP_ORDERS', 'ANYTHING_ORDERS', 'PARCELS', 'RIDES', 'CHAT'];
export const serviceLabels = {
  SHOP_ORDERS: { label: 'طلبات المحلات', setting: 'LIVE_COD_REGIONS' },
  ANYTHING_ORDERS: { label: 'اطلب أي حاجة', setting: 'ANYTHING_ORDERS_REGIONS' },
  PARCELS: { label: 'توصيل طرد', setting: 'PARCEL_REGIONS' },
  RIDES: { label: 'مشوار شخصي', setting: 'LIVE_RIDE_REGIONS' },
  CHAT: { label: 'المحادثة في الطلبات الحقيقية', setting: 'LIVE_CHAT_ENABLED' },
};
/** Why a service is closed, in words staff act on. */
export const closedReasons = {
  NOT_IN_SERVER_SETTINGS: 'مقفولة من إعدادات السيرفر. فتحها محتاج قرار المالك وتعديل الإعداد، مش من هنا.',
  SERVER_RULES_MISSING: 'المنطقة في إعدادات السيرفر بس ناقصها قواعد الفلوس، فهي مقفولة لحد ما تتظبط.',
  REGION_INACTIVE: 'المنطقة نفسها مقفولة.',
  STAFF_SWITCH: 'اتقفلت من هنا.',
  REGION_PAUSED: 'الطلبات الجديدة في المنطقة موقوفة مؤقتًا من صفحة المناطق.',
};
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
        return { service: row.service, open: row.open, closedBy: row.closedBy, serverOpen: row.serverOpen, switch: { enabled: sw.enabled, reason: maybe(sw.reason), version: sw.version, updatedAt: maybe(sw.updatedAt), updatedBy: maybe(sw.updatedBy) } };
      });
      if (services.map(s => s.service).join() !== serviceOrder.join()) bad();
      return { id: text(region.id), name: text(region.name), slug: text(region.slug), isActive: region.isActive, paused: region.paused, services };
    }),
  };
}
/** What the switch button does and says. A switch can only close; it never opens what the server settings keep closed. */
export function switchAction(row) {
  if (row.switch.enabled) return { enabled: false, label: 'اقفلها في المنطقة دي', prompt: 'ليه هتقفل الخدمة دي في المنطقة؟ الطلبات المفتوحة هتكمل عادي.' };
  return { enabled: true, label: 'شيل القفل', prompt: row.serverOpen ? 'ليه هترجّع الخدمة دي؟' : 'ليه هتشيل القفل؟ الخدمة هتفضل مقفولة من إعدادات السيرفر.' };
}
export function stateLabel(row) {
  return row.open ? { text: 'شغالة', tone: 'success' } : row.closedBy === 'REGION_PAUSED' ? { text: 'موقوفة مؤقتًا', tone: 'warning' } : { text: 'مقفولة', tone: row.closedBy === 'STAFF_SWITCH' ? 'danger' : 'neutral' };
}
