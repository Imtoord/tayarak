// «استلام من المحل» on the shop's board (docs/production/SHOP_PICKUP.md). Pure helpers: no DOM, no network.
import { fill } from '../l10n/text.mjs';

/** The ready times a shop may promise when it accepts a pickup order; the service accepts these only. */
export const pickupReadyMinutes = [10, 15, 20, 30, 45];
const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit', hour12: true });

export const isPickup = order => order?.fulfilment === 'PICKUP';
/** "4:15" on the Cairo clock, the way a shop says it. Empty for a missing time. */
export function pickupClock(iso) {
  const ms = Date.parse(String(iso ?? ''));
  return Number.isFinite(ms) ? clock.format(new Date(ms)).replace(/\s?[AP]M$/, '') : '';
}
/** The line on a pickup card: what was promised, or that the customer is on the way. */
export function pickupLine(order) {
  if (!isPickup(order)) return '';
  if (order.status === 'PENDING') return 'العميل هيستلم من المحل ويدفعلك كاش. اختار هيبقى جاهز بعد كام دقيقة.';
  if (order.status === 'READY') return 'الطلب جاهز ومستني العميل ييجي يستلمه ويدفعلك.';
  if (['ACCEPTED', 'PREPARING'].includes(order.status) && order.expectedReadyAt) return fill('وعدت العميل يبقى جاهز الساعة {time}', { time: pickupClock(order.expectedReadyAt) });
  return '';
}
/** Whether "the customer did not come" may be pressed now (the service checks again). */
export const noShowOpen = (noShowFrom, now = Date.now()) => !!noShowFrom && Number.isFinite(Date.parse(noShowFrom)) && Date.parse(noShowFrom) <= now;
