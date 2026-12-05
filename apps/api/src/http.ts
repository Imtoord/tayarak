import type { IncomingMessage, ServerResponse } from 'node:http';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ApiConfig } from './config';

/**
 * Sent with every API answer. The API serves JSON and pictures, never pages, so nothing may run, be framed or embed
 * other content. Written here instead of adding a dependency. HSTS is added only where TLS is promised (staging,
 * production); browsers ignore it over plain HTTP anyway.
 */
export function securityHeaders(environment: ApiConfig['environment']): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    ...(environment === 'staging' || environment === 'production' ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
}

/** HTTP settings shared by main.ts and the tests that check them. */
export function configureHttp(app: NestExpressApplication, config: Pick<ApiConfig, 'clientOrigins' | 'trustProxy' | 'environment'>): void {
  app.disable('x-powered-by');
  // Only the configured proxies may say who the caller is (TRUST_PROXY; loopback by default).
  // The sign-in limits count req.ip, so trusting too much lets a caller escape them, and too little locks everyone out together.
  app.set('trust proxy', config.trustProxy);
  const headers = Object.entries(securityHeaders(config.environment));
  app.use((_req: IncomingMessage, res: ServerResponse, next: () => void) => {
    for (const [name, value] of headers) res.setHeader(name, value);
    next();
  });
  app.enableCors({
    origin: config.clientOrigins,
    credentials: false,
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    exposedHeaders: ['Date'], // lets the apps correct a wrong phone clock
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
}
