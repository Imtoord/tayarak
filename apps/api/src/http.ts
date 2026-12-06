import { NestExpressApplication } from '@nestjs/platform-express';
import { ApiConfig } from './config';

/** HTTP settings shared by main.ts and the tests that check them. */
export function configureHttp(app: NestExpressApplication, config: Pick<ApiConfig, 'clientOrigins' | 'trustProxy'>): void {
  // Only the configured proxies may say who the caller is (TRUST_PROXY; loopback by default).
  // The sign-in limits count req.ip, so trusting too much lets a caller escape them, and too little locks everyone out together.
  app.set('trust proxy', config.trustProxy);
  app.enableCors({
    origin: config.clientOrigins,
    credentials: false,
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    exposedHeaders: ['Date'], // lets the apps correct a wrong phone clock
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
}
