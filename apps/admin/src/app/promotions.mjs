import { scaled, unscaled } from './management.mjs';
import { fill } from '../l10n/text.mjs';
import { ApiError, egp } from './web-session.mjs';

/** Coupons and promotions (F10.6). Real orders cannot use them until owner decision D12; the screens say so. */
export const promotionKinds = { FIXED_GOODS: 'مبلغ ثابت من المنتجات', PERCENT_GOODS: 'نسبة من المنتجات', DELIVERY_FEE: 'خصم على التوصيل' };
export const fundingLabels = { PLATFORM: 'طيارك بتتحمل الخصم', MERCHANT: 'المحل بيتحمل الخصم' };
export const promotionStates = {
  DRAFT: { label: 'مسودة', tone: 'neutral' },
  ACTIVE: { label: 'شغال', tone: 'success' },
  PAUSED: { label: 'متوقف مؤقتًا', tone: 'warning' },
  ENDED: { label: 'انتهى', tone: 'neutral' },
};
export const merchantAnswers = { ACCEPTED: { label: 'المحل وافق', tone: 'success' }, DECLINED: { label: 'المحل رفض', tone: 'danger' } };
/** The same words the customer app shows. */
export const promotionReasons = {
  NOT_FOUND: 'الكود ده مش موجود.', NOT_STARTED: 'العرض لسه مابدأش.', EXPIRED: 'العرض خلص.', MIN_TOTAL: 'الطلب أقل من الحد الأدنى للعرض.',
  LIMIT_REACHED: 'العرض خلص عدده.', CUSTOMER_LIMIT: 'إنت استخدمت العرض ده قبل كده.', OTHER_REGION: 'الكود ده مش موجود.', OTHER_BRANCH: 'العرض ده لمحل مش في سلتك.', PAUSED: 'العرض متوقف دلوقتي.',
};

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const maybe = value => value === null ? null : count(value);
const day = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : bad();
const known = (value, labels) => Object.hasOwn(labels, value) ? value : bad();

export function parsePromotion(row) {
  if (!row || typeof row !== 'object') bad();
  id(row.id); id(row.regionId); if (typeof row.code !== 'string' || !/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(row.code)) bad();
  known(row.kind, promotionKinds); known(row.funding, fundingLabels); known(row.status, promotionStates);
  if (row.merchantAnswer !== null) known(row.merchantAnswer, merchantAnswers);
  for (const key of ['amountPiasters', 'percentBps', 'maxDiscountPiasters', 'budgetPiasters', 'remainingBudgetPiasters']) maybe(row[key]);
  for (const key of ['minGoodsPiasters', 'perCustomerLimit', 'totalLimit', 'version', 'redeemedCount', 'spentPiasters', 'remainingUses']) count(row[key]);
  day(row.startsAt); day(row.endsAt); if (row.branchId !== null) id(row.branchId);
  const u = row.usage; if (!u || typeof u !== 'object') bad();
  for (const key of ['redemptions', 'sandboxRedemptions', 'released', 'goodsDiscountPiasters', 'deliveryDiscountPiasters']) count(u[key]);
  return row;
}
export function parsePromotions(page) {
  if (!page || !Array.isArray(page.items) || typeof page.realOrdersEnabled !== 'boolean' || !page.totals) bad();
  for (const funding of Object.keys(fundingLabels)) { const t = page.totals[funding]; if (!t) bad(); count(t.redemptions); count(t.goodsDiscountPiasters); count(t.deliveryDiscountPiasters); }
  return { items: page.items.map(parsePromotion), totals: page.totals, realOrdersEnabled: page.realOrdersEnabled };
}
export function parseMerchantPromotions(page) {
  if (!page || !Array.isArray(page.items)) bad();
  return page.items.map(row => { const p = parsePromotion(row); if (p.funding !== 'MERCHANT') bad(); return p; });
}

/** Cairo wall-clock time from `<input type="datetime-local">` to an exact UTC instant, summer time included. */
export function cairoInstant(local) {
  const match = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/.exec(String(local ?? '').trim());
  if (!match) throw new ApiError(400, 'اختار التاريخ والساعة.');
  const [, y, mo, d, h, mi] = match.map(Number), wall = Date.UTC(y, mo - 1, d, h, mi);
  const offset = at => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(at)).map(x => [x.type, x.value])); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - at; };
  let at = wall - offset(wall); at = wall - offset(at);
  return new Date(at).toISOString();
}
/** The reverse, to fill an edit form. */
export function cairoLocal(iso) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

