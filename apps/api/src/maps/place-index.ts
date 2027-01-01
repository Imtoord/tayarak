/**
 * Places by their names (docs/production/PLACES.md): the streets, villages, mosques, schools and shops of OpenStreetMap in
 * one file made by scripts/map_places.py, kept in memory. What a customer types never leaves our server.
 *
 * Kept free of Nest and of the database, so the file's check, the search and the tests use the same code.
 */
import { readFileSync, statSync } from 'node:fs';

export const placeKinds = ['STREET', 'TOWN', 'VILLAGE', 'AREA', 'STATION', 'HEALTH', 'PHARMACY', 'SCHOOL', 'MOSQUE', 'CHURCH', 'OFFICE', 'BANK', 'FUEL', 'FOOD', 'SHOP', 'PARK', 'HOTEL', 'SIGHT', 'PLACE'] as const;
export type PlaceKind = typeof placeKinds[number];
export type LatLng = [lat: number, lng: number];
/** [at] is one point, or for a street the points along it: every line of one street in one place. */
export type Place = { name: string; other: string[]; kind: PlaceKind; lat: number; lng: number; lines?: LatLng[][] };
/** [other] is the name that was typed, where the place is shown under another one: «شارع المحطة» is «شارع الجيش» today. */
export type Found = { name: string; other: string | null; kind: PlaceKind; lat: number; lng: number; meters: number | null };

const maxBytes = 80 * 1024 * 1024, maxPlaces = 400_000;
const M = 111_195, rad = Math.PI / 180;
export const metersBetween = (lat1: number, lng1: number, lat2: number, lng2: number) => Math.hypot((lat2 - lat1) * M, (lng2 - lng1) * M * Math.cos((lat1 + lat2) / 2 * rad));

// ---- Words -------------------------------------------------------------------------------------------------------

/** One spelling for the ways people type the same Arabic name: no marks, one alef, ه for ة, ي for ى, plain digits. */
export const plain = (value: string) => value.normalize('NFKC').toLowerCase()
  .replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F\u2066-\u2069]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660));
