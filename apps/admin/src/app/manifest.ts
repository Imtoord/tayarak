import type { MetadataRoute } from 'next';
import { keepArabic } from '../l10n/text.mjs';

/** Lets a shop add the portal to a phone's home screen. An iPhone allows alerts only then. */
export default function manifest(): MetadataRoute.Manifest {
  return { name: keepArabic('طيارك | بوابة المحلات'), short_name: keepArabic('طيارك محلات'), start_url: '/merchant', scope: '/', display: 'standalone', dir: 'rtl', lang: 'ar', background_color: '#ffffff', theme_color: '#e60012',
    icons: [{ src: '/icons/portal-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icons/portal-512.png', sizes: '512x512', type: 'image/png' }] };
}