const money = (value, label, min = 0) => scaled(value, 100, label, { min, max: 100_000_000 });
const blank = value => !String(value ?? '').trim();
/** Form values (pounds, percent, Cairo time) to the exact API body. Throws a 400 ApiError naming the field. */
export function promotionFrom(form, reason) {
  const kind = known(form.kind, promotionKinds), funding = known(form.funding, fundingLabels);
  const code = String(form.code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code)) throw new ApiError(400, 'الكود: من 3 لـ 32 حرف إنجليزي أو رقم أو شرطة.');
  const percent = () => scaled(form.percent, 100, 'النسبة', { min: 1, max: 10000 });
  const body = { code, kind, funding, branchId: blank(form.branchId) ? null : String(form.branchId), amountPiasters: null, percentBps: null, maxDiscountPiasters: null,
    minGoodsPiasters: blank(form.minGoods) ? 0 : money(form.minGoods, 'الحد الأدنى'), startsAt: cairoInstant(form.startsAt), endsAt: cairoInstant(form.endsAt),
    perCustomerLimit: scaled(form.perCustomer, 1, 'مرات العميل', { min: 1, max: 10_000_000 }), totalLimit: scaled(form.total, 1, 'إجمالي المرات', { min: 1, max: 10_000_000 }),
    budgetPiasters: blank(form.budget) ? null : scaled(form.budget, 100, 'الميزانية', { min: 1, max: 2_000_000_000 }), reason };
  if (kind === 'FIXED_GOODS' || (kind === 'DELIVERY_FEE' && form.amountMode !== 'PERCENT')) body.amountPiasters = money(form.amount, 'قيمة الخصم', 1);
  else { body.percentBps = percent(); if (kind === 'PERCENT_GOODS' || !blank(form.cap)) body.maxDiscountPiasters = money(form.cap, 'أقصى خصم', 1); }
  if (Date.parse(body.endsAt) <= Date.parse(body.startsAt)) throw new ApiError(400, 'النهاية لازم تكون بعد البداية.');
  if (body.perCustomerLimit > body.totalLimit) throw new ApiError(400, 'مرات العميل الواحد أكتر من إجمالي المرات.');
  if (funding === 'MERCHANT' && !body.branchId) throw new ApiError(400, 'العرض اللي المحل بيتحمله لازم يكون لفرع واحد.');
  return body;
}
/** A promotion back to form values for editing. */
export const promotionForm = p => ({ code: p.code, kind: p.kind, funding: p.funding, branchId: p.branchId ?? '', amountMode: p.percentBps === null ? 'AMOUNT' : 'PERCENT', amount: unscaled(p.amountPiasters, 100), percent: unscaled(p.percentBps, 100),
  cap: unscaled(p.maxDiscountPiasters, 100), minGoods: unscaled(p.minGoodsPiasters, 100), startsAt: cairoLocal(p.startsAt), endsAt: cairoLocal(p.endsAt), perCustomer: String(p.perCustomerLimit), total: String(p.totalLimit), budget: unscaled(p.budgetPiasters, 100) });

const pct = bps => `${bps / 100}%`;
/** One line in Egyptian Arabic, e.g. «12.5% من المنتجات، بحد أقصى 10.00 ج.م». Built with `fill` so the screen can translate it. */
export function describeRule(p) {
  const delivery = p.kind === 'DELIVERY_FEE';
  let rule;
  if (p.amountPiasters !== null) rule = fill(delivery ? '{amount} من رسوم التوصيل' : '{amount} من المنتجات', { amount: egp(p.amountPiasters) });
  else if (p.maxDiscountPiasters !== null) rule = fill(delivery ? '{percent} من رسوم التوصيل، بحد أقصى {cap}' : '{percent} من المنتجات، بحد أقصى {cap}', { percent: pct(p.percentBps), cap: egp(p.maxDiscountPiasters) });
  else rule = fill(delivery ? '{percent} من رسوم التوصيل' : '{percent} من المنتجات', { percent: pct(p.percentBps) });
  if (p.minGoodsPiasters) return fill(delivery ? '{rule} • لطلب منتجاته {min} أو أكتر • عمره ما يزيد عن رسوم التوصيل' : '{rule} • لطلب منتجاته {min} أو أكتر', { rule, min: egp(p.minGoodsPiasters) });
  return delivery ? fill('{rule} • عمره ما يزيد عن رسوم التوصيل', { rule }) : rule;
}

