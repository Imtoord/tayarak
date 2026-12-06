import 'reflect-metadata';
import './env';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { ConfigError, loadConfig } from './config';
import { configureHttp } from './http';
import { JsonLogger } from './logger';

async function bootstrap(): Promise<void> {
  // Refuse unsafe settings before anything connects to the database or listens.
  const config = loadConfig();
  const logger = new JsonLogger(config.logLevel);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  app.useLogger(logger);
  app.enableShutdownHooks();
  configureHttp(app, config, logger);
  await app.listen(config.port, config.host);
}
void bootstrap().catch((error: unknown) => {
  // Configuration problems name settings, never their values. Other errors may carry connection URLs, so stay generic.
  console.error(error instanceof ConfigError ? error.message : 'API startup failed. Check database connectivity and configuration.');
  process.exitCode = 1;
});
