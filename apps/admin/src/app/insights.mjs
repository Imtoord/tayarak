// Pure helpers for the metrics section of the overview and for the audit explorer. No DOM, no network.
import { formatDate } from '../l10n/l10n.mjs';
import { fill } from '../l10n/text.mjs';
import { ApiError } from './web-session.mjs';

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const day = 86400000;
export const maxDays = 92;
export const presets = [{ value: 'today', label: 'النهارده' }, { value: 'week', label: '7 أيام' }, { value: 'month30', label: '30 يوم' }, { value: 'month', label: 'الشهر ده' }, { value: 'custom', label: 'فترة مخصصة' }];

const isoDay = time => new Date(time).toISOString().slice(0, 10);
export function parseDay(value) {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return null;
  const time = Date.UTC(+match[1], +match[2] - 1, +match[3]);
  return isoDay(time) === value ? time : null;
}
/** The Cairo calendar date of an instant, as YYYY-MM-DD. */
export function cairoDay(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
/** from/to for a preset, ending today (Cairo). `custom` keeps what was typed. */
export function presetRange(preset, today, custom = { from: today, to: today }) {
  const end = parseDay(today);
  if (end === null) throw new RangeError('today');
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'week') return { from: isoDay(end - 6 * day), to: today };
  if (preset === 'month30') return { from: isoDay(end - 29 * day), to: today };
  if (preset === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  return { from: custom.from, to: custom.to };
}
/** An Arabic message when the range cannot be asked for, otherwise null. */
export function rangeProblem(from, to) {
  const a = parseDay(from), b = parseDay(to);
  if (a === null || b === null) return 'اكتب تاريخ البداية والنهاية كاملين.';
  if (a > b) return 'تاريخ البداية لازم يكون قبل النهاية.';
  if ((b - a) / day + 1 > maxDays) return fill('الفترة أقصاها {days} يوم.', { days: maxDays });
  return null;
}

// Western digits, like every amount the portal and the apps show (one numeral system, UI-09).
const group = text => text.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** Whole piasters (a number, or a decimal string from the API for very large sums) as pounds, without the currency. */
export function formatPounds(piasters) {
  if (typeof piasters === 'number' && !Number.isSafeInteger(piasters)) return bad();
  if (typeof piasters === 'string' && !/^-?\d{1,30}$/.test(piasters)) return bad();
  if (typeof piasters !== 'number' && typeof piasters !== 'string') return bad();
  const value = BigInt(piasters), negative = value < 0n, abs = negative ? -value : value;
  const whole = group(String(abs / 100n)), cents = abs % 100n;
  return `${negative ? '-' : ''}${whole}${cents ? `.${String(cents).padStart(2, '0')}` : ''}`;
}
export const formatEgp = piasters => fill('{amount} ج.م', { amount: formatPounds(piasters) });
export const formatCount = value => group(String(value));
/** A metric value as text, by its unit. */
export const formatValue = (unit, value) => unit === 'piasters' ? formatEgp(value) : formatCount(value);

/** How a value moved against the previous period. `pct` is rounded to one decimal; a change from zero has no percentage. */
export function changePercent(current, previous) {
  if (current === null || previous === null || current === undefined || previous === undefined) return { kind: 'none', pct: null };
  const [a, b] = [Number(current), Number(previous)];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { kind: 'none', pct: null };
  if (a === b) return { kind: 'flat', pct: 0 };
  if (b === 0) return { kind: 'new', pct: null };
  return { kind: a > b ? 'up' : 'down', pct: Math.round(Math.abs((a - b) / b) * 1000) / 10 };
}
export function changeText(change) {
  if (change.kind === 'flat') return 'زي الفترة اللي قبلها';
  if (change.kind === 'new') return 'مفيش رقم قبل كده للمقارنة';
  if (change.kind === 'none') return '';
  return fill(change.kind === 'up' ? 'زيادة {pct}%' : 'نقص {pct}%', { pct: change.pct });
}

/** Labels and the exact definition text of docs/production/METRICS.md (the test compares them). */
export const metricInfo = {
  ordersPlaced: { label: 'طلبات اتعملت', definition: 'عدد الطلبات الحقيقية اللي اتعملت في الفترة، من غير المسودات، حتى لو اتلغت بعد كده.' },
  ordersDelivered: { label: 'طلبات اتسلمت', definition: 'عدد الطلبات الحقيقية اللي اتسلمت في الفترة، محسوبة بيوم التسليم مش بيوم الطلب.' },
  ordersCancelled: { label: 'طلبات ملغية', definition: 'عدد الطلبات الحقيقية اللي بقت ملغية، محسوبة بيوم طلب الإلغاء. الطلب اللي لسه مستني مرتجع مش محسوب.' },
  averageOrderValue: { label: 'متوسط ثمن البضاعة في الطلب', definition: 'متوسط ثمن البضاعة في الطلب الواحد من الطلبات اللي اتعملت في الفترة، من غير رسوم التوصيل.' },
  grossMerchandiseValue: { label: 'قيمة البضاعة المسلّمة (مش إيراد المنصة)', definition: 'قيمة البضاعة في الطلبات اللي اتسلمت في الفترة. دي فلوس المحلات مش إيراد المنصة.' },
  deliveryFees: { label: 'رسوم التوصيل المحصّلة', definition: 'رسوم التوصيل اللي اتحصّلت من العملاء في الطلبات اللي اتسلمت في الفترة. المنصة بتاخد منها العمولة بس.' },
  platformCommissionAccrued: { label: 'عمولة مستحقة للمنصة', definition: 'العمولة المستحقة على المندوبين من كل اللي اتسلم في الفترة: الطلبات والطرود و«اطلب أي حاجة» والمشاوير. دي مستحقة مش اتحصّلت، وعمولة المحلات في صفحة «العمولة».' },
  commissionCollected: { label: 'عمولة اتحصّلت', definition: 'العمولة اللي المندوبين دفعوها واتأكدت من موظف في الفترة. اللي لسه مستني تأكيد أو متنازع عليه مش محسوب.' },
  activeCustomers: { label: 'عملاء نشطين', definition: 'عدد العملاء المختلفين اللي عملوا طلب حقيقي في الفترة.' },
  returningCustomers: { label: 'عملاء رجعوا تاني', definition: 'عملاء طلبوا في الفترة دي وكانوا طلبوا كمان في الفترة اللي قبلها.' },
  activeMerchants: { label: 'فروع نشطة', definition: 'عدد الفروع المختلفة اللي جالها طلب حقيقي في الفترة.' },
  cancellationReasons: { label: 'أسباب الإلغاء', definition: 'أسباب الإلغاء بتتكتب بنص حر ومفيش تصنيفات، فمش ممكن نحسب توزيع صح.' },
};
export const metricOrder = Object.keys(metricInfo);
export const unavailableReasons = { NO_ORDERS_IN_PERIOD: 'مفيش طلبات في الفترة دي', FREE_TEXT_ONLY: 'الأسباب بتتكتب بنص حر ومفيش تصنيفات' };
const units = { ordersPlaced: 'count', ordersDelivered: 'count', ordersCancelled: 'count', averageOrderValue: 'piasters', grossMerchandiseValue: 'piasters', deliveryFees: 'piasters', platformCommissionAccrued: 'piasters', commissionCollected: 'piasters', activeCustomers: 'count', returningCustomers: 'count', activeMerchants: 'count', cancellationReasons: 'count' };

export const seriesFields = ['ordersPlaced', 'ordersDelivered', 'ordersCancelled', 'grossMerchandiseValuePiasters', 'deliveryFeesPiasters', 'commissionAccruedPiasters', 'commissionCollectedPiasters'];
const amount = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 || typeof value === 'string' && /^\d{1,30}$/.test(value) ? value : bad();
const period = row => { if (!row || parseDay(row.from) === null || parseDay(row.to) === null || !Number.isInteger(row.days)) bad(); return { from: row.from, to: row.to, days: row.days }; };
export function parseMetrics(body) {
  if (!body || typeof body !== 'object' || !body.metrics || !body.series) bad();
  const metrics = {};
  for (const key of metricOrder) {
    const row = body.metrics[key];
    if (!row || row.definition !== key || row.unit !== units[key]) bad();
    for (const side of [row.current, row.previous]) if (side !== null) amount(side);
    if (row.unavailable !== undefined && !(row.unavailable in unavailableReasons)) bad();
    if (row.current === null && row.unavailable === undefined) bad();
    metrics[key] = { definition: key, unit: row.unit, current: row.current, previous: row.previous, unavailable: row.unavailable ?? null };
  }
  const days = list => { if (!Array.isArray(list)) bad(); return list.map(row => { if (!row || parseDay(row.date) === null) bad(); for (const field of seriesFields) amount(row[field]); return row; }); };
  const result = { period: period(body.period), previousPeriod: period(body.previousPeriod), metrics, series: { current: days(body.series.current), previous: days(body.series.previous) } };
  if (result.series.current.length !== result.period.days || result.series.previous.length !== result.previousPeriod.days) bad();
  return result;
}

/**
 * Bar chart geometry in a fixed viewBox. Values are scaled to a rounded-up maximum so the tallest bar never
 * touches the top and a zero bar is flat. Several series sit side by side inside each day's slot.
 */
export function niceMax(value) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value)), unit = value / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}
export function chartScale(series, { width = 640, height = 220, left = 8, right = 8, top = 10, bottom = 8 } = {}) {
  const count = Math.max(0, ...series.map(values => values.length)), kinds = series.length || 1;
  const max = niceMax(Math.max(0, ...series.flat().map(Number)));
  const inner = { w: width - left - right, h: height - top - bottom }, slot = count ? inner.w / count : inner.w;
  const gap = Math.min(4, slot * 0.2), barWidth = Math.max(1, (slot - gap) / kinds);
  const bars = series.map(values => values.map((value, index) => {
    const h = inner.h * (Number(value) / max);
    return { x: left + index * slot + gap / 2 + 0, y: top + inner.h - h, width: barWidth, height: h, value };
  }));
  bars.forEach((row, kind) => row.forEach(bar => { bar.x += kind * barWidth; }));
  return { width, height, max, bars, baseline: top + inner.h };
}
/** Short day label for chart ticks and table rows, in Cairo terms (the dates are already Cairo days). */
export function dayLabel(date, locale = 'ar') {
  const time = parseDay(date);
  return time === null ? '' : formatDate(locale, new Date(time), { timeZone: 'UTC', day: 'numeric', month: 'short' });
}

