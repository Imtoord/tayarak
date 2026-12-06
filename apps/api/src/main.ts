import 'reflect-metadata';
import './env';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { ConfigError, loadConfig } from './config';

async function bootstrap(): Promise<void> {
  // Refuse unsafe settings before anything connects to the database or listens.
  const config = loadConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  // The portal reaches the API through its own server. Only a proxy on this machine may say who the caller is.
  app.set('trust proxy', 'loopback');
  app.enableShutdownHooks();
  app.enableCors({
    origin: config.clientOrigins,
    credentials: false,
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    exposedHeaders: ['Date'], // lets the apps correct a wrong phone clock
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  await app.listen(config.port, config.host);
}
void bootstrap().catch((error: unknown) => {
  // Configuration problems name settings, never their values. Other errors may carry connection URLs, so stay generic.
  console.error(error instanceof ConfigError ? error.message : 'API startup failed. Check database connectivity and configuration.');
  process.exitCode = 1;
});
