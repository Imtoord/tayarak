import { ApiError } from './web-session.mjs';
import { fill } from '../l10n/text.mjs';

export const roleLabels = { CUSTOMER: 'عميل', MERCHANT: 'محل', RIDER: 'مندوب', SUPPORT: 'خدمة العملاء', FINANCE: 'مراجعة مالية', ADMIN: 'إدارة منطقة', SUPER_ADMIN: 'إدارة عامة' };
const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const named = rows => Array.isArray(rows) ? rows.forEach(row => id(row.id)) : bad();

export function parseAccounts(page) {
  if (!page || !Array.isArray(page.items) || !Array.isArray(page.creatableRoles)) bad();
  for (const row of page.items) {
    id(row.id); named(row.regions); named(row.branches);
    if (!Object.hasOwn(roleLabels, row.role) || !Number.isSafeInteger(row.version) || [row.isActive, row.activated, row.mfaEnabled, row.canManage].some(value => typeof value !== 'boolean') || typeof row.phone !== 'string' || typeof row.displayName !== 'string') bad();
  }
  return { items: page.items, creatableRoles: page.creatableRoles.filter(role => Object.hasOwn(roleLabels, role)), nextAfter: page.nextAfter ?? null };
}
/** One line that says what somebody has to do next, if anything. */
export function accountState(row) {
  if (!row.isActive) return { label: 'مقفول', tone: 'danger' };
  if (!row.activated) return { label: 'مستني التفعيل', tone: 'warning' };
  if (row.role === 'RIDER' && !row.riderStatus) return { label: 'محتاج ملف مندوب', tone: 'warning' };
  return { label: 'شغال', tone: 'success' };
}
/** Shops get branches and everybody else works in the chosen region. */
export function grantsFor(role, regionId, branchIds) {
  if (role !== 'MERCHANT') return { regionIds: [regionId] };
  if (!branchIds.length) throw new ApiError(400, 'اختار فرع واحد على الأقل لحساب المحل.');
  return { branchIds };
}
/** What staff send to the new colleague. The code is shown only this once. */
export const invitation = (name, code, origin) => fill('أهلاً {name}، حسابك على طيارك جاهز.\n1. افتح {origin} واختار «معايا كود تفعيل».\n2. اكتب رقم موبايلك والكود: {code}\n3. اختار كلمة مرور ماحدش غيرك يعرفها.\nالكود صالح 3 أيام ولمرة واحدة.', { name, code, origin });
