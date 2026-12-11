/**
 * A first, plain filter for what "order anything" never buys: medicine and prescriptions (pharmacy stays gated),
 * tobacco, alcohol, weapons and drugs. It matches whole words after normalising Arabic spelling, so "دواجن" (poultry)
 * is not "دوا" (medicine). It cannot catch everything: the Rider's "forbidden request" report and staff review are the
 * second line (docs/production/ANYTHING_ORDERS.md).
 */
const words = [
  // Medicine and pharmacy
  'دوا', 'دواء', 'ادويه', 'ادوية', 'روشته', 'روشتة', 'صيدليه', 'صيدلية', 'مضاد', 'برشام', 'ترامادول', 'تامول', 'حقنه', 'حقنة', 'حقن',
  'medicine', 'medicines', 'pharmacy', 'prescription', 'pills', 'tramadol', 'antibiotic', 'antibiotics',
  // Tobacco
  'سجاير', 'سجائر', 'سيجاره', 'سيجارة', 'دخان', 'معسل', 'تبغ', 'فيب', 'cigarette', 'cigarettes', 'tobacco', 'vape', 'shisha',
  // Alcohol
  'بيره', 'بيرة', 'خمره', 'خمرة', 'خمور', 'نبيذ', 'فودكا', 'ويسكي', 'كحول', 'beer', 'wine', 'alcohol', 'vodka', 'whisky', 'whiskey',
  // Weapons
  'سلاح', 'اسلحه', 'اسلحة', 'مسدس', 'ذخيره', 'ذخيرة', 'طلقات', 'خرطوش', 'gun', 'guns', 'weapon', 'weapons', 'ammo', 'ammunition',
  // Drugs
  'حشيش', 'بانجو', 'مخدرات', 'استروكس', 'شابو', 'hashish', 'drugs', 'cannabis', 'weed',
];

/** One spelling for the letters people write in more than one way, and no diacritics or tatweel. */
export function normalise(value: string): string {
  return value.toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
}
const banned = new Set(words.map(normalise));
const prefixes = ['وال', 'بال', 'فال', 'كال', 'لل', 'ال', 'و', 'ب', 'ف', 'ل'];

/** The forbidden words found in the texts (normalised), or an empty list. */
export function restrictedTerms(texts: string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) for (const token of normalise(text).split(/[^\p{L}\p{N}]+/u)) {
    if (!token) continue;
    if (banned.has(token)) { found.add(token); continue; }
    for (const prefix of prefixes) if (token.startsWith(prefix) && banned.has(token.slice(prefix.length))) { found.add(token.slice(prefix.length)); break; }
  }
  return [...found];
}
