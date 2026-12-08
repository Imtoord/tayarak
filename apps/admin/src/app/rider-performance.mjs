import { ApiError } from './web-session.mjs';

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const optional = value => value === null ? null : count(value);
const rateOf = value => { const n = optional(value); if (n !== null && n > 10000) bad(); return n; };
const reasonOf = value => value === null || (typeof value === 'string' && value) ? value : bad();
const dayText = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : bad();
/** A figure is either a number or a reason it is missing, never both and never neither. */
const either = (figure, reason) => { if ((figure === null) === (reason === null)) bad(); };

export const performancePresets = [{ days: 7, label: 'آخر 7 أيام' }, { days: 30, label: 'آخر 30 يوم' }, { days: 92, label: 'آخر 92 يوم' }];

/** `from` and `to` as Cairo days, ending today, for the query string. */
export function performanceQuery(days, now = new Date()) {
  if (!performancePresets.some(p => p.days === days)) throw new ApiError(400, 'الفترة مش مدعومة.');
  const today = new Date(`${now.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })}T00:00:00Z`);
  const from = new Date(today.getTime() - (days - 1) * 86_400_000);
  return `from=${from.toISOString().slice(0, 10)}&to=${today.toISOString().slice(0, 10)}`;
}

/** What staff see of one Rider's figures. Strict: a malformed or inconsistent answer is refused. */
export function parsePerformance(row) {
  if (!row || row.informationalOnly !== true) bad();
  const { period, offers, onTime, deliveryDuration: duration, failedDeliveryRate: failed, rating } = row;
  if (!period || !offers || !onTime || !duration || !failed || !rating) bad();
  dayText(period.from); dayText(period.to); count(period.days); count(row.completedDeliveries);
  for (const key of ['received', 'accepted', 'rejected', 'expired', 'revoked', 'open']) count(offers[key]);
  rateOf(offers.acceptanceRateBps); reasonOf(offers.acceptanceRateReason); either(offers.acceptanceRateBps, offers.acceptanceRateReason);
  count(onTime.eligible); optional(onTime.onTime); rateOf(onTime.rateBps); reasonOf(onTime.reason); either(onTime.rateBps, onTime.reason);
  count(duration.samples); optional(duration.averageSeconds); reasonOf(duration.reason); either(duration.averageSeconds, duration.reason);
  if (failed.value !== null || typeof failed.reason !== 'string') bad();
  count(rating.count);
  if (rating.average !== null && !(typeof rating.average === 'number' && rating.average >= 1 && rating.average <= 5)) bad();
  if ((rating.average === null) !== (rating.count === 0)) bad();
  return row;
}

const number = new Intl.NumberFormat('ar-EG-u-nu-latn', { maximumFractionDigits: 1 });
/** Basis points as a percentage: 6667 -> "66.7%". */
export const percentText = bps => `${number.format(count(bps) / 100)}%`;
/** Whole seconds as minutes or hours. */
export function durationText(seconds) {
  const minutes = Math.round(count(seconds) / 60);
  if (minutes < 1) return 'أقل من دقيقة';
  if (minutes < 60) return `${number.format(minutes)} دقيقة`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return `${hours === 1 ? 'ساعة' : `${number.format(hours)} ساعات`}${rest ? ` و${number.format(rest)} دقيقة` : ''}`;
}
/** The rows the panel shows. A missing figure says "مش متاح" and why; nothing is estimated. */
export function performanceRows(row) {
  const missing = 'مش متاح', { offers, onTime, deliveryDuration: duration, rating } = row;
  return [
    { key: 'completed', label: 'طلبات اتسلّمت', value: number.format(row.completedDeliveries), note: 'طلبات حقيقية سلّمها المندوب في الفترة.' },
    { key: 'offers', label: 'العروض', value: number.format(offers.received), note: `اتقبل ${number.format(offers.accepted)} • اترفض ${number.format(offers.rejected)} • خلص وقتها ${number.format(offers.expired)} • اتلغى من النظام ${number.format(offers.revoked)}` },
    { key: 'acceptance', label: 'نسبة قبول العروض', value: offers.acceptanceRateBps === null ? missing : percentText(offers.acceptanceRateBps), note: offers.acceptanceRateBps === null ? 'مفيش عروض اتردّ عليها في الفترة.' : 'المقبول ÷ (المقبول + المرفوض + اللي خلص وقتها). اللي النظام لغاه مش محسوب.' },
    { key: 'onTime', label: 'التسليم في الميعاد', value: onTime.rateBps === null ? missing : percentText(onTime.rateBps), note: onTime.rateBps === null ? 'مفيش طلب ليه ميعاد تسليم متسجّل.' : `${number.format(onTime.onTime)} من ${number.format(onTime.eligible)} طلب ليه ميعاد تسليم.` },
    { key: 'duration', label: 'متوسط وقت التوصيل', value: duration.averageSeconds === null ? missing : durationText(duration.averageSeconds), note: duration.averageSeconds === null ? 'مفيش طلب وقت الاستلام والتسليم متسجّلين فيه.' : `من آخر استلام من المحل لحد التسليم، على ${number.format(duration.samples)} طلب.` },
    { key: 'failed', label: 'التسليمات الفاشلة', value: missing, note: 'النظام مش بيسجّل التسليم الفاشل، فمفيش نسبة. إلغاء الطلب مش بيتحسب على المندوب.' },
    { key: 'rating', label: 'التقييم', value: rating.count === 0 ? missing : `${number.format(rating.average)} من 5`, note: rating.count === 0 ? 'لسه مفيش تقييمات منشورة.' : `${number.format(rating.count)} تقييم منشور من عملاء حقيقيين، على كل الفترات.` }
  ];
}
