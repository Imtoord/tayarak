import { scaled } from './management.mjs';
import { cairoInstant } from './promotions.mjs';
import { fill } from '../l10n/text.mjs';
import { ApiError, egp } from './web-session.mjs';

/** Referral campaigns and reward-abuse alerts (F10.8). No credit is granted until owner decision D13; the screens say so. */
export const campaignStates = {
  DRAFT: { label: 'مسودة', tone: 'neutral' },
  ACTIVE: { label: 'شغالة', tone: 'success' },
  PAUSED: { label: 'متوقفة مؤقتًا', tone: 'warning' },
  ENDED: { label: 'انتهت', tone: 'neutral' },
};
export const alertKinds = { SHARED_ADDRESS: 'عنوان قريب جدًا من عنوان صاحب الدعوة', BURST: 'دعوات كتير في يوم واحد' };
export const outcomes = { PENDING: 'لسه مستني أول طلب', REWARDED: 'اتصرفله الرصيد', WOULD_QUALIFY: 'كان هيستحق (الرصيد مقفول)', NOT_QUALIFIED: 'ماستحقش', REVERSED: 'اتلغى بعد مرتجع أو إلغاء' };

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const day = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : bad();
const known = (value, labels) => Object.hasOwn(labels, value) ? value : bad();

export function parseCampaign(row) {
  if (!row || typeof row !== 'object') bad();
  id(row.id); id(row.regionId); known(row.status, campaignStates); day(row.startsAt); day(row.endsAt);
  for (const key of ['referrerRewardPiasters', 'refereeRewardPiasters', 'minOrderGoodsPiasters', 'rewardMinGoodsPiasters', 'rewardValidDays', 'version']) count(row[key]);
  const s = row.stats; if (!s || typeof s !== 'object' || !s.rewards) bad();
  for (const key of ['decided', 'rewarded', 'wouldQualify', 'notQualified', 'reversed', 'wouldGrantPiasters']) count(s[key]);
  for (const key of ['granted', 'grantedPiasters', 'used', 'usedPiasters', 'revoked', 'reversedUsed', 'reversedUsedPiasters']) count(s.rewards[key]);
  return row;
}
export function parseCampaigns(page) {
  if (!page || !Array.isArray(page.items) || typeof page.rewardsEnabled !== 'boolean' || typeof page.realOrdersEnabled !== 'boolean' || typeof page.attachOpen !== 'boolean') bad();
  return { items: page.items.map(parseCampaign), rewardsEnabled: page.rewardsEnabled, realOrdersEnabled: page.realOrdersEnabled, attachOpen: page.attachOpen, addressRadiusMeters: count(page.addressRadiusMeters) };
}
export function parseAlerts(page) {
  if (!page || !Array.isArray(page.items)) bad();
  return page.items.map(a => { if (!a || typeof a !== 'object') bad(); id(a.id); id(a.referralId); id(a.referrerId); id(a.refereeId); known(a.kind, alertKinds); known(a.outcome, outcomes); day(a.createdAt); return a; });
}

const money = (value, label, min = 0) => scaled(value, 100, label, { min, max: 100_000_000 });
const blank = value => !String(value ?? '').trim();
/** Form values (pounds, days, Cairo time) to the exact API body. Throws a 400 ApiError naming the field. */
export function campaignFrom(form, reason) {
  const body = {
    startsAt: cairoInstant(form.startsAt), endsAt: cairoInstant(form.endsAt),
    referrerRewardPiasters: money(form.referrerReward, 'رصيد صاحب الدعوة', 1), refereeRewardPiasters: money(form.refereeReward, 'رصيد الصاحب الجديد', 1),
    minOrderGoodsPiasters: blank(form.minOrder) ? 0 : money(form.minOrder, 'أقل قيمة لأول طلب'), rewardMinGoodsPiasters: blank(form.rewardMin) ? 0 : money(form.rewardMin, 'أقل طلب لاستخدام الرصيد'),
    rewardValidDays: scaled(form.validDays, 1, 'صلاحية الرصيد', { min: 1, max: 366 }), reason,
  };
  if (Date.parse(body.endsAt) <= Date.parse(body.startsAt)) throw new ApiError(400, 'النهاية لازم تكون بعد البداية.');
  return body;
}

/** Which buttons a staff member sees, and why activation is blocked. Mirrors the server's two-person rule. */
export function campaignActions(c, canWrite, anotherActive) {
  if (!canWrite) return { activate: false, blocked: null, pause: false, end: false };
  let blocked = null;
  if (['DRAFT', 'PAUSED'].includes(c.status)) {
    if (c.createdByMe) blocked = 'لازم زميل تاني غير اللي كتب الشروط يشغّل الحملة.';
    else if (Date.parse(c.endsAt) <= Date.now()) blocked = 'ميعاد الحملة خلص.';
    else if (anotherActive) blocked = 'فيه حملة تانية شغالة في المنطقة. وقّفها الأول.';
  }
  return { activate: ['DRAFT', 'PAUSED'].includes(c.status) && !blocked, blocked, pause: c.status === 'ACTIVE', end: c.status !== 'ENDED' };
}
/** One line: who gets what, for which first order. */
export const describeCampaign = c => fill('صاحب الدعوة {referrer} • الصاحب الجديد {referee} • أول طلب يتسلّم بمنتجات {min} أو أكتر • الرصيد صالح {days} يوم', { referrer: egp(c.referrerRewardPiasters), referee: egp(c.refereeRewardPiasters), min: egp(c.minOrderGoodsPiasters), days: c.rewardValidDays });
/** What happens if the staff member confirms; shown before every status change. */
export function campaignConsequence(action, c, rewardsEnabled) {
  if (action === 'activate') return rewardsEnabled
    ? fill('الحملة هتشتغل: {campaign}. الرصيد هيتصرف لما أول طلب للصاحب الجديد يتسلّم.', { campaign: describeCampaign(c) })
    : fill('الحملة هتشتغل: {campaign}. الرصيد لسه مقفول لحد قرار صاحب المشروع (D13): هنسجّل بس مين كان هيستحق.', { campaign: describeCampaign(c) });
  if (action === 'pause') return 'الحملة هتقف: الطلبات اللي هتتسلّم بعد كده مش هتتحسب عليها. الرصيد اللي اتصرف بيفضل لحد ما يخلص.';
  return 'الحملة هتخلص نهائيًا ومش هترجع. الرصيد اللي اتصرف بيفضل لحد ما يخلص.';
}
/** Credits counted, never mixed with cash: granted, used, revoked, and used ones reversed for finance. */
export const statsLine = c => fill('اتحسم {decided} • استحق {rewarded} • كان هيستحق {wouldQualify} ({wouldGrant}) • ماستحقش {notQualified} • اتلغى {reversed}', { decided: c.stats.decided, rewarded: c.stats.rewarded, wouldQualify: c.stats.wouldQualify, wouldGrant: egp(c.stats.wouldGrantPiasters), notQualified: c.stats.notQualified, reversed: c.stats.reversed });
export const rewardsLine = c => fill('رصيد اتصرف {granted} ({grantedAmount}) • اتستخدم {used} ({usedAmount}) • اتسحب {revoked} • اتستخدم واتلغى بعدها {reversedUsed} ({reversedAmount})', { granted: c.stats.rewards.granted, grantedAmount: egp(c.stats.rewards.grantedPiasters), used: c.stats.rewards.used, usedAmount: egp(c.stats.rewards.usedPiasters), revoked: c.stats.rewards.revoked, reversedUsed: c.stats.rewards.reversedUsed, reversedAmount: egp(c.stats.rewards.reversedUsedPiasters) });
