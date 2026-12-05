import { NextRequest, NextResponse } from 'next/server';

/**
 * The portal passes /api/* to the API (next.config.mjs). Next keeps an X-Forwarded-For sent by the browser and does
 * not add the real address, and the API trusts this server, so a caller could pick any address and escape the
 * per-address sign-in limits. Drop the forwarding headers here: the API then counts the portal itself, which is safe.
 * In a deployment, the proxy in front sends /api/* straight to the API, where TRUST_PROXY names that proxy.
 */
export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  for (const name of ['x-forwarded-for', 'x-real-ip', 'forwarded']) headers.delete(name);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: '/api/:path*' };
