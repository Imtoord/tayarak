// Where a shop is. Nobody types a latitude or a longitude: the phone's own place, a pin on the map, or a place copied
// from Google Maps, which is read here and never sent to Google. Pure helpers: no DOM, no network.
import { fill, msg } from '../l10n/text.mjs';
import { ApiError } from './web-session.mjs';

/** A reading worse than this many metres is only a hint: the person looks at the pin before it is saved. */
export const goodAccuracy = 100;
const micro = value => Math.round(value * 1e6) / 1e6;
const valid = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** The browser's one reading as a place. `sure` is false when it is too rough to save without a look. */
export function fromReading({ latitude, longitude, accuracy }) {
  if (!valid(latitude, longitude)) throw new ApiError(400, 'المكان ماوصلش صح. جرّب تاني.');
  const metres = Number.isFinite(accuracy) && accuracy >= 0 ? Math.max(1, Math.ceil(accuracy)) : null;
  return { lat: micro(latitude), lng: micro(longitude), metres, sure: metres !== null && metres <= goodAccuracy };
}
/** Why the browser gave no place (GeolocationPositionError.code), and what the person does about it. */
export function readingProblem(code) {
  return { 1: msg('المتصفح ممنوع ياخد المكان. افتح علامة القفل جنب عنوان الصفحة، اسمح بـ«الموقع»، وبعدين جرّب تاني.'),
    3: msg('الموبايل اتأخر في تحديد المكان. قف جنب الباب أو برّه المحل وجرّب تاني.') }[code]
    ?? msg('الموبايل مش لاقي إشارة. شغّل «الموقع» في الموبايل، قف جنب الباب، وجرّب تاني.');
}
/** How far off a reading can be, in the words people use. */
export const distanceWords = metres => metres >= 1000 ? fill('{count} كيلو', { count: Math.round(metres / 100) / 10 }) : fill('{count} متر', { count: metres });

const digits = text => text.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0)).replace(/\u066b/g, '.').replace(/[\u060c\u061b]/g, ',').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');
const number = String.raw`([+-]?\d{1,3}(?:\.\d+)?)`, pair = `${number}\\s*,\\s*${number}`;
/** A shop's own pin in a Google link (!3d…!4d…) comes before the middle of the screen (@…), which can be streets away. */
const linkForms = [new RegExp(`!3d${number}!4d${number}`, 'g'), new RegExp(`[?&](?:q|query|ll|sll|daddr|destination|center|mlat)=(?:loc:)?${pair}`, 'g'), new RegExp(`^geo:${pair}`, 'g'), new RegExp(`/(?:place|search|dir)/(?:[^?@]*/)?${pair}`, 'g'), new RegExp(`/@${pair}`, 'g')];
const corner = String.raw`(\d{1,3})\s*°\s*(\d{1,2})\s*['′’]\s*(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|'')\s*`;
const degrees = new RegExp(`${corner}([NS])[\\s,]*${corner}([EW])`, 'i');

/** The place in a Google Maps link or in the two numbers people copy from it: «30.0444, 31.2357». */
export function pastedPlace(input) {
  let text = digits(String(input ?? '')).trim();
  if (!text) throw new ApiError(400, 'الصق المكان الأول.');
  const link = /^(?:https?:\/\/|geo:)|\.(?:com|gl|co|app)\//i.test(text);
  if (link) { try { text = decodeURIComponent(text.replaceAll('+', ' ')); } catch { /* A broken escape: read it as it is. */ } text = digits(text); }
  const written = degrees.exec(text);
  if (written) {
    const [, d1, m1, s1, ns, d2, m2, s2, ew] = written, part = (d, m, s) => Number(d) + Number(m) / 60 + Number(s) / 3600;
    const lat = part(d1, m1, s1) * (/s/i.test(ns) ? -1 : 1), lng = part(d2, m2, s2) * (/w/i.test(ew) ? -1 : 1);
    if (valid(lat, lng)) return { lat: micro(lat), lng: micro(lng) };
  }
  if (link) {
    for (const form of linkForms) { const found = [...text.matchAll(form)].at(-1); if (found && valid(Number(found[1]), Number(found[2]))) return { lat: micro(Number(found[1])), lng: micro(Number(found[2])) }; }
    if (/(?:goo\.gl|g\.co|maps\.app)\//i.test(text)) throw new ApiError(400, 'اللينك القصير مفيهوش المكان نفسه. في خرايط جوجل دوس مطوّل على المحل، وانسخ الرقمين اللي بيظهروا.');
    throw new ApiError(400, 'اللينك ده مفيهوش مكان. في خرايط جوجل دوس مطوّل على المحل، وانسخ الرقمين اللي بيظهروا.');
  }
  const plain = new RegExp(`^\\(?\\s*${number}\\s*(?:,|\\s)\\s*${number}\\s*\\)?$`).exec(text);
  // Whole numbers are a slip, not a place: one degree is more than a hundred kilometres.
  if (!plain || !plain[1].includes('.') || !plain[2].includes('.') || !valid(Number(plain[1]), Number(plain[2]))) throw new ApiError(400, 'مش فاهمين المكان ده. الصق لينك خرايط جوجل، أو الرقمين زي: 30.0444, 31.2357');
  return { lat: micro(Number(plain[1])), lng: micro(Number(plain[2])) };
}

const arrows = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] };
/** The pin moved by an arrow key: 5 metres, or 50 with Shift. Null for any other key. */
export function nudge(place, key, far = false) {
  const way = arrows[key]; if (!way) return null;
  const metres = far ? 50 : 5, lat = place.lat + way[0] * metres / 111_320;
  const lng = place.lng + way[1] * metres / (111_320 * Math.max(0.01, Math.cos(place.lat * Math.PI / 180)));
  return valid(lat, lng) ? { lat: micro(lat), lng: micro(lng) } : null;
}

