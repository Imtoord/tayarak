import { NextRequest, NextResponse } from 'next/server';
import { contentSecurityPolicy } from './security-headers.mjs';

export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  if (request.nextUrl.pathname.startsWith('/api/')) {
    // The portal passes /api/* to the API (next.config.mjs). Next keeps an X-Forwarded-For sent by the browser and
    // does not add the real address, and the API trusts this server, so a caller could pick any address and escape
    // the per-address sign-in limits. Drop the forwarding headers: the API then counts the portal itself, which is
    // safe. In a deployment, the proxy in front sends /api/* straight to the API, where TRUST_PROXY names that proxy.
    for (const name of ['x-forwarded-for', 'x-real-ip', 'forwarded']) headers.delete(name);
    return NextResponse.next({ request: { headers } });
  }
  // A fresh nonce for every page. Next reads it from the request's policy and puts it on the scripts it renders.
  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce, process.env.NODE_ENV === 'development');
  headers.set('content-security-policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

// Pages and /api/*. Built files, the MapLibre worker, fonts and the demo fixture are static and carry no scripts to allow.
export const config = { matcher: ['/api/:path*', '/((?!_next/static|_next/image|vendor/|fonts/|demo/|icon.svg|favicon.ico).*)'] };
