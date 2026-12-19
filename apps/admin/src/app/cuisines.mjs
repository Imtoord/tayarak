// «أنواع الأكل في محلك» (design v5, owner 19 December 2026). Pure helpers: no DOM, no network.
// The ids, their order and the limit match apps/api/src/commerce/cuisines.ts and packages/tayarak_api/lib/cuisines.dart.
import { fill, msg } from '../l10n/text.mjs';

/** Each food type: its id, its Arabic name (shown through t) and the picture the apps draw for it. */
export const cuisines = [
  { id: 'GRILL', label: msg('مشويات'), emoji: '🍖' },
  { id: 'KOSHARY', label: msg('كشري'), emoji: '🍲' },
  { id: 'PIZZA', label: msg('بيتزا'), emoji: '🍕' },
  { id: 'BURGER', label: msg('برجر'), emoji: '🍔' },
  { id: 'CHICKEN', label: msg('فراخ'), emoji: '🍗' },
  { id: 'SHAWARMA', label: msg('شاورما'), emoji: '🌯' },
  { id: 'CREPE', label: msg('كريب'), emoji: '🥞' },
  { id: 'SANDWICH', label: msg('سندوتشات'), emoji: '🥪' },
  { id: 'BREAKFAST', label: msg('فول وطعمية'), emoji: '🧆' },
  { id: 'SEAFOOD', label: msg('سمك'), emoji: '🐟' },
  { id: 'PASTA', label: msg('مكرونة'), emoji: '🍝' },
  { id: 'ORIENTAL', label: msg('أكل بيتي'), emoji: '🥘' },
  { id: 'SWEETS', label: msg('حلويات'), emoji: '🍰' },
  { id: 'DRINKS', label: msg('مشروبات'), emoji: '🧃' },
];
/** A shop picks at most this many; the service refuses more. */
export const MAX_CUISINES = 3;
const known = new Set(cuisines.map(row => row.id));

/** The list as the service gave it: known ids only, once each, in its order. A missing list is an empty one. */
export function parseCuisines(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) if (known.has(item) && !out.includes(item)) out.push(item);
  return out;
}
/** Tapping a chip: off when it is on; on, at the end, while there is room. A full list stays as it is. */
export function toggleCuisine(selected, id) {
  if (!known.has(id)) return selected;
  if (selected.includes(id)) return selected.filter(item => item !== id);
  return selected.length >= MAX_CUISINES ? selected : [...selected, id];
}
/** Whether a chip that is off can still be turned on. */
export const canAdd = (selected, id) => selected.includes(id) || selected.length < MAX_CUISINES;
/** Same ids in the same order: the service compares the list it holds with expectedCuisines in order. */
export const sameCuisines = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);
/**
 * The body of PATCH vendors/:id/cuisines. [loaded] is the list as last read, exactly, so a change by somebody else in
 * between is refused (409) instead of silently undone.
 */
export function cuisinesBody(selected, loaded) {
  if (!Array.isArray(selected) || selected.length > MAX_CUISINES || selected.some(id => !known.has(id)) || new Set(selected).size !== selected.length) throw new Error('invalid cuisines');
  return { cuisines: [...selected], expectedCuisines: [...loaded] };
}
/** "مختار 2 من 3". */
export const chosenText = selected => fill('مختار {count} من {max}', { count: selected.length, max: MAX_CUISINES });
/** "كشري • مكرونة" for a shop's list, in the screen's language through [t]. */
export const cuisineLine = (ids, t = text => text) => parseCuisines(ids).map(id => t(cuisines.find(row => row.id === id).label)).join(' • ');