/** What the form carries for the place: the two numbers, or the reason it cannot be saved yet. `KEEP` leaves a saved place as it is. */
export const placeValue = ({ place, sure, inside, saved }) => !place ? saved ? 'KEEP' : 'NONE' : inside === false ? 'OUTSIDE' : !sure ? 'LOOK' : `${place.lat},${place.lng}`;
/** The same picker finds a shop and a clinic: each sentence about the shop, as it is said about a clinic. */
const clinicWords = {
  'مكان المحل محفوظ على الخريطة': 'مكان العيادة محفوظ على الخريطة', 'مكان المحل على الخريطة': 'مكان العيادة على الخريطة', 'خريطة مكان المحل': 'خريطة مكان العيادة', 'مكان المحل. حرّك العلامة بالأسهم.': 'مكان العيادة. حرّك العلامة بالأسهم.', 'أنا مش في المحل': 'معايا المكان من خرايط جوجل',
  'المكان مش دقيق: ممكن يفرق لحد {distance}. قف جنب الباب أو برّه المحل وجرّب تاني.': 'المكان مش دقيق: ممكن يفرق لحد {distance}. قف جنب الباب أو برّه العيادة وجرّب تاني.',
  'المكان ده بره حدود المنطقة. حرّك العلامة لمكان المحل. لو المكان صح، الإدارة تراجع حدود المنطقة.': 'المكان ده بره حدود المنطقة. حرّك العلامة لمكان العيادة، أو راجع حدود المنطقة.',
  'المكان ممكن يفرق لحد {distance}. حرّك العلامة لباب المحل ودوس «العلامة صح»، أو جرّب تاني من برّه.': 'المكان ممكن يفرق لحد {distance}. حرّك العلامة لباب العيادة ودوس «العلامة صح»، أو جرّب تاني من برّه.',
  'المكان محفوظ. لو غلط، دوس الزرار وانت واقف في المحل.': 'المكان محفوظ. لو غلط، دوس الزرار وانت واقف في العيادة.', 'دوس الزرار وانت واقف في المحل، ووافق لما المتصفح يسألك على الموقع.': 'دوس على مكان العيادة في الخريطة. ولو انت واقف فيها، خد مكانك الحالي.',
  'العلامة لازم تبقى على باب المحل. اسحبها، أو دوس على المكان الصح في الخريطة.': 'العلامة لازم تبقى على باب العيادة. اسحبها، أو دوس على المكان الصح في الخريطة.',
  'دوس على مكان المحل في الخريطة، أو الصق مكانه من خرايط جوجل.': 'دوس على مكان العيادة في الخريطة، أو الصق مكانها من خرايط جوجل.', 'في خرايط جوجل دوس مطوّل على المحل، وانسخ الرقمين اللي بيظهروا فوق.': 'في خرايط جوجل دوس مطوّل على العيادة، وانسخ الرقمين اللي بيظهروا فوق.',
  'الموبايل اتأخر في تحديد المكان. قف جنب الباب أو برّه المحل وجرّب تاني.': 'الموبايل اتأخر في تحديد المكان. قف جنب الباب أو برّه العيادة وجرّب تاني.',
  'اللينك القصير مفيهوش المكان نفسه. في خرايط جوجل دوس مطوّل على المحل، وانسخ الرقمين اللي بيظهروا.': 'اللينك القصير مفيهوش المكان نفسه. في خرايط جوجل دوس مطوّل على العيادة، وانسخ الرقمين اللي بيظهروا.',
  'اللينك ده مفيهوش مكان. في خرايط جوجل دوس مطوّل على المحل، وانسخ الرقمين اللي بيظهروا.': 'اللينك ده مفيهوش مكان. في خرايط جوجل دوس مطوّل على العيادة، وانسخ الرقمين اللي بيظهروا.',
  'حدد مكان المحل الأول: دوس «خد مكاني الحالي».': 'حدد مكان العيادة على الخريطة الأول.', 'بص على العلامة في الخريطة، ولو هي على المحل دوس «العلامة صح».': 'بص على العلامة في الخريطة، ولو هي على العيادة دوس «العلامة صح».',
};
export const placeText = (text, kind) => kind === 'clinic' ? clinicWords[text] ?? text : text;
const missing = { NONE: 'حدد مكان المحل الأول: دوس «خد مكاني الحالي».', OUTSIDE: 'المكان ده بره حدود المنطقة. حرّك العلامة لمكان المحل. لو المكان صح، الإدارة تراجع حدود المنطقة.', LOOK: 'بص على العلامة في الخريطة، ولو هي على المحل دوس «العلامة صح».' };
/** The API's fields for a place, null when the saved place stays. Throws the plain words for a place that is not ready. */
export function placeFields(value, kind) {
  if (value === 'KEEP') return null;
  if (Object.hasOwn(missing, String(value))) throw new ApiError(400, placeText(missing[value], kind));
  const [lat, lng] = String(value ?? '').split(',').map(Number);
  if (!value || !valid(lat, lng)) throw new ApiError(400, placeText(missing.NONE, kind));
  return { latitude: lat, longitude: lng };
}