/** Which buttons a staff member sees, and why activation is blocked. Mirrors the server's two-person rule. */
export function promotionActions(p, canWrite) {
  const none = { edit: false, activate: false, blocked: null, pause: false, end: false };
  if (!canWrite) return none;
  let blocked = null;
  if (!['DRAFT', 'PAUSED'].includes(p.status)) blocked = null;
  else if (p.createdByMe || p.editedByMe) blocked = 'لازم زميل تاني غير اللي كتب الشروط يشغّل العرض.';
  else if (p.funding === 'MERCHANT' && p.merchantAnswer !== 'ACCEPTED') blocked = 'مستنيين موافقة المحل على الشروط دي.';
  else if (Date.parse(p.endsAt) <= Date.now()) blocked = 'ميعاد العرض خلص.';
  return { edit: p.status === 'DRAFT', activate: ['DRAFT', 'PAUSED'].includes(p.status) && !blocked, blocked, pause: p.status === 'ACTIVE', end: p.status !== 'ENDED' };
}
/** What happens if the staff member confirms; shown before every status change. */
export function consequence(action, p) {
  const who = p.funding === 'MERCHANT' ? fill('المحل ({branch}) هو اللي هيتحمل الخصم', { branch: p.branchLabel ?? 'الفرع' }) : 'طيارك هي اللي هتتحمل الخصم';
  const budget = p.budgetPiasters !== null ? egp(p.budgetPiasters) : null;
  if (action === 'activate') return budget === null
    ? fill('العرض {code} هيشتغل للعملاء: {rule}. {who}. لحد {total} مرة. الطلبات الحقيقية مش هتستخدمه لحد قرار الحسابات (D12).', { code: p.code, rule: describeRule(p), who, total: p.totalLimit })
    : fill('العرض {code} هيشتغل للعملاء: {rule}. {who}. لحد {total} مرة وميزانية {budget}. الطلبات الحقيقية مش هتستخدمه لحد قرار الحسابات (D12).', { code: p.code, rule: describeRule(p), who, total: p.totalLimit, budget });
  if (action === 'pause') return fill('العرض {code} هيقف للطلبات الجديدة. الطلبات اللي اتعملت بيه بتفضل بخصمها، وتقدر ترجّعه بموافقة زميل تاني.', { code: p.code });
  if (action === 'end') return fill('العرض {code} هيخلص نهائيًا ومش هيرجع تاني. الطلبات اللي اتعملت بيه بتفضل بخصمها.', { code: p.code });
  return budget === null
    ? fill('المحل هيوافق إنه يتحمل خصم {rule} على طلبات فرعه، لحد {total} مرة.', { rule: describeRule(p), total: p.totalLimit })
    : fill('المحل هيوافق إنه يتحمل خصم {rule} على طلبات فرعه، لحد {total} مرة وبحد {budget}.', { rule: describeRule(p), total: p.totalLimit, budget });
}
/** Money given so far, never mixed: goods discount and delivery discount stay apart. */
export const usageLine = p => p.remainingBudgetPiasters !== null
  ? fill('{count} طلب • خصم منتجات {goods} • خصم توصيل {delivery} • باقي من الميزانية {left}', { count: p.usage.redemptions, goods: egp(p.usage.goodsDiscountPiasters), delivery: egp(p.usage.deliveryDiscountPiasters), left: egp(p.remainingBudgetPiasters) })
  : fill('{count} طلب • خصم منتجات {goods} • خصم توصيل {delivery}', { count: p.usage.redemptions, goods: egp(p.usage.goodsDiscountPiasters), delivery: egp(p.usage.deliveryDiscountPiasters) });
