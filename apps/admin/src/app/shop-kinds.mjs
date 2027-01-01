import { ApiError } from './web-session.mjs';
import { vendorCategories } from './management.mjs';

// «الأقسام والأنواع» (docs/production/SHOP_KINDS.md): the kinds of shop the staff add, and the sections of a menu.
const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const words = value => typeof value === 'string' && value.length > 0 ? value : bad();
const count = value => Number.isInteger(value) && value >= 0 ? value : bad();

/** The pictures a kind can have. The service takes any single emoji, so the list can grow here alone. */
export const kindPictures = ['🥬', '🍎', '🥩', '🐟', '🍗', '🥛', '🧀', '🍰', '🍬', '🥜', '☕', '🧊', '🌾', '🌶️', '💐', '🎁', '👕', '👟', '💍', '💄', '🧴', '🧹', '🧸', '📚', '✏️', '📱', '💻', '🔌', '🔧', '🎨', '🪑', '🍼', '🐾', '⚽', '🛍️'];

/** GET admin/shop-kinds. */
export const parseKinds = rows => Array.isArray(rows) ? rows.map(row => {
  if (!row || typeof row !== 'object') bad();
  id(row.id); words(row.nameAr); words(row.nameEn); words(row.emoji); count(row.sortOrder); count(row.version); count(row.shops);
  return row;
}) : bad();

/** The name in the language on screen. */
export const kindName = (kind, locale) => locale === 'en' ? kind.nameEn : kind.nameAr;

/** What a shop is, in words: the kind the staff gave it, or its fixed one. */
export const shopKind = (vendor, t, locale) => vendor.kind ? kindName(vendor.kind, locale) : t(vendorCategories[vendor.category]);

/** The choice in «إضافة محل»: a fixed kind by its name, or one of the added kinds as «kind:<id>». */
export const kindChoice = value => String(value ?? '').startsWith('kind:') ? { category: 'OTHER', kindId: id(String(value).slice(5)) } : { category: value };
/** The same key for a shop that is there already, for the filter above the list. */
export const choiceOf = vendor => vendor.kind ? `kind:${vendor.kind.id}` : vendor.category;

/** The body of a new or edited kind, checked like the service checks it. */
export function kindBody({ nameAr, nameEn, emoji, sortOrder }) {
  const ar = String(nameAr ?? '').trim(), en = String(nameEn ?? '').trim(), order = sortOrder === undefined || sortOrder === '' ? 0 : Number(sortOrder);
  if (ar.length < 2 || ar.length > 30) throw new ApiError(400, 'الاسم بالعربي من 2 لـ 30 حرف.');
  if (en.length < 2 || en.length > 30) throw new ApiError(400, 'الاسم بالإنجليزي من 2 لـ 30 حرف.');
  if (!emoji) throw new ApiError(400, 'اختار رمز للنوع.');
  if (!Number.isInteger(order) || order < 0 || order > 99) throw new ApiError(400, 'الترتيب رقم من 0 لـ 99.');
  return { nameAr: ar, nameEn: en, emoji: String(emoji), sortOrder: order };
}

/** A section's name as typed. */
export function sectionName(value) {
  const name = String(value ?? '').trim();
  if (!name) throw new ApiError(400, 'اكتب اسم القسم.');
  if (name.length > 60) throw new ApiError(400, 'اسم القسم لحد 60 حرف.');
  return name;
}

/** One more section in a text with one per line, or the text without it when it is there. */
export function toggleLine(text, line) {
  const lines = String(text ?? '').split('\n').map(part => part.trim()).filter(Boolean);
  return (lines.includes(line) ? lines.filter(part => part !== line) : [...lines, line]).join('\n');
}
