import { ApiError } from './web-session.mjs';
import { moment } from './banners.mjs';

// The customer home's product categories and featured shops (roadmap F10.1, docs/DISCOVERY_AND_ADDRESSES.md).
const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const when = value => value === null || (typeof value === 'string' && !Number.isNaN(Date.parse(value))) ? value : bad();
const count = value => Number.isInteger(value) && value >= 0 ? value : bad();
const words = value => typeof value === 'string' && value.length > 0 ? value : bad();

/** GET admin/regions/:id/product-categories: the categories, and every shop section of the region. */
export function parseCategories(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.categories) || !Array.isArray(value.sections)) bad();
  const categories = value.categories.map(row => {
    id(row.id); words(row.nameAr); words(row.nameEn); count(row.sortOrder); count(row.version); count(row.products);
    if (!Array.isArray(row.sections)) bad(); row.sections.forEach(words);
    return row;
  });
  const sections = value.sections.map(row => { words(row.form); words(row.example); count(row.products); if (row.categoryId !== null) id(row.categoryId); return row; });
  return { categories, sections };
}

/** GET admin/regions/:id/featured-shops. */
export const parseFeatured = rows => Array.isArray(rows) ? rows.map(row => {
  id(row.id); id(row.branchId); count(row.sortOrder); when(row.endsAt); words(row.shopName);
  if (typeof row.ended !== 'boolean' || typeof row.shown !== 'boolean') bad();
  return row;
}) : bad();

const order = value => {
  const result = value === undefined || value === null || value === '' ? 0 : Number(value);
  if (!Number.isInteger(result) || result < 0 || result > 99) throw new ApiError(400, 'الترتيب رقم من 0 لـ 99.');
  return result;
};

/** Shop sections typed one per line or separated by commas (Arabic or Latin), without empties or repeats. */
export function sectionList(value) {
  const list = [...new Set(String(value ?? '').split(/[\n,،]/).map(part => part.trim()).filter(Boolean))];
  if (!list.length) throw new ApiError(400, 'اكتب قسم واحد على الأقل من أقسام المحلات.');
  if (list.length > 20) throw new ApiError(400, 'الفئة تجمع لحد 20 قسم.');
  if (list.some(part => part.length > 60)) throw new ApiError(400, 'اسم القسم لحد 60 حرف.');
  return list;
}

/** The body of a new or edited category, checked like the service checks it. */
export function categoryBody({ nameAr, nameEn, sections, sortOrder }) {
  const ar = String(nameAr ?? '').trim(), en = String(nameEn ?? '').trim();
  if (ar.length < 2 || ar.length > 30) throw new ApiError(400, 'الاسم بالعربي من 2 لـ 30 حرف.');
  if (en.length < 2 || en.length > 30) throw new ApiError(400, 'الاسم بالإنجليزي من 2 لـ 30 حرف.');
  return { nameAr: ar, nameEn: en, sections: sectionList(sections), sortOrder: order(sortOrder) };
}

/** The body of a new featured shop: a shop, an order, and an end that has not passed yet (optional). */
export function featureBody({ branchId, sortOrder, endsAt }, now = new Date()) {
  if (!branchId) throw new ApiError(400, 'اختار المحل.');
  const end = moment(endsAt);
  if (end && Date.parse(end) <= now.getTime()) throw new ApiError(400, 'النهاية لازم تكون بعد دلوقتي.');
  return { branchId: id(String(branchId)), sortOrder: order(sortOrder), ...(end ? { endsAt: end } : {}) };
}
