/** @type {import('next').NextConfig} */
import { staticSecurityHeaders } from './src/security-headers.mjs';

// A production build bakes the API address into its routes, so it must be given, never defaulted to this machine.
if (process.env.NODE_ENV === 'production' && process.argv.includes('build') && !process.env.TAYARAK_API_ORIGIN)
  throw new Error('Production portal builds need TAYARAK_API_ORIGIN (the API origin the portal passes /api/* to).');
const apiOrigin = process.env.TAYARAK_API_ORIGIN ?? 'http://127.0.0.1:3001';
const apiUrl = new URL(apiOrigin);
if (apiUrl.origin !== apiOrigin || apiUrl.username || apiUrl.password || (apiUrl.protocol !== 'https:' && !(apiUrl.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(apiUrl.hostname)))) throw new Error('Invalid API origin configuration');
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() { return [{ source: '/:path*', headers: staticSecurityHeaders }]; },
  async rewrites() { return [{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }]; },
};
export default nextConfig;
