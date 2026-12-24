/** Content Security Policy for portal pages. Scripts run only with the response's nonce (Next adds it to its own). */
export function contentSecurityPolicy(nonce, development = false, tiles = tileOrigin(), media = mediaOrigin()) {
  if (!/^[A-Za-z0-9+/=]{16,}$/.test(nonce)) throw new Error('Invalid nonce');
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    // React and MapLibre set element styles at run time; styles cannot run code.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data:${tiles ? ` ${tiles}` : ''}${media && media !== tiles ? ` ${media}` : ''}`,
    "font-src 'self'",
    `connect-src 'self'${tiles ? ` ${tiles}` : ''}${development ? ' ws: wss:' : ''}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    // The page's own scripts send every form (fetch). The browser never does, so nothing typed can become part of an address.
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** Sent with every portal response, pages and static files alike (next.config.mjs). The place of a shop is read by this
 * site's own pages when a person presses the button (place-picker.tsx); no frame or other site may ask for it. */
export const staticSecurityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self), payment=(), usb=(), bluetooth=(), serial=(), hid=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

/**
 * The basemap's tile server (roadmap F4e), from NEXT_PUBLIC_MAP_TILE_URL at build time, for example
 * https://tiles.example/{z}/{x}/{y}.png. Only an https template with {z}, {x} and {y} counts; anything else means no
 * basemap, and the policy then allows no outside origin at all.
 */
export function mapTileUrl(value = process.env.NEXT_PUBLIC_MAP_TILE_URL) {
  if (!value || !value.startsWith('https://') || !['{z}', '{x}', '{y}'].every(part => value.includes(part))) return null;
  try { const url = new URL(value.replaceAll(/[{}]/g, '')); return url.username || url.password ? null : value; } catch { return null; }
}
export function tileOrigin(value) { const url = mapTileUrl(value); return url ? new URL(url.replaceAll(/[{}]/g, '')).origin : null; }

/**
 * The public address of the picture bucket (docs/production/MEDIA.md), from NEXT_PUBLIC_MEDIA_ORIGIN at build time,
 * for example https://pub-1234.r2.dev. Only a bare https origin counts; it is allowed for pictures, nothing else.
 */
export function mediaOrigin(value = process.env.NEXT_PUBLIC_MEDIA_ORIGIN) {
  if (!value || !value.startsWith('https://')) return null;
  try { const url = new URL(value); return url.username || url.password || !/^[a-z0-9.-]+(:\d+)?$/.test(url.host) || url.origin !== value.replace(/\/$/, '') ? null : url.origin; } catch { return null; }
}
