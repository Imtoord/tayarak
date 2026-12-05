/** @type {import('next').NextConfig} */
import { staticSecurityHeaders } from './src/security-headers.mjs';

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
