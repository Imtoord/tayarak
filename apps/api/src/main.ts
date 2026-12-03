import 'reflect-metadata';
import './env';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { clientOrigins } from './client-origins';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  // The portal reaches the API through its own server. Only a proxy on this machine may say who the caller is.
  app.set('trust proxy', 'loopback');
  app.enableShutdownHooks();
  app.enableCors({
    origin: clientOrigins(process.env.CLIENT_ORIGINS ?? process.env.ADMIN_ORIGIN ?? 'http://localhost:3000'),
    credentials: false,
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    exposedHeaders: ['Date'], // lets the apps correct a wrong phone clock
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  const port = Number(process.env.API_PORT ?? 3001);
  const host = process.env.API_HOST ?? '127.0.0.1';
  await app.listen(port, host);
}
void bootstrap().catch(() => {
  // Do not log connection URLs or credentials on startup errors.
  console.error('API startup failed. Check database connectivity and configuration.');
  process.exitCode = 1;
});
