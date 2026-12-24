import { fill } from '../l10n/text.mjs';
import { ApiError } from './web-session.mjs';
import { scaled, unscaled } from './management.mjs';

/**
 * Sizes and add-ons (F11.2c, docs/production/VARIANTS.md). The shop edits a product's groups as drafts with prices in
 * pounds; the API gets the whole list in order and checks it again. A size group is one required choice whose price
 * replaces the product price; an add-on group allows min..max extras, each adding its own price.
 */
export const optionKinds = { SIZE: 'الأحجام', ADDONS: 'إضافات' };
export const maxGroups = 10, maxOptions = 20;

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const name = value => typeof value === 'string' && value.length >= 1 && value.length <= 60 ? value : bad();

/** The groups of a product as the API sends them (missing means none, as for an older server). */
export function parseOptionGroups(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) bad();
  return value.map(group => {
    if (!group || typeof group !== 'object' || !Object.hasOwn(optionKinds, group.kind) || !Array.isArray(group.options)) bad();
    return { id: id(group.id), kind: group.kind, name: name(group.name), minChoices: count(group.minChoices), maxChoices: count(group.maxChoices),
      options: group.options.map(option => { if (!option || typeof option !== 'object' || typeof option.isAvailable !== 'boolean') bad(); return { id: id(option.id), name: name(option.name), pricePiasters: count(option.pricePiasters), isAvailable: option.isAvailable }; }) };
  });
}

/** Editable copies: prices as typed pound text, limits as text. */
export function draftsFrom(groups) {
  return groups.map(group => ({ id: group.id, kind: group.kind, name: group.name, minChoices: String(group.minChoices), maxChoices: String(group.maxChoices),
    options: group.options.map(option => ({ id: option.id, name: option.name, price: unscaled(option.pricePiasters, 100), isAvailable: option.isAvailable })) }));
}
export const newOption = () => ({ id: null, name: '', price: '', isAvailable: true });
export function newGroup(kind) {
  return kind === 'SIZE'
    ? { id: null, kind, name: 'الحجم', minChoices: '1', maxChoices: '1', options: [{ ...newOption(), name: 'صغير' }, { ...newOption(), name: 'وسط' }, { ...newOption(), name: 'كبير' }] }
    : { id: null, kind, name: 'إضافات', minChoices: '0', maxChoices: '1', options: [newOption()] };
}
/** Moves one item up (-1) or down (+1); out of range leaves the list as it is. */
export function move(list, index, delta) {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list;
  const copy = [...list]; [copy[index], copy[to]] = [copy[to], copy[index]];
  return copy;
}

const fail = message => { throw new ApiError(400, message); };
const same = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
/** The request body for PUT products/:id/options, or a clear Egyptian Arabic message for the first problem. */
export function optionsBody(drafts, expectedVersion, reason) {
  if (!String(reason ?? '').trim()) fail('اكتب سبب التغيير.');
  if (drafts.length > maxGroups) fail(fill('أقصى {maxGroups} مجموعات للمنتج.', { maxGroups }));
  if (drafts.filter(group => group.kind === 'SIZE').length > 1) fail('المنتج ليه مجموعة أحجام واحدة بس.');
  const groupNames = new Set();
  const groups = drafts.map(group => {
    const title = String(group.name ?? '').trim();
    if (!title) fail('اكتب اسم كل مجموعة.');
    if (title.length > 60) fail(fill('اسم «{slice}…» طويل.', { slice: title.slice(0, 20) }));
    if (groupNames.has(same(title))) fail(fill('فيه مجموعتين باسم «{title}».', { title }));
    groupNames.add(same(title));
    if (!group.options.length) fail(fill('«{title}» محتاجة اختيار واحد على الأقل.', { title }));
    if (group.options.length > maxOptions) fail(fill('أقصى {maxOptions} اختيار في «{title}».', { maxOptions, title }));
    const optionNames = new Set();
    const options = group.options.map(option => {
      const label = String(option.name ?? '').trim();
      if (!label) fail(fill('اكتب اسم كل اختيار في «{title}».', { title }));
      if (label.length > 60) fail(fill('اسم «{slice}…» طويل.', { slice: label.slice(0, 20) }));
      if (optionNames.has(same(label))) fail(fill('«{label}» متكرر في «{title}».', { label, title }));
      optionNames.add(same(label));
      const pricePiasters = scaled(option.price, 100, fill('سعر «{label}»', { label }), { min: group.kind === 'SIZE' ? 1 : 0, max: 10_000_000 });
      return { ...(option.id ? { id: option.id } : {}), name: label, pricePiasters, isAvailable: option.isAvailable !== false };
    });
    if (group.kind === 'SIZE') {
      if (options.length < 2) fail(fill('«{title}» محتاجة حجمين على الأقل.', { title }));
      return { ...(group.id ? { id: group.id } : {}), kind: 'SIZE', name: title, options };
    }
    const minChoices = scaled(group.minChoices, 1, fill('أقل عدد في «{title}»', { title })), maxChoices = scaled(group.maxChoices, 1, fill('أكتر عدد في «{title}»', { title }), { min: 1 });
    if (minChoices > maxChoices) fail(fill('في «{title}» أقل عدد أكبر من أكتر عدد.', { title }));
    if (maxChoices > options.length) fail(fill('في «{title}» أكتر عدد أكبر من عدد الاختيارات.', { title }));
    return { ...(group.id ? { id: group.id } : {}), kind: 'ADDONS', name: title, minChoices, maxChoices, options };
  });
  return { groups, expectedVersion, reason: String(reason).trim() };
}

/** One short line for a product card: «الأحجام: صغير، وسط، كبير • إضافات: 3». */
export function optionsSummary(groups) {
  return groups.map(group => group.kind === 'SIZE' ? `${group.name}: ${group.options.map(o => o.name).join('، ')}` : `${group.name}: ${group.options.length}`).join(' • ');
}
/** What the customer pays at least. A size's price takes the place of the product's own, so a product with sizes starts at its cheapest open size. */
export function startingPrice(pricePiasters, groups) {
  const sizes = groups.filter(group => group.kind === 'SIZE').flatMap(group => group.options), open = sizes.filter(option => option.isAvailable);
  const prices = (open.length ? open : sizes).map(option => option.pricePiasters);
  return prices.length ? { piasters: Math.min(...prices), from: new Set(prices).size > 1 } : { piasters: pricePiasters, from: false };
}
/** A rule in words, shown under an add-on group. */
export function choiceRule(group) {
  if (group.kind === 'SIZE') return 'العميل لازم يختار حجم واحد، وسعره بيبقى سعر المنتج.';
  const min = Number(group.minChoices), max = Number(group.maxChoices);
  if (!min) return max === 1 ? 'اختياري: لحد اختيار واحد.' : fill('اختياري: لحد {max} اختيارات.', { max });
  return min === max ? fill('لازم يختار {min}.', { min }) : fill('لازم يختار من {min} لـ {max}.', { min, max });
}
/** The chosen options of an order line, for every screen that shows it: «كبير + جبنة زيادة». Empty without choices. */
export function optionsText(snapshot) {
  if (snapshot === undefined || snapshot === null) return '';
  if (!Array.isArray(snapshot)) bad();
  return snapshot.map(option => option && typeof option.name === 'string' ? option.name : bad()).join(' + ');
}
