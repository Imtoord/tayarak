import { ApiError } from './web-session.mjs';

export const maxBytes = 380_000;
/** The service takes 200–1600 pixels a side. 1200 is sharp on every phone and stays small. */
export function fitPicture(width, height, longest = 1200) {
  if (Math.min(width, height) < 200) throw new ApiError(400, 'الصورة صغيرة. اختار صورة أوضح، أقل حاجة 200 بكسل.');
  const scale = Math.min(1, longest / Math.max(width, height)), size = [Math.round(width * scale), Math.round(height * scale)];
  if (Math.min(...size) < 200) throw new ApiError(400, 'الصورة طويلة أو عريضة زيادة. قصّها حوالين المنتج.');
  return { width: size[0], height: size[1] };
}
/** Redraws the photo in the browser, which also turns it upright and drops its place and device data. */
export async function preparePicture(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new ApiError(400, 'الملف ده مش صورة نقدر نفتحها. جرّب JPG أو PNG.'); }
  const { width, height } = fitPicture(bitmap.width, bitmap.height), canvas = Object.assign(document.createElement('canvas'), { width, height }), pen = canvas.getContext('2d');
  pen.fillStyle = '#fff'; pen.fillRect(0, 0, width, height); pen.drawImage(bitmap, 0, 0, width, height); bitmap.close();
  for (const quality of [0.86, 0.75, 0.6, 0.45]) {
    const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', quality));
    if (blob && blob.size <= maxBytes) return blob;
  }
  throw new ApiError(400, 'الصورة كبيرة زيادة. جرّب صورة تانية.');
}

/**
 * Where to load a product picture from (API field imageUrl or thumbUrl): the bucket's https address as it is, or a
 * path the API gave relative to itself, through the portal's /api proxy. Anything else is not shown.
 */
export function pictureSrc(url) {
  if (typeof url !== 'string') return null;
  if (/^product-images\/[A-Za-z0-9_-]{1,64}(\?size=small)?$/.test(url)) return `/api/${url}`;
  try { const parsed = new URL(url); return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : null; } catch { return null; }
}