/** What people write short, or in another word for the same thing. */
const same = new Map(Object.entries({ 'ش': 'شارع', 'جامع': 'مسجد', 'كوبرى': 'كوبري', 'st': 'street', 'rd': 'road', 'دكتور': 'د' }));
export function words(value: string): string[] {
  return plain(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(word => {
    const one = same.get(word) ?? word;
    // «الجمهورية» and «جمهورية» are one name. A short word keeps its letters: «الف» is not «ف».
    const bare = one.length > 4 && one.startsWith('ال') ? one.slice(2) : one;
    return same.get(bare) ?? bare;
  });
}

/** One of these alone is a question for the nearest of its kind, whatever that is called: «صيدلية» is not a street's name. */
const wanted = new Map<string, PlaceKind>(Object.entries({ 'صيدليه': 'PHARMACY', 'اجزاخانه': 'PHARMACY', 'مستشفي': 'HEALTH', 'عياده': 'HEALTH', 'مدرسه': 'SCHOOL', 'معهد': 'SCHOOL', 'مسجد': 'MOSQUE', 'كنيسه': 'CHURCH',
  'محطه': 'STATION', 'موقف': 'STATION', 'بنك': 'BANK', 'بنزينه': 'FUEL', 'مطعم': 'FOOD', 'كافيه': 'FOOD', 'قهوه': 'FOOD', 'سوبرماركت': 'SHOP', 'نادي': 'PARK', 'حديقه': 'PARK', 'فندق': 'HOTEL' } as const));
/** The last letters may still be missing, but «مسج» is not enough to push every name away. */
const kindWanted = (query: string[]) => query.length > 1 ? undefined : wanted.get(query[0]) ?? (query[0].length > 3 ? [...wanted].find(([word]) => word.startsWith(query[0]))?.[1] : undefined);

/** One letter missing, added, changed or in the other's place, over the length of [typed]: the rest may still be typed. */
export function nearly(typed: string, word: string): boolean {
  if (typed.length < 4 || typed[0] !== word[0]) return false;
  for (const length of [typed.length - 1, typed.length, typed.length + 1]) {
    if (length > word.length) continue;
    const a = typed, b = word.slice(0, length);
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    let x = a.length, y = b.length; while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
    if (x - i <= 1 && y - i <= 1) return true;
    if (x - i === 2 && y - i === 2 && a[i] === b[i + 1] && a[i + 1] === b[i]) return true;
  }
  return false;
}

/** Whether [word] begins with what was typed. «الجم» is on its way to «الجمهورية», which is kept without its «ال». */
const begins = (word: string | undefined, typed: string) => word !== undefined && (word.startsWith(typed) || typed.length > 2 && typed.startsWith('ال') && word.startsWith(typed.slice(2)));

/** 0 the whole name, 1 its beginning, 2 each word begins one of its words, 3 the same but for a letter; null for no. */
export function match(query: string[], name: string[]): number | null {
  if (!query.length) return null;
  const starts = (at: number) => query.every((word, i) => i === query.length - 1 ? begins(name[at + i], word) : name[at + i] === word);
  if (starts(0)) return name.length === query.length && name.at(-1) === query.at(-1) ? 0 : 1;
  // The word for what it is counts for less than its own name: «الجمهورية» is the beginning of «شارع الجمهورية».
  if (starts(1)) return name.length === query.length + 1 && name.at(-1) === query.at(-1) ? 0 : 1;
  const used = new Set<number>(); let wrong = 0;
  for (const word of query) {
    let at = name.findIndex((one, i) => !used.has(i) && begins(one, word));
    if (at < 0) { at = name.findIndex((one, i) => !used.has(i) && nearly(word, one)); if (at < 0 || ++wrong > 1) return null; }
    used.add(at);
  }
  return wrong ? 3 : 2;
}

// ---- The index ---------------------------------------------------------------------------------------------------

type Row = Place & { names: { text: string; words: string[] }[] };
/** With one space before every word, to see whether one begins exactly as it was typed. */
const spaced = (value: string) => ' ' + plain(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
/** What a stranger to the town looks for first, when two names fit alike. */
const weight: Partial<Record<PlaceKind, number>> = { TOWN: 0, STATION: 0, HEALTH: 1, VILLAGE: 1, STREET: 2, AREA: 2 };

export class PlaceIndex {
  private readonly rows: Row[];
  constructor(places: Place[]) { this.rows = places.map(place => ({ ...place, names: [place.name, ...place.other].map(text => ({ text, words: words(text) })).filter(one => one.words.length) })); }
  get size() { return this.rows.length; }

  /** From every index together, the best first; nearer places before farther ones that fit as well. [keep] says which may be shown at all. */
  static find(indexes: PlaceIndex[], typed: string, { near, limit = 8, within = 50_000, keep = () => true }: { near?: LatLng; limit?: number; within?: number; keep?: (at: Place) => boolean } = {}): Found[] {
    const query = words(typed).slice(0, 8);
    if (!query.length) return [];
    const as = spaced(typed), kind = kindWanted(query);
    const hits: { row: Row; text: string; score: number; meters: number | null }[] = [];
    for (const { rows } of indexes) for (const row of rows) {
      let score = Infinity, text = '';
      for (const name of row.names) {
        const one = match(query, name.words);
        if (one === null) continue;
        // «الجم» is «الجمهورية» before it is «جمال».
        const exactly = one + (spaced(name.text).includes(as) ? 0 : .5);
        if (exactly < score) { score = exactly; text = name.text; }
      }
      // First those that say it themselves («مستشفى ديروط», before the dentist's), then the others of the kind, then streets.
      if (kind && row.kind === kind) { score = score === Infinity ? 0 : -1; text = row.name; } else if (kind) score++;
      if (score === Infinity) continue;
      const meters = near ? metersBetween(near[0], near[1], row.lat, row.lng) : null;
      if (meters !== null && meters > within) continue;
      hits.push({ row, text, score, meters });
    }
    // One step of a worse fit is worth three kilometres: «مسجد» is the mosque here before «شارع المسجد» in the next village.
    const order = (hit: typeof hits[number]) => hit.score * 3 + (weight[hit.row.kind] ?? 3) / 4 + Math.min(hit.meters ?? 0, 12_000) / 1000;
    // A name with a wrong letter is a guess: only where nothing fits as it is written.
    const exact = hits.some(hit => hit.score < 3);
    const sorted = hits.filter(hit => !exact || hit.score < 3).sort((a, b) => order(a) - order(b) || (a.meters ?? 0) - (b.meters ?? 0) || (a.row.name < b.row.name ? -1 : 1));
    const found: Found[] = [];
    for (const { row, text, meters } of sorted) {
      if (found.length === limit) break;
      // The same name round the corner is the same place, from the map and from our own shops. Two shops of one name may
      // stand nearer to each other than two pieces of one street.
      const round = row.kind === 'STREET' || row.names[0].words.length > 2 ? 600 : 250;
      if (found.some(one => plain(one.name) === plain(row.name) && metersBetween(one.lat, one.lng, row.lat, row.lng) < round)) continue;
      if (keep(row)) found.push({ name: row.name, other: text === row.name ? null : text, kind: row.kind, lat: row.lat, lng: row.lng, meters: meters === null ? null : Math.round(meters) });
    }
    return found;
  }

  /** What a point on the map is called: the place it is on, or else the street beside it. Null out in the fields. */
  nearest(lat: number, lng: number, within = 120): Found | null {
    let best: Found | null = null, score = Infinity;
    const wide = within / M, tall = wide / Math.cos(lat * rad);
    for (const row of this.rows) {
      // A town or a village is no answer to «where exactly».
      if (row.kind === 'TOWN' || row.kind === 'VILLAGE' || row.kind === 'AREA') continue;
      let meters = Infinity;
      if (!row.lines) { if (Math.abs(row.lat - lat) > wide || Math.abs(row.lng - lng) > tall) continue; meters = metersBetween(lat, lng, row.lat, row.lng); }
      else for (const line of row.lines) for (let i = 0; i < line.length - 1; i++) {
        const [a, b] = [line[i], line[i + 1]];
        if (Math.min(a[0], b[0]) - wide > lat || Math.max(a[0], b[0]) + wide < lat || Math.min(a[1], b[1]) - tall > lng || Math.max(a[1], b[1]) + tall < lng) continue;
        meters = Math.min(meters, toSegment(lat, lng, a, b));
      }
      if (meters > within) continue;
      // A door is better known by what stands there than by its street, but only when it is really there.
      const value = row.lines ? meters + 20 : meters * 2;
      if (value < score) { score = value; best = { name: row.name, other: null, kind: row.kind, lat, lng, meters: Math.round(meters) }; }
    }
    return best;
  }
}

function toSegment(lat: number, lng: number, a: LatLng, b: LatLng) {
  const wide = M * Math.cos(lat * rad), x1 = (a[1] - lng) * wide, y1 = (a[0] - lat) * M, dx = (b[1] - a[1]) * wide, dy = (b[0] - a[0]) * M;
  const length = dx * dx + dy * dy, t = length ? Math.min(1, Math.max(0, -(x1 * dx + y1 * dy) / length)) : 0;
  return Math.hypot(x1 + t * dx, y1 + t * dy);
}

// ---- The file ----------------------------------------------------------------------------------------------------

const point = (value: unknown): value is LatLng => Array.isArray(value) && value.length === 2 && value.every(n => typeof n === 'number' && Number.isFinite(n)) && Math.abs(value[0]) <= 90 && Math.abs(value[1]) <= 180;
const name = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 160;

/** The first line says what the file is and where it comes from; every other line is one place. Throws in words. */
export function parsePlaces(text: string): { source: string; places: Place[] } {
  const lines = text.split('\n').filter(line => line.trim());
  const read = (line: string, at: number) => { try { return JSON.parse(line) as Record<string, unknown>; } catch { throw new Error(`line ${at + 1} is not JSON`); } };
  const head = lines.length ? read(lines[0], 0) : {};
  if (head.type !== 'places' || head.version !== 1 || typeof head.source !== 'string') throw new Error('the first line must name a places file of version 1');
  if (lines.length - 1 > maxPlaces) throw new Error(`more than ${maxPlaces} places; cut the area`);
  return { source: head.source, places: lines.slice(1).map((line, i) => {
    const row = read(line, i + 1), other = row.other ?? [], at = row.at, along = row.lines;
    const good = name(row.name) && Array.isArray(other) && other.length <= 12 && other.every(name) && placeKinds.includes(row.kind as PlaceKind) && point(at)
      && (along === undefined || Array.isArray(along) && along.every(one => Array.isArray(one) && one.length > 1 && one.every(point)));
    if (!good) throw new Error(`line ${i + 2} is not a place`);
    return { name: row.name as string, other: other as string[], kind: row.kind as PlaceKind, lat: (at as LatLng)[0], lng: (at as LatLng)[1], ...(along ? { lines: along as LatLng[][] } : {}) };
  }) };
}

type Env = Record<string, string | undefined>;
export const placesFile = (env: Env = process.env) => env.PLACES_FILE?.trim() ?? '';
export function readPlaces(file: string) {
  if (statSync(file).size > maxBytes) throw new Error('the file is larger than 80 MB; cut the area');
  return parsePlaces(readFileSync(file, 'utf8'));
}