export const auditLabels = {
  CLINIC_CREATED: 'إضافة عيادة', CLINIC_EDITED: 'تعديل عيادة', CLINIC_SWITCHED_ON: 'تشغيل عيادة', CLINIC_SWITCHED_OFF: 'وقف عيادة', CLINIC_IMAGE_UPLOADED: 'رفع صورة لعيادة', CLINIC_IMAGE_REMOVED: 'حذف صورة لعيادة', CLINIC_PATIENT_REVEALED: 'فتح بيانات مريض في شكوى', CLINIC_COMPLAINT_ANSWERED: 'رد على شكوى من عيادة',
  CLINIC_SETTINGS_SAVED: 'تعديل أسعار ومواعيد عيادة', CLINIC_DAY_CLOSED: 'قفل يوم في عيادة', CLINIC_DAY_OPENED: 'فتح يوم في عيادة', CLINIC_DELAY_SET: 'تسجيل تأخير في عيادة', CLINIC_STAFF_ADDED: 'إضافة موظف عيادة', CLINIC_STAFF_STARTED: 'تشغيل موظف عيادة', CLINIC_STAFF_STOPPED: 'وقف موظف عيادة',
  VENDOR_CREATED: 'إضافة محل', VENDOR_KIND_SET: 'تحديد نوع محل', MENU_SECTION_SET: 'تعديل قسم في منيو', BRANCH_CREATED: 'إضافة فرع', BRANCH_UPDATED: 'تعديل فرع', BRANCH_OPENED: 'فتح فرع', BRANCH_CLOSED: 'قفل فرع', BRANCH_PLACE_SET: 'تغيير مكان فرع',
  PRODUCT_CREATED: 'إضافة منتج', PRODUCT_UPDATED: 'تعديل منتج', PRODUCT_IMAGE_UPLOADED: 'رفع صورة منتج', PRODUCT_IMAGE_APPROVED: 'قبول صورة منتج', PRODUCT_IMAGE_REJECTED: 'رفض صورة منتج', PRODUCT_IMAGE_REMOVED: 'حذف صورة منتج',
  SHOP_IMAGE_UPLOADED: 'رفع صورة لمحل', SHOP_IMAGE_APPROVED: 'قبول صورة لمحل', SHOP_IMAGE_REJECTED: 'رفض صورة لمحل', SHOP_IMAGE_REMOVED: 'حذف صورة لمحل', BANNER_CREATED: 'إضافة بانر', BANNER_EDITED: 'تعديل بانر', BANNER_REMOVED: 'حذف بانر',
  RIDER_PHOTO_TAKEN: 'تصوير مندوب', RIDER_PHOTO_SUBMITTED: 'مندوب بعت صورته', RIDER_PHOTO_APPROVED: 'قبول صورة لمندوب', RIDER_PHOTO_REJECTED: 'رفض صورة لمندوب', RIDER_PHOTO_REMOVED: 'حذف صورة لمندوب',
  VEHICLE_POLICY_SET: 'تعديل حدود مركبة', TARIFF_VERSION_CREATED: 'إصدار سعر جديد', RIDE_TARIFF_VERSION_CREATED: 'إصدار أجرة مشوار جديدة', RIDER_SETTINGS_SET: 'تعديل مندوب', RIDER_STOPPED: 'إيقاف مندوب',
  ACCOUNT_CREATED: 'إنشاء حساب', ACCOUNT_UPDATED: 'تعديل حساب', ACCOUNT_DISABLED: 'إيقاف حساب', ACCOUNT_ENABLED: 'تفعيل حساب', ACCOUNT_SETUP_CODE_ISSUED: 'إصدار كود إعداد', ACCOUNT_MFA_RESET: 'إعادة ضبط التحقق بخطوتين',
  SANDBOX_RETURN_POLICY_SET: 'تعديل سياسة المرتجعات التجريبية', REGION_SERVICE_SET: 'قفل أو فتح خدمة في منطقة', AUDIT_LOG_VIEWED: 'فتح سجل المراجعة',
  LIVE_ORDER_CREATED: 'طلب حقيقي اتعمل', LIVE_ORDER_DELIVERED: 'طلب حقيقي اتسلم', LIVE_ORDER_CANCELLATION: 'إلغاء طلب حقيقي', ORDER_CANCELLATION_REQUESTED: 'طلب إلغاء',
  LIVE_SHOP_PAID: 'دفع للمحل', LIVE_SHOP_REFUND_RECORDED: 'استرداد من المحل', LIVE_COMMISSION_PAYMENT_RECORDED: 'تسجيل دفع عمولة', LIVE_REVERSAL_REQUESTED: 'طلب تصحيح قيد',
  SHOP_COMMISSION_SET: 'تغيير نسبة محل', SHOP_COMMISSION_PAYMENT_RECORDED: 'تسجيل دفع عمولة محل', SHOP_COMMISSION_PAYMENT_CONFIRMED: 'تأكيد دفع عمولة محل', SHOP_COMMISSION_PAYMENT_REFUSED: 'رفض دفع عمولة محل',
  SHOP_COMMISSION_WAIVER_REQUESTED: 'طلب إعفاء محل من عمولة', SHOP_COMMISSION_WAIVER_CONFIRMED: 'تأكيد إعفاء محل من عمولة', SHOP_COMMISSION_WAIVER_REFUSED: 'رفض إعفاء محل من عمولة',
  SHOP_COMMISSION_REVERSAL_REQUESTED: 'طلب إلغاء قيد عمولة محل', SHOP_COMMISSION_REVERSAL_CONFIRMED: 'تأكيد إلغاء قيد عمولة محل', SHOP_COMMISSION_REVERSAL_REFUSED: 'رفض إلغاء قيد عمولة محل',
  LIVE_VENDOR_ORDER_REFUSED: 'المحل رفض طلب', LIVE_GOODS_HANDED_OVER: 'تسليم بضاعة للمندوب', LIVE_GOODS_RETURNED: 'رجوع بضاعة',
  PICKUP_COLLECTED_STATED_BY_SHOP: 'المحل قال إن العميل استلم ودفع', PICKUP_NO_SHOW_CANCELLED: 'المحل لغى علشان العميل ما جاش', SANDBOX_CANCELLATION_RESOLVED: 'إنهاء إلغاء تجريبي', CHAT_REPORT_REVIEWED: 'مراجعة بلاغ محادثة',
};
export const entityLabels = { Vendor: 'محل', VendorBranch: 'فرع', Product: 'منتج', HomeBanner: 'بانر', Logistics: 'توصيل', User: 'حساب', Region: 'منطقة', Order: 'طلب', VendorOrder: 'جزء طلب من فرع', CashLedgerEntry: 'قيد نقدي', Rider: 'مندوب', RideTariff: 'أجرة مشوار', Clinic: 'عيادة', AuditLog: 'سجل المراجعة', ChatReport: 'بلاغ محادثة', PharmacyChatReport: 'بلاغ محادثة', CancellationRequest: 'طلب إلغاء' };
export function parseAudit(page) {
  if (!page || !Array.isArray(page.items) || !Array.isArray(page.actions) || !Array.isArray(page.entities)) bad();
  const text = value => typeof value === 'string' ? value : bad(), maybe = value => value === null ? null : text(value);
  return {
    items: page.items.map(row => { if (!row || !Number.isFinite(Date.parse(row.createdAt))) bad(); return { id: text(row.id), action: text(row.action), entityKind: text(row.entityKind), entityId: text(row.entityId), actorId: maybe(row.actorId), actorName: maybe(row.actorName), actorRole: maybe(row.actorRole), reason: maybe(row.reason), createdAt: row.createdAt }; }),
    nextBefore: page.nextBefore === null ? null : text(page.nextBefore), actions: page.actions.map(text), entities: page.entities.map(text),
  };
}
