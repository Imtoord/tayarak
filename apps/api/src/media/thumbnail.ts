import { decode, encode } from 'jpeg-js';

/**
 * The small copy that lists, cards, carts and search show instead of the full picture: at most [thumbnailSide] pixels a
 * side, usually a tenth of the size. It is made on the server from the cleaned and approved picture, so it can only
 * ever show what staff approved, and it is made with plain JavaScript (jpeg-js), without native image libraries.
 * The input has already passed cleanJpeg: 200–1600 pixels a side, 1 or 3 colour components.
 */
export const thumbnailSide = 480;
const quality = 80;

export function makeThumbnail(jpeg: Buffer): { bytes: Buffer; width: number; height: number } {
  const source = decode(jpeg, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 3, maxMemoryUsageInMB: 64 });
  const scale = Math.min(1, thumbnailSide / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  const out = Buffer.alloc(width * height * 4);
  // Area average: every target pixel is the mean of the source pixels it covers, which keeps text and edges clean.
  const fx = source.width / width, fy = source.height / height, from = source.data;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.min(source.height, Math.floor((y + 1) * fy)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.min(source.width, Math.floor((x + 1) * fx)));
      let r = 0, g = 0, b = 0;
      for (let sy = y0; sy < y1; sy++) for (let sx = x0, at = (sy * source.width + x0) * 4; sx < x1; sx++, at += 4) { r += from[at]; g += from[at + 1]; b += from[at + 2]; }
      const n = (y1 - y0) * (x1 - x0), to = (y * width + x) * 4;
      out[to] = Math.round(r / n); out[to + 1] = Math.round(g / n); out[to + 2] = Math.round(b / n); out[to + 3] = 255;
    }
  }
  return { bytes: Buffer.from(encode({ data: out, width, height }, quality).data), width, height };
}
