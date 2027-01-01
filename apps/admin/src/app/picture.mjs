import { ApiError } from './web-session.mjs';

export const maxBytes = 380_000;
/** What a picture should weigh when it leaves the browser: quick to send and to show, and still sharp at 1200 pixels. */
export const goodBytes = 200_000;
/** The service takes 200–1600 pixels a side. 1200 is sharp on every phone and stays small. */
export function fitPicture(width, height, longest = 1200) {
  if (Math.min(width, height) < 200) throw new ApiError(400, 'الصورة صغيرة. اختار صورة أوضح، أقل حاجة 200 بكسل.');
  const scale = Math.min(1, longest / Math.max(width, height)), size = [Math.round(width * scale), Math.round(height * scale)];
  if (Math.min(...size) < 200) throw new ApiError(400, 'الصورة طويلة أو عريضة زيادة. قصّها حوالين المنتج.');
  return { width: size[0], height: size[1] };
}
/**
 * The middle part of a photo in the shape a shop picture needs: `square` for a logo, `wide` (1.5 to 4 times as wide
 * as high) for a cover. Without a shape, the whole photo.
 */
export function cropFor(width, height, shape) {
  if (!shape) return { sx: 0, sy: 0, sw: width, sh: height };
  const [low, high] = shape === 'square' ? [1, 1] : [1.5, 4], ratio = width / height, target = Math.min(high, Math.max(low, ratio));
  if (ratio > target) { const sw = Math.round(height * target); return { sx: Math.round((width - sw) / 2), sy: 0, sw, sh: height }; }
  if (ratio < target) { const sh = Math.round(width / target); return { sx: 0, sy: Math.round((height - sh) / 2), sw: width, sh }; }
  return { sx: 0, sy: 0, sw: width, sh: height };
}
/** Redraws the photo in the browser, which also turns it upright and drops its place and device data. */
export async function preparePicture(file, shape) {
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new ApiError(400, 'الملف ده مش صورة نقدر نفتحها. جرّب JPG أو PNG.'); }
  const part = cropFor(bitmap.width, bitmap.height, shape);
  const { width, height } = fitPicture(part.sw, part.sh), canvas = Object.assign(document.createElement('canvas'), { width, height }), pen = canvas.getContext('2d');
  pen.fillStyle = '#fff'; pen.fillRect(0, 0, width, height); pen.drawImage(bitmap, part.sx, part.sy, part.sw, part.sh, 0, 0, width, height); bitmap.close();
  let smallest = null;
  for (const quality of [0.86, 0.78, 0.7, 0.6]) {
    const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', quality));
    if (blob && blob.size <= goodBytes) return blob;
    if (blob && (!smallest || blob.size < smallest.size)) smallest = blob;
  }
  // Full of detail: heavier than we like, but better than a blurred one.
  if (smallest && smallest.size <= maxBytes) return smallest;
  const last = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.45));
  if (last && last.size <= maxBytes) return last;
  throw new ApiError(400, 'الصورة كبيرة زيادة. جرّب صورة تانية.');
}

/**
 * Where to load a product, shop, banner or clinic picture from (API field imageUrl or thumbUrl): the bucket's https address as it is, or a
 * path the API gave relative to itself, through the portal's /api proxy. Anything else is not shown.
 */
export function pictureSrc(url) {
  if (typeof url !== 'string') return null;
  if (/^(product|shop|banner|clinic)-images\/[A-Za-z0-9_-]{1,64}(\?size=small)?$/.test(url)) return `/api/${url}`;
  try { const parsed = new URL(url); return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : null; } catch { return null; }
}
