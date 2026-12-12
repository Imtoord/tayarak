/** The small part of l10n.mjs that helpers in src/app/*.mjs use to build Arabic text; it carries no dictionary. */
/** Puts the named values into a text: fill('باقي {count} طلب', { count: 3 }). Unknown names stay as written. */
export function fill(text, args) {
  if (!args) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name) => Object.hasOwn(args, name) && args[name] !== undefined && args[name] !== null ? String(args[name]) : whole);
}
/** Marks text that is the same in both languages on purpose, such as the name of Arabic on the language switch. */
export const keepArabic = text => text;
/** Marks Arabic in a list or map that the screen passes through `t` when it shows it (like gettext's N_). */
export const msg = text => text;
/** The Arabic itself: for helpers and tests that have no language. */
export const arabic = (text, args) => fill(text, args);

